"""Sahaaya: multilingual voice agent for businesses.
Section 1 Service Center (bookings & repairs)  |  Section 2 Dashboard Connect (works inside your dashboard)."""
import base64
import json
import os
from starlette.concurrency import run_in_threadpool
import re
import time
import uuid
from concurrent.futures import ThreadPoolExecutor

from fastapi import FastAPI, File, Form, UploadFile
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles

from . import db
from .ai import bhashini, speech
from .ai.agent import Agent
from .ai.languages import GREETINGS, NAMES, detect_romanized, detect_script_language
from . import setup_assistant
from .config import KeyNotSet, key_status, mark_voice_down, require_keys, voice_service_ok, voice_service_reason
from .connect import core as connect
from .service_center import core as service
from .service_center.templates import TEMPLATES

app = FastAPI(title="Sahaaya")
STATIC = os.path.join(os.path.dirname(__file__), "static")
app.mount("/static", StaticFiles(directory=STATIC), name="static")
POOL = ThreadPoolExecutor(8)
CALLS: dict[str, dict] = {}
# Supported now: English, Kannada, Hindi, Telugu. A caller in any other language gets English.
LANGS = ["kn", "hi", "en", "te"]
REPEAT = {"kn": "ಕ್ಷಮಿಸಿ, ಸರಿಯಾಗಿ ಕೇಳಿಸಲಿಲ್ಲ. ಮತ್ತೊಮ್ಮೆ ಹೇಳುತ್ತೀರಾ?",
          "hi": "माफ़ कीजिए, ठीक से सुनाई नहीं दिया। फिर से बोलेंगे?",
          "te": "క్షమించండి, సరిగ్గా వినిపించలేదు. మళ్ళీ చెప్పగలరా?",
          "en": "Sorry, I didn't catch that. Could you say it again?"}


@app.on_event("startup")
def _startup():
    db.init()
    service.seed()
    url = os.environ.get("DEMO_DASHBOARD_URL")
    if url and not connect.connection():
        def link_demo():          # in Docker the sample dashboard may start a few seconds after the app: retry ~1 minute
            import time as _t
            for _ in range(20):
                try:
                    if connect.discover(url, os.environ.get("DEMO_DASHBOARD_KEY", "demo-key-123")).get("ok"):
                        connect.seed_demo_rules()
                        return
                except Exception:
                    pass
                _t.sleep(3)
        import threading
        threading.Thread(target=link_demo, daemon=True).start()


GREET = {
    "kn": ("ನಮಸ್ಕಾರ, {biz}, ನಾನು {agent}{ai} ಮಾತಾಡ್ತಿರೋದು. ಹೇಳಿ sir.", ", AI ಸಹಾಯಕ"),
    "hi": ("नमस्ते, {biz} से मैं {agent}{ai} बोल {rh} हूँ. बताइए?", ", AI सहायक"),
    "te": ("నమస్కారం, {biz} నుంచి {agent}{ai} మాట్లాడుతున్నాను. చెప్పండి.", ", AI సహాయకురాలు"),
    "en": ("Hi, this is {agent}{ai} from {biz}. How can I help?", ", an AI assistant,"),
}


def greeting(lang, biz, agent, announce_ai=False, gender="male"):
    tpl, ai = GREET.get(lang, GREET["en"])
    return tpl.format(biz=biz, agent=agent, ai=ai if announce_ai else "", rh="रहा" if gender == "male" else "रही")


def err(e: Exception, code=400):
    return JSONResponse({"error": str(e), "key_not_set": isinstance(e, KeyNotSet)}, code)


APPDIR = os.path.join(STATIC, "sahaaya")
DEMO_OTP = "123456"
# The numbers callers dial in the in-app phone; each one reaches one agent.
NUMBERS = {"08047182001": "service", "18004192002": "connect"}


@app.get("/")
def index():
    return FileResponse(os.path.join(APPDIR, "index.html"), headers={"Cache-Control": "no-cache"})


@app.get("/call")
def caller_page():
    """Calling-only screen for a second phone: dial the agent's number and talk."""
    return FileResponse(os.path.join(APPDIR, "index.html"), headers={"Cache-Control": "no-cache"})


@app.get("/api/service/bookings.csv")
def bookings_csv():
    import csv, io
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["When", "Name", "Mobile", "Problem / purpose"])
    rows = service.bookings_list(60)
    lang = (db.get("owner") or {}).get("dash_lang", "en")
    probs = translate(json.dumps([b["purpose"] or "" for b in rows], ensure_ascii=False), lang)["texts"] if rows else []
    for b, p in zip(rows, probs):
        w.writerow([b["start"], b["name"], b["phone"], p])
    return Response("﻿" + buf.getvalue(), media_type="text/csv",   # BOM so Excel shows Kannada/Hindi correctly
                    headers={"Content-Disposition": "attachment; filename=sahaaya-bookings.csv"})


@app.get("/classic")
def classic():
    return FileResponse(os.path.join(STATIC, "index.html"))


@app.get("/sw.js")
def service_worker():
    return FileResponse(os.path.join(APPDIR, "sw.js"), media_type="application/javascript")


@app.get("/manifest.webmanifest")
def manifest():
    return FileResponse(os.path.join(APPDIR, "manifest.webmanifest"), media_type="application/manifest+json")


# ---------------- app login (demo OTP, bound to one device) ----------------
@app.post("/api/auth/otp")
def auth_otp(mobile: str = Form(...)):
    m = re.sub(r"\D", "", mobile)[-10:]
    if len(m) != 10:
        return err(Exception("Enter a 10-digit mobile number."))
    return {"ok": True, "sent_to": m[:2] + "******" + m[-2:], "demo_otp": DEMO_OTP}


@app.post("/api/auth/login")
def auth_login(mobile: str = Form(...), otp: str = Form(...), device: str = Form(...)):
    m = re.sub(r"\D", "", mobile)[-10:]
    if otp.strip() != DEMO_OTP:
        return err(Exception("Wrong OTP. Please try again."))
    owner = db.get("owner") or {}
    if owner.get("mobile") and owner["mobile"] != m:
        owner = {}       # a different owner logs in on this install: start their own onboarding
    owner.update(mobile=m, device=device, logged_in=time.strftime("%Y-%m-%d %H:%M"))
    db.put("owner", owner)
    return {"ok": True, "owner": owner}


@app.get("/api/auth/me")
def auth_me(device: str = ""):
    owner = db.get("owner") or {}
    return {"logged_in": bool(owner.get("mobile")) and owner.get("device") == device, "owner": owner}


@app.post("/api/auth/logout")
def auth_logout():
    owner = db.get("owner") or {}
    owner.pop("device", None)
    db.put("owner", owner)
    return {"ok": True}


@app.post("/api/demo/reset")
def demo_reset():
    """Start fresh (for recording the demo): log out, forget the shop setup, bookings, calls and updates,
    so the next open shows the intro, login and setup again. The sample QuickKart connection is kept."""
    for k in ("owner", "setup_chat", "setup_topics_done", "callbacks", "caller_langs", "sc_settings", "voices", "agent_gender", "setup_confirm", "setup_turns"):
        db.run("DELETE FROM kv WHERE k=?", (k,))
    for t in ("appointments", "records", "calls", "notifications", "tickets"):
        db.run(f"DELETE FROM {t}")
    service.seed()                       # the default business template again (the owner replaces it in setup)
    return {"ok": True}


@app.post("/api/onboarding")
def onboarding(data: str = Form(...)):
    owner = db.get("owner") or {}
    owner.update(json.loads(data))
    db.put("owner", owner)
    return {"ok": True, "owner": owner}


@app.get("/api/lan")
def lan():
    """This computer's address on the Wi-Fi, so another phone can open the calling page."""
    import socket
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("10.255.255.255", 1))
        ip = s.getsockname()[0]
        s.close()
    except Exception:
        ip = "127.0.0.1"
    https = os.path.exists(os.path.join(os.path.dirname(os.path.dirname(__file__)), "certs", "sahaaya.crt"))
    # phones need https for the microphone; the https copy of the app runs on port 8443
    return {"ip": ip, "call_url": f"https://{ip}:8443/call" if https else f"http://{ip}:8000/call"}


DASH_LANGS = {"en": "English", "kn": "Kannada", "hi": "Hindi", "te": "Telugu"}


@app.post("/api/translate")
def translate(texts: str = Form(...), lang: str = Form("en")):
    """Dashboard text in ONE language: callers speak any language, the owner reads it in theirs.
    Results are cached, so each text is translated only once."""
    lang = lang if lang in DASH_LANGS else "en"
    items = [t for t in json.loads(texts) if isinstance(t, str)][:60]
    cache = db.get("tr_cache") or {}
    todo = [t for t in dict.fromkeys(items) if t.strip() and f"{lang}|{t}" not in cache]
    if todo:
        from .ai.llm import LLM
        try:
            msg = LLM().chat([{"role": "system", "content":
                f"Translate each item into simple {DASH_LANGS[lang]} for a shop owner's dashboard. Keep names, numbers, "
                "dates and times as they are. Mixed-language items are common (e.g. English words with Hindi or Kannada): "
                f"translate EVERY non-{DASH_LANGS[lang]} word, and write the result only in {DASH_LANGS[lang]} script. "
                "Return an item unchanged only if every word is already in that language. "
                "Answer with a JSON list of strings only, same order and length."},
                {"role": "user", "content": json.dumps(todo, ensure_ascii=False)}], temperature=0, max_tokens=1500)
            m = re.search(r"\[.*\]", msg.get("content") or "", re.S)
            out = json.loads(m.group(0)) if m else []
            if len(out) == len(todo):
                for src, dst in zip(todo, out):
                    # an English result that still has Indian-script words is half-done: don't keep it
                    if not (lang == "en" and re.search(r"[ऀ-ൿ]", str(dst))):
                        cache[f"{lang}|{src}"] = str(dst)
                db.put("tr_cache", dict(list(cache.items())[-3000:]))
        except Exception as e:
            print("translate error:", repr(e))
    return {"lang": lang, "texts": [cache.get(f"{lang}|{t}", t) for t in items]}


@app.get("/api/numbers")
def numbers():
    s = service.settings()
    p = connect.profile()
    return [{"number": "08047182001", "pretty": "080 4718 2001", "section": "service", "name": s.get("name", "My business")},
            {"number": "18004192002", "pretty": "1800 419 2002", "section": "connect",
             "name": (p.get("name") or "Company") + " support"}]


@app.post("/api/agent-gender")
def set_agent_gender(gender: str = Form(...)):
    if gender in ("male", "female"):
        db.put("agent_gender", gender)
    return {"ok": True, "gender": agent_gender()}


@app.post("/api/voice-provider")
def set_voice_provider(lang: str = Form(...), provider: str = Form(...)):
    v = db.get("voice_providers") or {}
    if provider in ("sarvam", "bhashini"):
        v[lang] = provider
    db.put("voice_providers", v)
    return {"ok": True, "providers": {l: speech.provider_for(l, v) for l in LANGS}}


@app.post("/api/voices")
def set_voice(lang: str = Form(...), voice: str = Form("")):
    v = db.get("voices") or {}
    if voice in VOICES:
        v[lang] = voice
    else:
        v.pop(lang, None)
    db.put("voices", v)
    return {"ok": True, "voices": v}


@app.get("/api/status")
def status():
    return {"keys": key_status(), "languages": {k: NAMES[k] for k in LANGS}, "voices": VOICES,
            "chosen_voices": db.get("voices") or {},
            "voice_providers": {l: speech.provider_for(l, db.get("voice_providers")) for l in LANGS},
            "agent_gender": agent_gender(),
            "bhashini": bhashini.available(),
            "voice_service": voice_service_ok(),     # cached 5 min: each check is a tiny paid Sarvam call "voice_service_problem": voice_service_reason(),
            "demo_dashboard_url": os.environ.get("DEMO_DASHBOARD_PUBLIC_URL", "http://localhost:9000"),
            "demo_dashboard_api": os.environ.get("DEMO_DASHBOARD_URL", "http://127.0.0.1:9000")}


# ---------------- voice helpers ----------------
def _sentences(t):
    return [p for p in re.split(r"(?<=[.!?।])\s+", t.strip()) if p] or [t]


VOICES = ["priya", "kavya", "neha", "shreya", "ritu", "roopa", "kavitha", "simran"]


def agent_gender() -> str:
    return db.get("agent_gender") or "male"


def speaker(lang: str) -> str | None:
    """The owner's chosen Sarvam voice for this language, else a voice that matches the agent's gender
    (male: Sarvam's default male voice; female: 'priya')."""
    chosen = (db.get("voices") or {}).get(lang)
    if chosen:
        return chosen
    return None if agent_gender() == "male" else "priya"


def say(text: str, lang: str) -> bytes:
    """Speak with the engine chosen for this language (Bhashini or Sarvam)."""
    from .ai.agent import fix_pronunciation
    text = fix_pronunciation(text)
    return speech.speak(text, lang, speaker(lang), provider=speech.provider_for(lang, db.get("voice_providers")))


def voice_clips(text: str, lang: str) -> list[str]:
    """Voice for the FIRST sentence only (so the caller hears it fast); the browser fetches the
    rest in parallel from /api/tts while the first one plays."""
    if not voice_service_ok():
        return []          # the browser then speaks with its own built-in voice
    try:
        return [base64.b64encode(say(_sentences(text)[0], lang)).decode()]
    except Exception as e:
        mark_voice_down(str(e)[:80])
        return []


FILLERS = {
    "kn": ["ಹಾ, ಒಂದ್ ನಿಮಿಷ sir.", "ಸರಿ, ನೋಡ್ತೀನಿ.", "ಓಕೆ ಓಕೆ."],
    "hi": ["जी, एक मिनट.", "अच्छा, देखता हूँ.", "हाँ जी."],
    "te": ["ఆ, ఒక్క నిమిషం అండి.", "సరే, చూస్తాను.", "అలాగే."],
    "en": ["Sure, one sec.", "Okay, let me see.", "Mm-hmm."],
}


@app.get("/api/filler")
def filler(lang: str = "en", i: int = 0):
    """Short 'one moment' phrases, generated once and cached: played the instant the caller stops
    talking, so there is no dead silence while the agent thinks."""
    lang = lang if lang in FILLERS else "en"
    if lang == "hi" and agent_gender() == "female":
        FILLERS["hi"][1] = "अच्छा, देखती हूँ."
    elif lang == "hi":
        FILLERS["hi"][1] = "अच्छा, देखता हूँ."
    i = i % len(FILLERS[lang])
    path = os.path.join(db.DATA_DIR if hasattr(db, "DATA_DIR") else ".", f"filler_{lang}_{i}_{agent_gender()}_{speech.provider_for(lang, db.get('voice_providers'))}_{speaker(lang) or 'default'}.b64")
    if os.path.exists(path):
        return {"audio": open(path).read()}
    if not voice_service_ok():
        return {"audio": None}
    try:
        a = base64.b64encode(say(FILLERS[lang][i], lang)).decode()
        open(path, "w").write(a)
        return {"audio": a}
    except Exception:
        return {"audio": None}


@app.post("/api/tts")
def tts(text: str = Form(...), lang: str = Form("en")):
    try:
        return {"audio": base64.b64encode(say(text, lang)).decode()}
    except Exception as e:
        return err(e)


def hear(audio: bytes, fallback_lang: str) -> dict:
    require_keys(voice=True)
    h = speech.transcribe_smart(audio, fallback_lang)
    if h["lang"] == "en" and h["text"]:
        h["lang"] = detect_romanized(h["text"]) or "en"
    if h["lang"] not in LANGS:
        h["lang"] = "en" if h["text"] else fallback_lang
    return h


# ---------------- calls (both sections) ----------------
CONFIRM_Q = {"en": "Sure, I'll check that. First, are you calling from your registered number ending in {last4}?",
             "hi": "ज़रूर, मैं देखता हूँ। पहले बताइए, क्या आप अपने registered number से call कर रहे हैं, जो {last4} पर ख़त्म होता है?",
             "kn": "ಖಂಡಿತ, ನೋಡ್ತೀನಿ. ಮೊದಲು, ನೀವು {last4} ಇಂದ ಕೊನೆಯಾಗುವ registered number ಇಂದ call ಮಾಡ್ತಿದ್ದೀರಾ?",
             "te": "తప్పకుండా, చూస్తాను. ముందుగా, మీరు {last4} తో ముగిసే registered number నుంచి call చేస్తున్నారా?"}
NOT_CONFIRMED = {"en": "For your safety, I can share account details only on a call from your registered number. Please call us from that number.",
                 "hi": "आपकी सुरक्षा के लिए, account की जानकारी सिर्फ़ registered number से call पर ही दे सकते हैं। कृपया उसी number से call कीजिए।",
                 "kn": "ನಿಮ್ಮ ಸುರಕ್ಷತೆಗಾಗಿ, registered number ಇಂದ call ಮಾಡಿದಾಗ ಮಾತ್ರ account ವಿವರ ಹೇಳಬಹುದು. ದಯವಿಟ್ಟು ಆ number ಇಂದ call ಮಾಡಿ.",
                 "te": "మీ భద్రత కోసం, registered number నుంచి call చేసినప్పుడే account వివరాలు చెప్పగలం. దయచేసి ఆ number నుంచి call చేయండి."}
YES = re.compile(r"\b(yes|yeah|yep|ya|yup|correct|right|sure|ok|okay|haan|haa|ha|han|ji|hmm)\b|हाँ|हां|जी|ಹೌದು|ಹೂಂ|ಹಾ|అవును|ఆ|సరే", re.I)


@app.post("/api/call/start")
def call_start(section: str = Form(...), caller: str = Form(...), lang: str = Form("kn")):
    lang = _remembered_lang(caller) or (lang if lang in LANGS else "en")   # a returning caller hears their own language
    try:
        require_keys()
    except KeyNotSet as e:
        return err(e)
    known = ""
    if section == "service":
        cfg = service.settings()
        if cfg.get("active") is False:
            return err(Exception("The agent is paused. Switch it to Active in the Service Center tab."))
        agent = Agent(service.persona(), service.tools(caller), caller, turn_rules=service.turn_rules(), expose_caller=False,
                      gender=agent_gender())
        lang = lang or cfg.get("default_language", "kn")
        greet = greeting(lang, cfg["name"], cfg["agent_name"], cfg.get("announce_ai", False), agent_gender())
    else:
        conn = connect.connection()
        if not conn:
            return err(Exception("Connect a dashboard first (Dashboard Connect tab)."))
        tools, _guard = connect.tools(caller)
        known = connect.prefetch(caller, {t.name: t for t in tools})
        agent = Agent(connect.persona() + "\n" + known, tools, caller, turn_rules=connect.turn_rules(), gender=agent_gender())
        p = connect.profile()
        greet = greeting(lang, p["name"] + " support", p["agent_name"], p.get("announce_ai", False), agent_gender())
    agent.say_first(greet)
    sid = uuid.uuid4().hex[:12]
    digits = re.sub(r"\D", "", caller)[-10:]
    CALLS[sid] = {"section": section, "agent": agent, "lang": lang, "caller": caller, "misheard": 0,
                  "transcript": [{"who": "agent", "text": greet, "lang": lang}],
                  # company calls: the caller's number matches an account -> confirm it before any details
                  "confirm": "ask" if section == "connect" and len(digits) == 10 and digits in known else None,
                  "last4": digits[-4:]}
    return {"session": sid, "reply": greet, "lang": lang, "audio": voice_clips(greet, lang), "rest": _sentences(greet)[1:]}


# ---------------- repair done -> the agent calls the customer back ----------------
CALLBACK_RULES = """THIS IS AN OUTGOING CALL that you made to the customer: their repair is DONE and ready to collect.
- Tell them it is ready and ask them to come to the shop to collect it (say the shop's open hours if asked).
- If they ask how much it costs, the bill, charges or payment: do NOT say any amount. Say the staff will tell the exact
  amount at the shop, please visit the shop.
- Keep it short and friendly. When they have understood, thank them and end the call."""


def _callbacks() -> list:
    return db.get("callbacks", [])


def _save_callbacks(cbs):
    db.put("callbacks", cbs[-200:])


def _remembered_lang(phone: str):
    """The language this customer spoke last time (saved per phone number), or None for a new caller."""
    p = re.sub(r"\D", "", phone)[-10:]
    lang = (db.get("caller_langs") or {}).get(p)
    if lang in LANGS:
        return lang
    masked = p[:2] + "******" + p[-2:]
    r = db.q("SELECT lang FROM calls WHERE caller=? ORDER BY created DESC LIMIT 1", (masked,), one=True)
    return r["lang"] if r and r["lang"] in LANGS else None


def _remember_lang(phone: str, lang: str):
    p = re.sub(r"\D", "", phone)[-10:]
    if len(p) == 10 and lang in LANGS:
        m = db.get("caller_langs") or {}
        m[p] = lang
        db.put("caller_langs", m)


def _last_lang(phone: str) -> str:
    return _remembered_lang(phone) or "en"


@app.get("/api/service/jobs")
def service_jobs():
    """Bookings for the dashboard: upcoming and recent, with repair-done / callback status."""
    import datetime
    since = (datetime.date.today() - datetime.timedelta(days=14)).isoformat()
    rows = db.q("SELECT id,name,phone,purpose,start,status FROM appointments WHERE status IN ('booked','done') "
                "AND start>=? AND phone!='9000000000' ORDER BY start LIMIT 60", (since,))
    cb = {c["booking_id"]: c for c in _callbacks()}
    for r in rows:
        c = cb.get(r["id"])
        r["callback"] = c["status"] if c else None
    return rows


@app.post("/api/service/done")
def repair_done(booking_id: int = Form(...)):
    b = db.q("SELECT * FROM appointments WHERE id=?", (booking_id,), one=True)
    if not b:
        return err(Exception("Booking not found."), 404)
    db.run("UPDATE appointments SET status='done' WHERE id=?", (booking_id,))
    cbs = [c for c in _callbacks() if c["booking_id"] != booking_id]
    cbs.append({"id": uuid.uuid4().hex[:10], "booking_id": booking_id, "phone": b["phone"], "name": b["name"],
                "purpose": b["purpose"], "status": "ringing", "lang": _last_lang(b["phone"]), "created": time.time()})
    _save_callbacks(cbs)
    db.notify("service", f"Repair done for {b['name']} ({b['purpose']}). The agent is calling them to collect it.")
    return {"ok": True}


@app.get("/api/callbacks")
def callbacks_for(phone: str):
    """The customer's phone asks: is the shop calling me? (ringing callbacks older than 2 minutes count as missed)"""
    p = re.sub(r"\D", "", phone)[-10:]
    cbs, out, changed = _callbacks(), None, False
    for c in cbs:
        if c["status"] == "ringing" and time.time() - c["created"] > 120:
            c["status"], changed = "missed", True
            db.notify("service", f"{c['name']} did not answer the repair-done call. Please call them.")
        if c["status"] == "ringing" and c["phone"] == p:
            out = c
    if changed:
        _save_callbacks(cbs)
    s = service.settings()
    return {"call": out and {"id": out["id"], "from": s.get("name"), "number": "080 4718 2001"}}


@app.post("/api/callbacks/{cb_id}/answer")
def callback_answer(cb_id: str):
    cbs = _callbacks()
    c = next((x for x in cbs if x["id"] == cb_id), None)
    if not c or c["status"] != "ringing":
        return err(Exception("This call has ended."), 404)
    try:
        require_keys()
    except KeyNotSet as e:
        return err(e)
    cfg, lang = service.settings(), c["lang"]
    agent = Agent(service.persona() + "\n" + CALLBACK_RULES +
                  f"\nCustomer: {c['name']}, repair: {c['purpose']}.", service.tools(c["phone"]), c["phone"],
                  turn_rules=service.turn_rules(), expose_caller=False, gender=agent_gender())
    greet = ""
    try:
        from .ai.llm import LLM
        greet = (LLM().chat([{"role": "system", "content":
            f"Write the opening of a phone call in {NAMES.get(lang, 'English')} (natural, spoken, max 2 short sentences). "
            f"You are {cfg['agent_name']} from {cfg['name']} calling {c['name']}: their repair ({c['purpose']}) is done, "
            "please come to the shop to collect it. Only the words to say."}], temperature=0.4, max_tokens=150)
            .get("content") or "").strip().strip('"')
    except Exception as e:
        print("callback greeting error:", repr(e))
    if not greet:
        lang = "en"
        greet = (f"Hello {c['name']}, this is {cfg['agent_name']} from {cfg['name']}. Good news, your repair is done. "
                 "Please come to the shop to collect it.")
    agent.say_first(greet)
    sid = uuid.uuid4().hex[:12]
    CALLS[sid] = {"section": "service", "agent": agent, "lang": lang, "caller": c["phone"], "misheard": 0,
                  "transcript": [{"who": "agent", "text": greet, "lang": lang}], "confirm": None,
                  "last4": c["phone"][-4:], "callback": cb_id}
    c["status"] = "answered"
    _save_callbacks(cbs)
    db.notify("service", f"{c['name']} answered: the agent told them the repair is done and to collect it.")
    return {"session": sid, "reply": greet, "lang": lang, "audio": voice_clips(greet, lang), "rest": _sentences(greet)[1:],
            "name": cfg["name"], "pretty": "080 4718 2001"}


@app.post("/api/callbacks/{cb_id}/decline")
def callback_decline(cb_id: str):
    cbs = _callbacks()
    for c in cbs:
        if c["id"] == cb_id and c["status"] == "ringing":
            c["status"] = "missed"
            db.notify("service", f"{c['name']} declined the repair-done call. Please call them.")
    _save_callbacks(cbs)
    return {"ok": True}


@app.post("/api/call/turn")
async def call_turn(session: str = Form(...), text: str = Form(None), audio: UploadFile = File(None)):
    c = CALLS.get(session)
    if not c:
        return err(Exception("Call ended or expired. Start a new call."), 404)
    agent, t0 = c["agent"], time.time()
    n = len(agent.actions)
    checked = False          # True on the turn the agent looks up the confirmed caller in the dashboard
    try:
        if audio is not None:
            if not voice_service_ok():
                return err(Exception(f"Voice service unavailable ({voice_service_reason() or 'offline'}). Please type, "
                                     "or use Chrome so the phone's own speech recognition is used."))
            h = await run_in_threadpool(hear, await audio.read(), c["lang"])
            text, lang = h["text"], h["lang"]
        else:
            text = (text or "").strip()
            lang = detect_script_language(text, c["lang"])
            if lang == "en":
                lang = detect_romanized(text) or "en"
            if lang not in LANGS:
                lang = "en"
            if lang == "en" and c["lang"] != "en" and not re.search(r"[a-zA-Z]{3,}", text):
                lang = c["lang"]
        if len(text) < 2:      # silence or noise
            c["misheard"] += 1
            if c["misheard"] < 3:
                # background noise, not speech: stay quiet instead of saying "I can't hear you" each time
                return {"heard": "", "reply": "", "silent": True, "lang": c["lang"], "audio": [], "actions": [], "ended": False,
                        "timing": {"total": round(time.time() - t0, 1)}}
            reply = REPEAT.get(c["lang"], REPEAT["en"])
            if c["misheard"] >= 3:
                reply = {"kn": "ಸರಿಯಾಗಿ ಕೇಳಿಸುತ್ತಿಲ್ಲ. ನಮ್ಮ staff ನಿಮಗೆ ಮತ್ತೆ call ಮಾಡುತ್ತಾರೆ."}.get(
                    c["lang"], "The line is not clear. Our staff will call you back shortly.")
                service.create_ticket("Callback: unclear line", "caller could not be heard", c["caller"],
                                      section=c["section"])
            return {"heard": "", "reply": reply, "lang": c["lang"], "audio": voice_clips(reply, c["lang"]),
                    "actions": [], "ended": False, "timing": {"total": round(time.time() - t0, 1)}}
        # a short "ok" / "haan" / "yes" must not switch the call's language
        if lang != c["lang"] and len(re.findall(r"\w+", text)) <= 3:
            lang = c["lang"]
        c["misheard"], c["lang"] = 0, lang
        t1 = time.time()
        if c.get("confirm") == "ask":            # first: is this really the account holder's phone?
            c["confirm"], c["asked_for"] = "waiting", text
            reply = CONFIRM_Q.get(lang, CONFIRM_Q["en"]).format(last4=c["last4"])
        elif c.get("confirm") == "waiting":
            if YES.search(text):
                c["confirm"], checked = "done", True
                reply = await run_in_threadpool(agent.reply, f"{c['asked_for']}\n(I confirmed I am calling from my registered number.)", lang)
            else:
                c["confirm"] = "refused"
                reply = NOT_CONFIRMED.get(lang, NOT_CONFIRMED["en"])
        elif c.get("confirm") == "refused":
            reply = NOT_CONFIRMED.get(lang, NOT_CONFIRMED["en"])
        else:
            reply = await run_in_threadpool(agent.reply, text, lang)     # in a thread: the server stays free meanwhile
        t2 = time.time()
    except KeyNotSet as e:
        return err(e)
    except Exception as e:     # never leave the caller in silence
        print("turn error:", repr(e))
        reply, lang, text, t1, t2 = ("Sorry, I'm having a small technical problem. A staff member will call you back.",
                                     "en", text or "", t0, time.time())
    c["transcript"] += [{"who": "caller", "text": text, "lang": lang}, {"who": "agent", "text": reply, "lang": lang}]
    clips = voice_clips(reply, lang)
    if agent.ended:
        _save(session)
    return {"heard": text, "reply": reply, "lang": lang, "audio": clips, "rest": _sentences(reply)[1:], "ended": agent.ended,
            "checked_dashboard": checked,
            "actions": [{"tool": a["tool"], "args": a["args"], "result": a["result"]} for a in agent.actions[n:]],
            "timing": {"listen": round(t1 - t0, 1), "think": round(t2 - t1, 1), "speak": round(time.time() - t2, 1),
                       "provider": agent.llm.last_provider}}


def _save(sid):
    c = CALLS.pop(sid, None)
    if not c or len(c["transcript"]) < 2:
        return
    spoke = [t["lang"] for t in c["transcript"] if t["who"] == "caller" and len(t.get("text") or "") > 3]
    if spoke:
        _remember_lang(c["caller"], max(set(spoke), key=spoke.count))   # the language they mostly spoke
    if c.get("callback"):
        cbs = _callbacks()
        for x in cbs:
            if x["id"] == c["callback"]:
                x["status"] = "completed"
        _save_callbacks(cbs)
    masked = c["caller"][:2] + "******" + c["caller"][-2:]
    data = json.dumps(c["transcript"], ensure_ascii=False).replace(c["caller"], masked)
    acts = json.dumps(c["agent"].actions, ensure_ascii=False, default=str).replace(c["caller"], masked)
    db.run("INSERT INTO calls(id,section,caller,lang,transcript,actions) VALUES(?,?,?,?,?,?)",
           (sid, c["section"], masked, c["lang"], data, acts))


@app.post("/api/call/end")
def call_end(session: str = Form(...)):
    _save(session)
    return {"ok": True}


@app.get("/api/calls")
def calls(section: str):
    rows = db.q("SELECT * FROM calls WHERE section=? ORDER BY created DESC LIMIT 30", (section,))
    for r in rows:
        r["transcript"], r["actions"] = json.loads(r["transcript"]), json.loads(r["actions"] or "[]")
    return rows


@app.get("/api/notifications")
def notifications(section: str):
    return db.q("SELECT * FROM notifications WHERE section=? ORDER BY id DESC LIMIT 20", (section,))


# ---------------- Section 1: Service Center ----------------
@app.get("/api/service/overview")
def service_overview():
    import datetime
    today = datetime.date.today()
    days = [(today + datetime.timedelta(i)).isoformat() for i in range(3)]
    sched = {d: db.q("SELECT * FROM appointments WHERE status='booked' AND start LIKE ? ORDER BY start", (d + "%",))
             for d in days}
    free = {}
    for d in days:
        f = service.free_slots(d)
        free[d] = {**f, "free": f.get("free", [])[:8], "more_free_slots": max(0, len(f.get("free", [])) - 8)}
    return {"settings": service.settings(), "schedule": sched, "free": free,
            "records": db.q("SELECT * FROM records ORDER BY due DESC"),
            "bookings": service.bookings_list(),
            "templates": {k: v["label"] for k, v in TEMPLATES.items()},
            "tickets": db.q("SELECT * FROM tickets WHERE section='service' ORDER BY created DESC")}


@app.post("/api/service/settings")
def service_settings(data: str = Form(...)):
    service.save_settings(json.loads(data))
    return {"ok": True}


@app.post("/api/service/template")
def service_template(kind: str = Form(...)):
    service.apply_template(kind)
    return {"ok": True, "settings": service.settings()}


@app.post("/api/service/describe")
async def service_describe(text: str = Form(None), lang: str = Form("en"), audio: UploadFile = File(None)):
    """Owner describes the business by voice or text, in any language -> settings filled in."""
    try:
        require_keys(voice=audio is not None)
        if audio is not None:
            h = hear(await audio.read(), lang)
            text, lang = h["text"], h["lang"]
        else:
            lang = detect_script_language(text or "", lang)
        if not text:
            return err(Exception("Didn't hear anything, please try again."))
        out = service.setup_from_description(text, lang)
        rb = out.get("readback", "")
        out.update(heard=text, lang=lang, audio=voice_clips(rb, lang) if out.get("ok") else [],
                   rest=_sentences(rb)[1:] if out.get("ok") else [])
        return out
    except KeyNotSet as e:
        return err(e)


@app.post("/api/setup/turn")
async def setup_turn(text: str = Form(None), lang: str = Form("en"), audio: list[UploadFile] = File(None),
                     lock_lang: int = Form(0)):
    """Owner talks to the setup assistant (voice or text, any language).
    audio may be several pieces of one long answer (each under ~30 s, Sarvam's limit per request): heard in order and joined.
    lock_lang=1: the owner chose a language, so the whole interview stays in it."""
    chosen = lang if lang in LANGS else "en"
    try:
        require_keys(voice=bool(audio))
        if audio:
            parts, langs = [], []
            for piece in audio:
                raw = await piece.read()
                if len(raw) < 2000:
                    continue
                h = hear(raw, chosen)
                if lock_lang and chosen != "en" and h["lang"] != chosen and h["text"]:
                    try:        # heard as another language: listen again with the chosen language as the hint
                        h2 = speech.transcribe(raw, chosen)
                        h = h2 if h2["text"] else h
                    except Exception:
                        pass
                if h["text"]:
                    parts.append(h["text"]); langs.append(h["lang"])
            text = " ".join(parts)
            lang = max(set(langs), key=langs.count) if langs else chosen
            print(f"setup voice: {len(audio)} piece(s), heard {text[:80]!r} ({lang})")
        else:
            lang = detect_script_language(text or "", lang)
            lang = lang if lang in LANGS else "en"
        if not text:
            return err(Exception("Didn't catch any words. Speak a little closer to the microphone, or type instead."))
        if lock_lang:
            lang = chosen
        try:
            out = await run_in_threadpool(setup_assistant.turn, text, lang)
        except RuntimeError as e:          # the AI service was slow or down: keep the owner's answer, ask to resend
            print("setup turn error:", repr(e)[:200])
            return err(Exception("The AI is busy right now. Please send that answer again."))
        out.update(heard=text, lang=lang, audio=voice_clips(out["reply"], lang), rest=_sentences(out["reply"])[1:])
        return out
    except KeyNotSet as e:
        return err(e)


@app.get("/api/setup/history")
def setup_history():
    return setup_assistant.history()


@app.post("/api/setup/finish")
def setup_finish():
    """The owner pressed "Finish & open dashboard": anything not mentioned keeps its default."""
    return setup_assistant.finish_now()


@app.post("/api/setup/reset")
def setup_reset():
    setup_assistant.reset()
    return {"ok": True}


@app.get("/api/service/callers")
def service_callers():
    rows = db.q("SELECT DISTINCT phone, name, title FROM records")
    return [{"phone": r["phone"], "name": f"{r['name']} — {r['title']}"} for r in rows]


# ---------------- Section 2: Dashboard Connect ----------------
@app.get("/api/connect")
def connect_get():
    c = connect.connection()
    if c:
        c = {**c, "api_key": "••••" + c["api_key"][-3:]}
    return {"connection": c, "rules": connect.rules(), "profile": connect.profile(),
            "tickets": db.q("SELECT * FROM tickets WHERE section='connect' ORDER BY created DESC")}


@app.post("/api/connect")
def connect_post(base_url: str = Form(...), api_key: str = Form(""), key_header: str = Form("X-API-Key"),
                 name: str = Form("")):
    return connect.discover(base_url, api_key, key_header, name)


@app.post("/api/connect/profile")
def connect_profile(name: str = Form(""), about: str = Form(""), agent_name: str = Form("")):
    connect.save_profile({"name": name, "about": about, "agent_name": agent_name})
    return {"ok": True}


@app.post("/api/connect/describe")
async def connect_describe(text: str = Form(None), lang: str = Form("en"), audio: UploadFile = File(None)):
    try:
        require_keys(voice=audio is not None)
        if audio is not None:
            h = hear(await audio.read(), lang)
            text, lang = h["text"], h["lang"]
        else:
            lang = detect_script_language(text or "", lang)
        if not text:
            return err(Exception("Didn't hear anything, please try again."))
        out = connect.describe_company(text, lang)
        rb = out.get("readback", "")
        out.update(heard=text, lang=lang, audio=voice_clips(rb, lang) if out.get("ok") else [],
                   rest=_sentences(rb)[1:] if out.get("ok") else [])
        return out
    except KeyNotSet as e:
        return err(e)


@app.post("/api/connect/permission")
def connect_perm(op_id: str = Form(...), permission: str = Form(...)):
    connect.set_permission(op_id, permission)
    return {"ok": True}


@app.post("/api/teach")
async def teach(text: str = Form(None), lang: str = Form("en"), audio: UploadFile = File(None)):
    try:
        require_keys(voice=audio is not None)
        if audio is not None:
            h = hear(await audio.read(), lang)
            text, lang = h["text"], h["lang"]
        else:
            lang = detect_script_language(text or "", lang)
        if not text:
            return err(Exception("Didn't hear anything, please try again."))
        out = connect.teach(text, lang)
        rb = out.get("readback", "")
        out.update(heard=text, lang=lang, audio=voice_clips(rb, lang) if out.get("ok") else [],
                   rest=_sentences(rb)[1:] if out.get("ok") else [])
        return out
    except KeyNotSet as e:
        return err(e)


@app.post("/api/rules/{rule_id}")
def rule(rule_id: int, action: str = Form(...)):
    connect.approve_rule(rule_id, approved=action == "approve", delete=action == "delete")
    return {"ok": True}


# Live hosting (one server): the sample QuickKart admin dashboard runs inside the app at /quickkart.
if os.environ.get("MOUNT_SAMPLE_DASHBOARD") == "1":
    os.environ.setdefault("DEMO_DASHBOARD_URL", f"http://127.0.0.1:{os.environ.get('PORT', '8000')}/quickkart")
    os.environ.setdefault("DEMO_DASHBOARD_PUBLIC_URL", "/quickkart/")
    from sample_dashboard.main import app as _quickkart
    app.mount("/quickkart", _quickkart)
