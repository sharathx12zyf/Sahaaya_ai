"""Setup by conversation: the owner talks to Sahaaya (any language) about their requirements,
Sahaaya asks follow-up questions one at a time, and changes the agent's settings as they talk.
Example: "I need 1-hour slots, be on 24/7, book customers and show me their name, mobile and problem."
"""
import re

from . import db
from .ai.agent import Tool, calendar_hint
from .ai.languages import NAMES
from .ai.llm import LLM, tool_args
from .service_center import core as service
from .service_center.templates import TEMPLATES

KEY = "setup_chat"
_CURRENT: dict = {}          # the conversation of the turn being handled (for the "bare yes" guard)


def _summary() -> dict:
    s = service.settings()
    return {k: s.get(k) for k in ("type", "name", "agent_name", "open", "close", "slot_minutes", "closed_days", "break",
                                  "features", "words", "info", "steps", "catalog", "announce_ai", "active")}


# The interview: every topic the agent must ask about before setup can finish (in this order).
TOPICS = {
    "business": "the shop/business name and what kind of business it is",
    "does": "what the agent should do on calls: book appointments/slots, take orders, tell repair/job status",
    "days": "which days the shop is open (or closed days)",
    "hours": "opening and closing time (or open 24/7)",
    "break": "lunch break time, if any",
    "slot": "how long each appointment slot is (e.g. 30 minutes, 1 hour)",
    "collect": "what to note from every customer (name, device/model, problem, address…). Mobile is saved automatically",
    "price": "what to say when customers ask the price (tell a price list, or 'please visit, we check and give a quotation')",
    "info": "anything callers must be told (for example the shop address)",
    "agent": "the agent's name, and male or female voice",
}
TOPIC_FIELDS = {"business": ("name", "type"), "does": ("bookings", "orders", "records"), "days": ("closed_days", "open_24_7"),
                "hours": ("open", "close", "open_24_7"), "break": ("break", "open_24_7"), "slot": ("slot_minutes",),
                "collect": ("booking_asks",), "price": ("steps",), "info": ("info",), "agent": ("agent_name", "agent_gender")}
DONE_KEY = "setup_topics_done"
CONFIRM_KEY = "setup_confirm"          # True once everything is known and the ONE final confirmation was asked
TURNS_KEY = "setup_turns"
# a short "yes / go ahead" in any of the app's languages (Hindi/Kannada/Telugu in script or in English letters)
YES_RE = re.compile(r"^\W*(yes|yeah|yep|ok|okay|sure|correct|right|fine|done|confirm|go ahead|perfect|good|haan|haa|ha|han|ji|"
                    r"theek|thik|sahi|kar do|kardo|karo|hau|houdu|sari|avunu|aunu|"
                    r"हाँ|हां|हा|जी|ठीक|सही|कर दो|करो|बिल्कुल|ಹೌದು|ಸರಿ|ಓಕೆ|అవును|సరే|ఓకే)", re.I)
NO_RE = re.compile(r"\b(no|not|change|wrong|nahi|nahin|illa|ledu)\b|नहीं|बदल|ಬೇಡ|ಇಲ್ಲ|వద్దు|లేదు", re.I)
CONFIRM_Q = {
    "en": "Shall I save this and open your dashboard? Say yes, or tell me what to change.",
    "hi": "क्या मैं इसे save करके आपका dashboard खोल दूँ? हाँ बोलिए, या बताइए क्या बदलना है।",
    "kn": "ಇದನ್ನು save ಮಾಡಿ ನಿಮ್ಮ dashboard ತೆರೆಯಲೇ? ಹೌದು ಎನ್ನಿ, ಅಥವಾ ಏನು ಬದಲಾಯಿಸಬೇಕು ಹೇಳಿ.",
    "te": "దీన్ని save చేసి మీ dashboard తెరవనా? అవును అనండి, లేదా ఏమి మార్చాలో చెప్పండి.",
}
DONE_MSG = {
    "en": "Done! Your agent is ready. Opening your dashboard now.",
    "hi": "हो गया! आपका agent तैयार है। अब आपका dashboard खुल रहा है।",
    "kn": "ಆಯ್ತು! ನಿಮ್ಮ agent ಸಿದ್ಧವಾಗಿದೆ. ಈಗ ನಿಮ್ಮ dashboard ತೆರೆಯುತ್ತಿದೆ.",
    "te": "అయిపోయింది! మీ agent సిద్ధంగా ఉంది. ఇప్పుడు మీ dashboard తెరుస్తున్నాను.",
}


def finish_now() -> dict:
    """Finish the setup: any topic not mentioned keeps its sensible default."""
    _mark(*TOPICS)
    db.put(CONFIRM_KEY, False)
    return {"done": True, "now": _summary()}


def _done() -> list:
    return db.get(DONE_KEY, [])


def _mark(*topics):
    d = _done()
    db.put(DONE_KEY, d + [t for t in topics if t in TOPICS and t not in d])


def _missing() -> list:
    d = _done()
    miss = [t for t in TOPICS if t not in d]
    if not service.settings().get("features", {}).get("bookings") and "slot" in miss:
        miss.remove("slot")                               # no appointments -> no slot length to ask
    return miss


def _known() -> dict:
    """Only the settings of topics the owner actually answered (template defaults are hidden from the interview)."""
    s, d = service.settings(), _done()
    show = {"business": ("name", "type"), "does": ("features",), "days": ("closed_days",), "hours": ("open", "close"),
            "break": ("break",), "slot": ("slot_minutes",), "collect": ("words",), "price": ("steps", "catalog"),
            "info": ("info",), "agent": ("agent_name",)}
    return {k: s.get(k) for t in d for k in show.get(t, ())}


def _update(**kw) -> dict:
    # guard: a bare "yes/ok" cannot carry details, so nothing may be saved from it (the model sometimes saves its own examples)
    last = next((m.get("content") or "" for m in reversed(_CURRENT.get("msgs", [])) if m.get("role") == "user"), "")
    if re.fullmatch(r"\W*(yes|yeah|ok|okay|right|correct|sure|haan|ha|ji|ಹೌದು|हाँ|అవును)[\W\s]*(that'?s right|correct)?\W*", last.strip().lower()):
        return {"saved": False, "error": "The owner only said yes: nothing to save. Ask them for the actual details."}
    _mark(*[t for t, fields in TOPIC_FIELDS.items() if any(kw.get(f) not in (None, "") for f in fields)])
    if kw.get("bookings") is False and kw.get("orders") is not None:
        _mark("slot")
    if isinstance(kw.get("break"), str) and "-" in kw["break"]:
        kw["break"] = [x.strip() for x in kw["break"].split("-", 1)]
    allowed = {"name", "agent_name", "open", "close", "slot_minutes", "closed_days", "break", "info", "steps",
               "announce_ai", "booking_name", "booking_asks"}
    upd = {k: v for k, v in kw.items() if k in allowed and v not in (None, "")}
    if kw.get("agent_gender") in ("male", "female"):
        db.put("agent_gender", kw["agent_gender"])
    if "type" in kw and kw["type"] in TEMPLATES and kw["type"] != service.settings()["type"]:
        service.apply_template(kw["type"], keep_name=True)
        _clean_start()
    if kw.get("open_24_7"):
        upd.update(open="00:00", close="24:00", closed_days=[], **({"break": []} if "break" not in upd else {}))
    if isinstance(upd.get("break"), str) and upd["break"].strip().lower() in ("none", "no", "no break", ""):
        upd["break"] = []
    if upd.get("break") in ("none", "no", [], ["none"]):
        upd["break"] = []
    if "slot_minutes" in upd:
        upd["slot_minutes"] = _minutes(upd["slot_minutes"])
        if not upd["slot_minutes"]:
            upd.pop("slot_minutes")
    words = {}
    if upd.get("booking_name"):
        words["booking"] = upd.pop("booking_name")
    if upd.get("booking_asks"):
        words["purpose"] = upd.pop("booking_asks")
    if words:
        upd["words"] = words
    feats = {k: bool(kw[k]) for k in ("bookings", "orders", "records") if isinstance(kw.get(k), bool)}
    if feats:
        upd["features"] = feats
    if isinstance(upd.get("closed_days"), str):
        upd["closed_days"] = [d.strip().title() for d in upd["closed_days"].split(",") if d.strip() and d.strip().lower() != "none"]
    service.save_settings(upd)
    return {"saved": True, "now": _summary()}


def _minutes(v) -> int:
    """60, "60", "1 hour", "1.5 hours", "30 min", "half an hour" -> minutes (0 if unreadable)."""
    t = str(v).lower().strip()
    if "half" in t:
        return 30
    m = re.search(r"\d+(\.\d+)?", t)
    if not m:
        return 60 if "hour" in t else 0
    n = float(m.group())
    return int(n * 60) if ("hour" in t or "hr" in t) else int(n)


def _clean_start():
    """The owner's own setup starts clean: no sample facts, prices or customers from the template,
    so the agent only ever says what THIS owner told it."""
    service.save_settings({"info": "", "catalog": [], "steps": "", "words": {"purpose": "name and what they need"}})
    db.run("DELETE FROM records")
    db.run("DELETE FROM appointments")


def _set_items(items: str) -> dict:
    """items: 'Screen replacement | 1500 | job | 1 hour; Battery | 1200 | job | 30 min'"""
    rows = []
    for part in items.split(";"):
        f = [x.strip() for x in part.split("|")]
        if f and f[0]:
            rows.append([f[0], service._num(f[1]) if len(f) > 1 else 0, f[2] if len(f) > 2 else "", f[3] if len(f) > 3 else ""])
    service.save_settings({"catalog": rows})
    return {"saved": True, "items": rows}


TOOLS = [
    Tool("update_settings", "Save what the owner said. Only fields they mentioned.", {
        "type": {"type": "string", "description": "business type: " + ", ".join(TEMPLATES)},
        "name": {"type": "string"}, "agent_name": {"type": "string", "description": "the agent's human name"},
        "open": {"type": "string", "description": "HH:MM 24h"}, "close": {"type": "string", "description": "HH:MM 24h"},
        "open_24_7": {"type": "boolean", "description": "true if open all day every day"},
        "slot_minutes": {"type": "string", "description": "e.g. 60 for 1-hour slots"},
        "closed_days": {"type": "string", "description": "comma separated weekdays, or none"},
        "break": {"type": "string", "description": "lunch break as 'HH:MM-HH:MM' (24h), or 'none'"},
        "bookings": {"type": "boolean"}, "orders": {"type": "boolean"}, "records": {"type": "boolean"},
        "booking_name": {"type": "string", "description": "what a booking is called, e.g. repair appointment"},
        "booking_asks": {"type": "string", "description": "what to collect from the caller, e.g. name, mobile and device problem"},
        "info": {"type": "string", "description": "facts callers may be told (address, delivery, payment), in English"},
        "steps": {"type": "string", "description": "how the agent must handle calls, in English, e.g. 'never quote a price; ask them to visit for inspection, then a quotation is given'"},
        "announce_ai": {"type": "boolean", "description": "say 'AI assistant' in the greeting"},
        "agent_gender": {"type": "string", "description": "male or female voice/agent, if the owner says"},
    }, lambda **a: _update(**a)),
    Tool("set_items", "Save the owner's list of services/items with prices.",
         {"items": {"type": "string", "description": "'name | price | unit | note; ...'"}}, _set_items, ["items"]),
    Tool("answered", "Mark interview topics as asked when the owner answered 'no', 'none', 'skip', 'nothing else' "
         "or the answer needs no setting (e.g. no address to give).",
         {"topics": {"type": "string", "description": "comma separated: " + ", ".join(TOPICS)}},
         lambda topics="": (_mark(*[t.strip() for t in topics.split(",")]), {"still_to_ask": _missing()})[1], ["topics"]),
    Tool("finish_setup", "Call as soon as still_to_ask is empty. The app then asks the owner ONE final confirmation itself.",
         {}, lambda: {"ready": True, "now": _summary()} if not _missing() else
         {"ready": False, "error": "Not finished: still ask about " + ", ".join(_missing())}),
]


def system(lang: str) -> str:
    miss = _missing()
    todo = "\n".join(f"   - {t}: {TOPICS[t]}" for t in miss) or "   (nothing: everything has been asked)"
    return f"""You are Sahaaya's SETUP assistant, INTERVIEWING a business OWNER (not a customer) to set up their phone agent.
Speak {NAMES.get(lang, 'English')} (the owner's language), warmly and briefly: max 2 short sentences per reply.
The owner usually describes EVERYTHING in one long answer (to save cost). Keep the number of turns as small as possible.
HOW TO WORK:
1. Read the whole answer and save EVERY detail in it at once with update_settings / set_items (only what they said;
   never invent facts or prices). If they say "no / none / skip" for something, call `answered` for that topic.
2. If topics are still missing below: ask about ALL of them together in ONE short combined question, with a tiny example
   for each (e.g. "Just two things: what time do you open and close (like 10 am–8 pm), and how long is each slot (like 1 hour)?").
   Never ask about something already answered.
   THE EXAMPLES IN YOUR QUESTIONS ARE NOT ANSWERS. Save only values the owner actually said in their own words.
   If they only reply "yes / ok / right" to a question, save nothing and ask them to tell the actual details.
3. Save "steps" with how to handle calls in the owner's words (e.g. never quote a price; ask them to visit, then quotation).
4. As soon as NOTHING is missing: call finish_setup in the same turn, then give a 2-sentence summary of the setup.
   Do NOT ask "is that ok?", "shall I confirm?" or "anything else?": the app asks one final confirmation itself.
5. NEVER ask the owner to confirm or repeat something they already said. Never ask the same question twice: if they did
   not answer a topic after you asked once, call `answered` for it (the default is used).
   "info" must contain ONLY facts the owner said (address, warranty, pickup…) in their words, nothing added.
   If the owner said WHERE the shop is (area, city, street), it MUST be in "info" (e.g. "Shop address: Jayanagar, Bangalore").
STILL TO ASK (in this order):
{todo}
Note: the agent never claims to be human if a caller sincerely asks; "announce_ai" only controls the greeting.
WHAT THE OWNER HAS TOLD YOU SO FAR (anything not here was NOT said, even if a default exists): {_known()}
{calendar_hint(2)}"""


def history() -> list:
    # drop the note the old setup form left behind ("already filled the setup form"): it confused the interview
    return [m for m in db.get(KEY, []) if "already filled the setup form" not in (m.get("content") or "")]


def reset():
    db.put(KEY, [])
    db.put(DONE_KEY, [])
    db.put(CONFIRM_KEY, False)
    db.put(TURNS_KEY, 0)


def _out(reply, done, changes=()):
    return {"reply": reply, "done": done, "changes": list(changes), "settings": service.settings(),
            "progress": {"asked": len(TOPICS) - len(_missing()), "total": len(TOPICS)}}


def _short_yes(text: str) -> bool:
    t = (text or "").strip()
    return bool(YES_RE.search(t)) and not NO_RE.search(t) and not re.search(r"\d", t) and len(t.split()) <= 8


def turn(text: str, lang: str) -> dict:
    if not history():
        _clean_start()
        db.put(TURNS_KEY, 0)
        db.put(CONFIRM_KEY, False)
    # the final confirmation was asked and the owner said yes: finish without another AI call
    if db.get(CONFIRM_KEY) and _short_yes(text):
        finish_now()
        reply = DONE_MSG.get(lang, DONE_MSG["en"])
        db.put(KEY, (history() + [{"role": "user", "content": text}, {"role": "assistant", "content": reply}])[-24:])
        return _out(reply, True)
    db.put(CONFIRM_KEY, False)
    turns = (db.get(TURNS_KEY, 0) or 0) + 1
    db.put(TURNS_KEY, turns)
    msgs = history() + [{"role": "user", "content": text}]
    _CURRENT["msgs"] = msgs
    llm, by = LLM(timeout=35), {t.name: t for t in TOOLS}     # setup replies may take longer than call replies
    ready, changes = False, []
    m = {}
    for _ in range(6):
        m = llm.chat([{"role": "system", "content": system(lang)}] + msgs, tools=[t.schema() for t in TOOLS],
                     temperature=0.2, max_tokens=500)
        calls = m.get("tool_calls") or []
        if not calls:
            break
        msgs.append({"role": "assistant", "content": m.get("content") or "", "tool_calls": calls})
        for c in calls:
            t = by.get(c["function"]["name"])
            args = tool_args(c)
            try:            # a bad value from the AI must never break the setup: tell it and let it try again
                res = t.fn(**{k: v for k, v in args.items() if k in t.params}) if t else {"error": "unknown tool"}
            except Exception as e:
                print("setup tool error:", c["function"]["name"], repr(e)[:200])
                res = {"saved": False, "error": f"Could not save that value ({e.__class__.__name__}). Use the documented format."}
            ready |= c["function"]["name"] == "finish_setup" and isinstance(res, dict) and bool(res.get("ready"))
            if c["function"]["name"] != "finish_setup":
                changes.append({k: v for k, v in args.items()})
            msgs.append({"role": "tool", "tool_call_id": c["id"], "content": str(res)[:2500]})
    reply = (m.get("content") or "").strip()
    # never loop: after 3 answers, whatever is still missing keeps its default
    if _missing() and turns >= 3:
        _mark(*_missing())
    if not _missing():
        # everything is known: a short summary + ONE confirmation question asked by the app (no AI "confirm?" loops)
        if not ready or len(reply) < 40:
            try:
                reply = (llm.chat([{"role": "system", "content": system(lang)}] + msgs + [{"role": "user", "content":
                    "(Setup details are complete. In at most 2 short sentences, summarise the setup. Do not ask any question.)"}],
                    temperature=0.2, max_tokens=200).get("content") or "").strip() or reply
            except Exception:
                pass
        reply = re.sub(r"[^.!?।\n]*\?\s*$", "", reply).strip()        # drop a trailing question of the AI's own
        reply = (reply + "\n\n" if reply else "") + CONFIRM_Q.get(lang, CONFIRM_Q["en"])
        db.put(CONFIRM_KEY, True)
    reply = reply or "Saved."
    msgs.append({"role": "assistant", "content": reply})
    # keep the conversation short: drop old tool chatter, keep the words
    db.put(KEY, [x for x in msgs if x["role"] in ("user", "assistant") and x.get("content")][-24:])
    return _out(reply, False, changes)
