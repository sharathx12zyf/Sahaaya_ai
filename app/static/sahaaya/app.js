// Sahaaya AI app: splash -> login -> business type -> needs -> talk setup -> home (dashboard, phone, settings).
const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const api = async (path, data) => {
  const opt = { method: data ? "POST" : "GET" };
  if (data) { const f = new FormData(); for (const [k, v] of Object.entries(data)) if (v !== undefined && v !== null) (Array.isArray(v) ? v : [v]).forEach((x) => f.append(k, x)); opt.body = f; }
  try { return await (await fetch(path, opt)).json(); } catch (e) { return { error: "Can't reach the Sahaaya server." }; }
};
const DEVICE = localStorage.device || (localStorage.device = crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2));
let owner = {}, status = null, numbers = [];

function show(id) {
  $$("#app > section").forEach((s) => s.classList.add("hidden"));
  $("#" + id).classList.remove("hidden");
  localStorage.step = id;
}
$$("[data-back]").forEach((b) => b.onclick = () => show(b.dataset.back));

// ---------------- splash ----------------
"SAHAAYA".split("").forEach((c, i) => $("#word").insertAdjacentHTML("beforeend", `<span style="animation-delay:${0.35 + i * 0.08}s">${c}</span>`));
$("#word").insertAdjacentHTML("beforeend", `<span class="ai" style="animation-delay:1s">AI</span>`);

async function boot() {
  const [me, st] = await Promise.all([api("/api/auth/me?device=" + encodeURIComponent(DEVICE)), api("/api/status")]);
  status = st; owner = me.owner || {};
  keyBanner(st);
  await new Promise((r) => setTimeout(r, 2600));
  $("#splash").classList.add("out");
  if (CALLER_MODE) return openCaller();
  if (!me.logged_in) return show("s-login");
  if (!owner.setup_done) return show(owner.type ? (owner.type === "big" ? "s-company" : "s-talk") : "s-type"), resumeSetup();
  openHome();
}
// Keys missing (e.g. a fresh clone): say so clearly, everything else still opens.
function keyBanner(st) {
  const k = (st && st.keys) || {};
  let msg = "";
  if (!k.sarvam && !k.nvidia) msg = "⚠️ AI key not set. You can look around, but the agent can't think or talk yet. Add SARVAM_API_KEY (and/or NVIDIA_API_KEY) to the .env file and restart.";
  else if (!k.sarvam) msg = "ℹ️ Voice key not set (SARVAM_API_KEY): the agent uses your browser's built-in voice. Typing works fully.";
  if (!msg) return;
  const b = document.createElement("div"); b.className = "keybanner"; b.textContent = msg;
  const x = document.createElement("button"); x.textContent = "✕"; x.onclick = () => b.remove(); b.appendChild(x);
  document.body.prepend(b);
}
// Calling-only phone: no login, no setup, just the keypad.
const CALLER_MODE = location.pathname.replace(/\/$/, "") === "/call";
async function openCaller() {
  show("s-home");
  $$(".tabs, #p-dash, #p-set").forEach((e) => e.classList.add("hidden"));
  $("#p-phone").classList.remove("hidden");
  $(".top").innerHTML = '<div class="brandmini"><span class="dot"></span>Sahaaya Phone</div>';
  api("/api/numbers").then((r) => { if (Array.isArray(r)) { numbers = r; renderDial(); } });   // load early
  $("#fromwrap").classList.add("hidden"); $("#mynumwrap").classList.remove("hidden");
  $("#callerno").value = localStorage.callerno || "";
  numbers = await api("/api/numbers");
  $("#contacts").innerHTML = numbers.map((n) => `<div class="contact" data-num="${n.number}"><span><b>${esc(n.name)}</b><br><span class="muted">${n.pretty}</span></span><span>📞</span></div>`).join("");
  $$(".contact").forEach((c) => c.onclick = () => { dialed = c.dataset.num; renderDial(); });
}
// ---------- incoming call: the shop calls back when the repair is done ----------
let ringing = null, ringTimer = null;
setInterval(async () => {
  if (!CALLER_MODE || call.session || ringing) return;
  const me = (localStorage.callerno || $("#callerno").value || "").replace(/\D/g, "").slice(-10);
  if (me.length !== 10) return;
  const r = await api("/api/callbacks?phone=" + me);
  if (r.call && !call.session && !ringing) showIncoming(r.call);
}, 3000);
function showIncoming(c) {
  ringing = c;
  $("#incall").classList.remove("hidden"); $("#captions").innerHTML = "";
  $("#cname").textContent = c.from; $("#cnum").textContent = c.number; $("#cstate").textContent = "Incoming call…";
  $("#ringctl").classList.remove("hidden"); $("#callctl").classList.add("hidden"); $(".typeline").classList.add("hidden");
  $("#avatar").classList.add("talk");
  const beep = () => { try { const x = new AudioContext(); [0, 0.35].forEach((d) => { const o = x.createOscillator(), g = x.createGain(); o.frequency.value = 880; g.gain.value = 0.08; o.connect(g); g.connect(x.destination); o.start(x.currentTime + d); o.stop(x.currentTime + d + 0.25); }); setTimeout(() => x.close(), 1200); } catch (_) {} };
  beep(); ringTimer = setInterval(beep, 2000);
  if (navigator.vibrate) navigator.vibrate([400, 200, 400]);
}
function stopRinging() { clearInterval(ringTimer); $("#ringctl").classList.add("hidden"); $("#callctl").classList.remove("hidden"); $(".typeline").classList.remove("hidden"); $("#avatar").classList.remove("talk"); }
$("#declinebtn").onclick = async () => { const c = ringing; stopRinging(); ringing = null; endUi(); if (c) await api(`/api/callbacks/${c.id}/decline`, {}); };
$("#answerbtn").onclick = async () => {
  const c = ringing; stopRinging();
  if (window.speechSynthesis) { const u = new SpeechSynthesisUtterance(" "); u.volume = 0; speechSynthesis.speak(u); }
  $("#cstate").textContent = "Connecting…";
  const r = await api(`/api/callbacks/${c.id}/answer`, {});
  ringing = null;
  if (r.error) { $("#cstate").textContent = "⚠️ " + r.error; setTimeout(endUi, 3000); return; }
  await joinCall(r, "service");
};
function resumeSetup() { if (!$("#s-talk").classList.contains("hidden")) startTalk(false); if (!$("#s-company").classList.contains("hidden")) startCompany(); }

// ---------------- login ----------------
let otpSent = false;
$("#loginbtn").onclick = async () => {
  $("#loginerr").textContent = "";
  if (!otpSent) {
    const r = await api("/api/auth/otp", { mobile: $("#mobile").value });
    if (r.error) return $("#loginerr").textContent = r.error;
    $("#sentto").textContent = r.sent_to; $("#demootp").textContent = r.demo_otp;
    $("#otpbox").classList.remove("hidden"); $("#loginbtn").textContent = "Verify & continue"; otpSent = true;
    $("#mobile").readOnly = true; $("#changenum").classList.remove("hidden");
    $("#otp").value = ""; $("#otp").focus(); $("#loginbtn").scrollIntoView({ block: "nearest", behavior: "smooth" });
    return;
  }
  if ($("#otp").value.replace(/\D/g, "").length !== 6) { $("#loginerr").textContent = "Enter the 6-digit OTP."; return $("#otp").focus(); }
  $("#loginbtn").disabled = true;
  const r = await api("/api/auth/login", { mobile: $("#mobile").value, otp: $("#otp").value.replace(/\D/g, ""), device: DEVICE });
  $("#loginbtn").disabled = false;
  if (r.error) return $("#loginerr").textContent = r.error;
  owner = r.owner;
  if (owner.setup_done) openHome(); else show("s-type");
};
$("#changenum").onclick = () => {
  otpSent = false; $("#mobile").readOnly = false; $("#otpbox").classList.add("hidden"); $("#changenum").classList.add("hidden");
  $("#loginbtn").textContent = "Send OTP"; $("#loginerr").textContent = ""; $("#mobile").focus();
};
$("#mobile").oninput = () => { $("#mobile").value = $("#mobile").value.replace(/[^\d+ ]/g, ""); $("#loginerr").textContent = ""; };
$("#otp").oninput = () => {
  $("#otp").value = $("#otp").value.replace(/\D/g, "").slice(0, 6); $("#loginerr").textContent = "";
  if ($("#otp").value.length === 6) $("#loginbtn").click();           // verify as soon as 6 digits are typed
};
$("#otp").onkeydown = $("#mobile").onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); $("#loginbtn").click(); } };

// ---------------- business type & needs ----------------
const NEEDS = {
  small: [["calls", "📞", "Answer all customer calls", "Talk to customers in their language, any time."],
          ["bookings", "🗓️", "Book slots / appointments", "Give customers a time slot and note their name, mobile and problem."],
          ["orders", "🛒", "Take orders & tell prices", "Answer prices from your list and take orders."]],
  big: [["calls", "📞", "Customer support calls", "Answer customers' calls about their account, orders and problems."],
        ["dashboard", "🔐", "Work inside my admin dashboard", "Give admin access so the agent checks KYC, orders and accounts and fixes issues."]],
};
$$("[data-type]").forEach((b) => b.onclick = () => {
  owner.type = b.dataset.type;
  $("#needlist").innerHTML = NEEDS[owner.type].map(([k, ic, t, d]) =>
    `<button class="card ${k === "calls" ? "on" : ""}" data-need="${k}"><span class="ic">${ic}</span><span><b>${t}</b><small>${d}</small></span></button>`).join("");
  $$("[data-need]").forEach((c) => c.onclick = () => { c.classList.toggle("on"); needsOk(); });
  $("#dashq").classList.toggle("hidden", owner.type !== "small");
  needsOk(); show("s-needs");
});
$$("[data-dash]").forEach((c) => c.onclick = () => { $$("[data-dash]").forEach((x) => x.classList.toggle("on", x === c)); });
function needsOk() { $("#needsnext").disabled = !$$("[data-need].on").length; }
$("#needsnext").onclick = async () => {
  owner.needs = $$("[data-need].on").map((c) => c.dataset.need);
  owner.setup_done = false;
  owner.dash = owner.type === "small" ? ($("[data-dash].on")?.dataset.dash || "app") : "admin";
  await api("/api/onboarding", { data: JSON.stringify({ type: owner.type, needs: owner.needs, dash: owner.dash, setup_done: false }) });
  if (owner.type === "big") { show("s-company"); startCompany(); } else { show("s-talk"); startTalk(true); }
};


// ---------------- audio helpers ----------------
const player = { queue: [], el: null, playing: false, gen: 0, onIdle: null };
function playClips(clips, rest, lang, text) {
  if ((!clips || !clips.length) && text) return browserSpeak(text, lang);
  const gen = player.gen;
  player.queue.push(...(clips || []).map((c) => Promise.resolve(c)));
  for (const t of rest || []) player.queue.push(api("/api/tts", { text: t, lang }).then((r) => r.audio).catch(() => null));
  if (!player.playing) nextClip(gen);
}
async function nextClip(gen) {
  if (gen !== player.gen) return;
  const p = player.queue.shift();
  if (!p) { player.playing = false; player.onIdle && player.onIdle(); return; }
  player.playing = true; callUi("speaking");
  const c = await p;
  if (gen !== player.gen) return;
  if (!c) return nextClip(gen);
  player.el = new Audio("data:audio/wav;base64," + c);
  player.el.muted = !speaker;
  const go = () => nextClip(gen);
  player.el.onended = go; player.el.onerror = go; player.el.play().catch(go);
}
function stopPlayback() { player.gen++; player.queue = []; if (player.el) { player.el.pause(); player.el = null; } player.playing = false; if (window.speechSynthesis) speechSynthesis.cancel(); }
const BCP = { kn: "kn-IN", hi: "hi-IN", te: "te-IN", en: "en-IN" };
function browserSpeak(text, lang) {
  if (!window.speechSynthesis) return;
  const u = new SpeechSynthesisUtterance(text); u.lang = BCP[lang] || "en-IN";
  const vs = speechSynthesis.getVoices();
  const v = vs.find((x) => x.lang === u.lang) || vs.find((x) => x.lang.startsWith(lang)) || (lang === "en" && vs.find((x) => /^en/.test(x.lang)));
  if (v) u.voice = v;
  player.playing = true; callUi("speaking");
  u.onend = u.onerror = () => { player.playing = false; player.onIdle && player.onIdle(); };
  speechSynthesis.speak(u);
}
// Chrome's own speech recognition: used when the Sarvam voice service is unavailable (e.g. no credits)
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const useBrowserEars = () => status && !status.voice_service && !!SR;
const brec = { r: null, on: false };
function browserListen(lang, onText, once) {
  browserStopListen();
  const r = new SR(); r.lang = BCP[lang] || "en-IN"; r.interimResults = false; r.continuous = !once;
  r.onresult = (e) => { const t = [...e.results].slice(e.resultIndex).filter((x) => x.isFinal).map((x) => x[0].transcript).join(" ").trim(); if (t) onText(t); };
  r.onend = () => { if (brec.on && !once && brec.r === r) try { r.start(); } catch (_) {} };
  brec.r = r; brec.on = true; try { r.start(); } catch (_) {}
}
function browserStopListen() { brec.on = false; try { brec.r && brec.r.stop(); } catch (_) {} brec.r = null; }
const playWhenDone =() => new Promise((ok) => { if (!player.playing) return ok(); const prev = player.onIdle; player.onIdle = () => { player.onIdle = prev; prev && prev(); ok(); }; });

// ---------------- microphone choice ----------------
// Windows often lists "Stereo Mix" (it records the speakers, so it hears silence while you talk). Never use it:
// use the mic the owner picked, else the first real microphone.
const NOT_A_MIC = /stereo mix|what u hear|wave out|loopback|virtual|cable output/i;
async function getMic() {
  const base = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
  let s = await navigator.mediaDevices.getUserMedia({ audio: localStorage.micId ? { ...base, deviceId: { exact: localStorage.micId } } : base })
    .catch(() => navigator.mediaDevices.getUserMedia({ audio: base }));
  const label = s.getAudioTracks()[0]?.label || "";
  if (!localStorage.micId && NOT_A_MIC.test(label)) {          // the browser picked a fake input: switch to a real mic
    const real = (await navigator.mediaDevices.enumerateDevices()).find((d) => d.kind === "audioinput" && d.deviceId !== "default" &&
      d.deviceId !== "communications" && !NOT_A_MIC.test(d.label));
    if (real) { s.getTracks().forEach((x) => x.stop()); s = await navigator.mediaDevices.getUserMedia({ audio: { ...base, deviceId: { exact: real.deviceId } } }); }
  }
  return boostMic(s);
}
// Quiet laptop mics (common on Windows) are boosted 4x with a limiter, so speech is clearly heard and never distorts.
function boostMic(raw) {
  try {
    const ac = new AudioContext(), src = ac.createMediaStreamSource(raw), g = ac.createGain(), lim = ac.createDynamicsCompressor();
    g.gain.value = 4; lim.threshold.value = -6; lim.knee.value = 4; lim.ratio.value = 20; lim.attack.value = 0.003; lim.release.value = 0.15;
    const dst = ac.createMediaStreamDestination(); src.connect(g); g.connect(lim); lim.connect(dst); ac.resume().catch(() => {});
    const out = dst.stream;
    const stopAll = () => { raw.getTracks().forEach((x) => x.stop()); ac.close().catch(() => {}); };
    out.getTracks().forEach((tr) => { const st = tr.stop.bind(tr); tr.stop = () => { st(); stopAll(); }; });
    return out;
  } catch (_) { return raw; }
}
async function fillMicList(sel) {
  try { const t = await getMic(); t.getTracks().forEach((x) => x.stop()); } catch (_) { sel.innerHTML = "<option>Microphone blocked: allow it in the browser</option>"; return; }
  const ins = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "audioinput" && d.deviceId !== "default" && d.deviceId !== "communications");
  sel.innerHTML = ins.map((d) => `<option value="${d.deviceId}">${esc(d.label || "Microphone")}${NOT_A_MIC.test(d.label) ? " (not a microphone)" : ""}</option>`).join("");
  const pick = ins.find((d) => d.deviceId === localStorage.micId) || ins.find((d) => !NOT_A_MIC.test(d.label));
  if (pick) sel.value = pick.deviceId;
}
let micTest = null;
async function testMic(meter) {
  if (micTest) { micTest.stop(); micTest = null; meter.style.width = "0"; return false; }
  const s = await getMic(), ctx = new AudioContext(), an = ctx.createAnalyser(); an.fftSize = 1024;
  ctx.createMediaStreamSource(s).connect(an); const buf = new Float32Array(an.fftSize); let raf = 0;
  const tick = () => { an.getFloatTimeDomainData(buf); let x = 0; for (const v of buf) x += v * v; meter.style.width = Math.min(100, Math.sqrt(x / buf.length) * 700) + "%"; raf = requestAnimationFrame(tick); };
  tick(); micTest = { stop: () => { cancelAnimationFrame(raf); s.getTracks().forEach((x) => x.stop()); ctx.close(); } };
  return true;
}
function wireMicPicker(sel, btn, meter) {
  sel.onchange = () => { localStorage.micId = sel.value; if (micTest) { micTest.stop(); micTest = null; testMic(meter); } };
  btn.onclick = async () => { localStorage.micId = sel.value || ""; btn.textContent = (await testMic(meter)) ? "Stop test" : "🎙️ Test mic"; };
}

// tap-to-talk recorder (setup screens): tap 🎤 to start, tap again to stop and send.
// (Press-and-hold lost the words when the button was released before the microphone had started.)
function holdToTalk(btn, onBlob) {
  let rec = null, chunks = [], stream = null, t0 = 0, said = "", mode = null;
  const input = btn.parentElement.querySelector("input");
  const hint = input ? input.placeholder : "";
  const setRec = (on) => { btn.classList.toggle("rec", on); btn.textContent = on ? "⏹" : "🎤"; if (input) input.placeholder = on ? "Listening… tap ⏹ when you finish" : hint; };
  btn.onclick = async (e) => {
    e.preventDefault();
    if (mode) {                                              // second tap: stop
      const m = mode; mode = null; setRec(false);
      if (m === "browser") { setTimeout(() => { browserStopListen(); if (said.trim()) onBlob(null, said.trim()); else bubbleNear(btn, "Didn't catch that. Tap 🎤 and speak a little louder, or type."); }, 600); }
      else if (rec && rec.state === "recording") rec.stop();
      return;
    }
    stopPlayback();
    if (useBrowserEars()) {                                  // no Sarvam voice: the browser listens
      said = ""; mode = "browser"; setRec(true);
      browserListen("en", (t) => { said += " " + t; });
      return;
    }
    try { stream = stream && stream.active ? stream : await getMic(); }
    catch (err) { alert("Microphone not available. Allow the microphone in the browser, or type instead."); return; }
    chunks = []; t0 = performance.now(); rec = new MediaRecorder(stream); mode = "rec";
    // live sound meter: shows the mic is hearing you, and catches a silent / wrong microphone
    let peak = 0, raf = 0, actx = null;
    try {
      actx = new AudioContext(); const an = actx.createAnalyser(); an.fftSize = 1024;
      actx.createMediaStreamSource(stream).connect(an);
      const buf = new Float32Array(an.fftSize);
      const tick = () => { an.getFloatTimeDomainData(buf); let s = 0; for (const v of buf) s += v * v; const lv = Math.sqrt(s / buf.length);
        peak = Math.max(peak, lv); btn.style.boxShadow = `0 0 0 ${Math.min(18, lv * 300)}px #f8717155`; raf = requestAnimationFrame(tick); };
      tick();
    } catch (_) { peak = 1; }
    rec.ondataavailable = (ev) => ev.data.size && chunks.push(ev.data);
    rec.onstop = () => {
      cancelAnimationFrame(raf); btn.style.boxShadow = ""; actx && actx.close();
      const ms = performance.now() - t0;
      if (ms < 800) return bubbleNear(btn, "That was too short. Tap 🎤, speak, then tap ⏹.");
      if (peak < 0.0015) return bubbleNear(btn, "🎙️ Your microphone isn't picking up any sound. Check that the right microphone is selected " +
        "(Windows Settings → System → Sound → Input) and not muted, and that this site is allowed to use it (🔒 icon in the address bar). Or type instead.");
      onBlob(new Blob(chunks, { type: rec.mimeType || "audio/webm" }));
    };
    rec.start(); setRec(true);
    setTimeout(() => { if (mode === "rec" && performance.now() - t0 > 27500) btn.click(); }, 28000);   // Sarvam hears up to ~30 s at once
  };
}
function bubbleNear(btn, text) { const chat = btn.closest("section").querySelector(".chat"); if (chat) bubble("#" + chat.id, "sys", text); }
function bubble(box, who, text) {
  const d = document.createElement("div"); d.className = "msg " + who; d.textContent = text;
  $(box).appendChild(d); d.scrollIntoView({ block: "nearest" }); return d;
}

// ---------------- small business: talk-to-setup ----------------
async function startTalk(fresh, afterForm) {
  if (fresh) await api("/api/setup/reset", {});
  $("#setupchat").innerHTML = "";
  const h = (fresh ? [] : await api("/api/setup/history")).filter((m) => !/already filled the setup form/.test(m.content));
  for (const m of h || []) bubble("#setupchat", m.role === "user" ? "you" : "agent", m.content);
  // a new interview starts with the language choice; a resumed one continues in the language it was using
  $("#setupstart").classList.toggle("hidden", !!h.length);
  if (!h.length) fillMicList($("#micsel1"));
  $("#s-talk .composer").classList.toggle("hidden", !h.length);
  voiceOff();
  $("#talkdone").classList.toggle("hidden", !h.length);   // shown once the owner has answered: "Finish & open dashboard"
  $("#setupprog").textContent = "";
}

// ---------------- setup by voice: choose a language, the agent speaks each question and listens ----------------
// One-go setup: the owner tells everything in ONE answer (fewer turns = fewer Sarvam credits).
// FIRST_Q is spoken (kept short); CHECKLIST is only shown on screen.
const FIRST_Q = {
  en: "Namaste! Tell me about your business and all your requirements in one go.",
  kn: "ನಮಸ್ಕಾರ! ನಿಮ್ಮ business ಮತ್ತು ನಿಮ್ಮ ಎಲ್ಲಾ requirements ಒಂದೇ ಸಲ ಹೇಳಿ.",
  hi: "नमस्ते! अपने business और अपनी सारी requirements एक ही बार में बताइए।",
  te: "నమస్కారం! మీ business మరియు మీ అన్ని requirements ఒకేసారి చెప్పండి.",
};
const CHECKLIST = "Say it all in one go, for example:\n" +
  "“I'm Sharath. My shop is Sharath Electronics, a mobile and laptop repair shop in Jayanagar, Bangalore. Book repair appointments " +
  "and tell customers their repair status. Open Monday to Saturday, 10 am to 8 pm, lunch break 1:30 to 2:30, Sunday closed. " +
  "1-hour slots. Note the customer's name, device model and problem. Never tell a price: ask them to visit, we check and give a " +
  "quotation. 3 months warranty on screens. Agent name Arjun, male voice.”\n\n" +
  "Include: shop name & type · what to do on calls · open days & hours · lunch break · slot length · what to note · " +
  "what to say about prices · address & other info · agent name & voice. Anything you miss, I'll ask once.";
let setupLang = localStorage.setupLang || "en";
const voice = { on: false, stream: null, ctx: null, rec: null, raf: 0, timer: null };
function voiceState(t, live) { $("#voicestate").textContent = t; $("#voicestate").classList.toggle("live", !!live); }
function voiceOff() {
  voice.on = false; cancelAnimationFrame(voice.raf); clearTimeout(voice.timer); browserStopListen();
  if (voice.rec && voice.rec.state === "recording") { voice.rec.onstop = null; voice.rec.stop(); }
  voice.stream?.getTracks().forEach((t) => t.stop()); voice.ctx?.close();
  Object.assign(voice, { stream: null, ctx: null, rec: null });
  $("#voicebar").classList.add("hidden");
}
function beginInterview(withVoice) {
  setupLang = localStorage.setupLang = chipsSingle($("#setuplangs")) || "en";
  $("#setupstart").classList.add("hidden"); $("#s-talk .composer").classList.remove("hidden");
  const q = FIRST_Q[setupLang];
  bubble("#setupchat", "agent", q);
  voice.longAnswer = true;                       // the first answer is long: listen up to 3 minutes, allow longer pauses
  if (withVoice) {
    voice.on = true; $("#voicebar").classList.remove("hidden"); voiceState("🔊 Agent is speaking…");
    // unlock audio now, during the tap
    if (window.speechSynthesis) { const u = new SpeechSynthesisUtterance(" "); u.volume = 0; speechSynthesis.speak(u); }
    api("/api/tts", { text: q, lang: setupLang }).then(async (t) => {
      playClips(t.audio ? [t.audio] : [], [], setupLang, q);
      await playWhenDone(); listenForAnswer();
    });
  } else $("#setuptext").focus();
}
function chipsSingle(el) { return el.querySelector("button.on")?.dataset.v ?? ""; }
$$("#setuplangs button").forEach((b) => b.onclick = () => $$("#setuplangs button").forEach((x) => x.classList.toggle("on", x === b)));
wireMicPicker($("#micsel1"), $("#mictest1"), $("#miclvl1"));
wireMicPicker($("#micsel2"), $("#mictest2"), $("#miclvl2"));
$("#voicestart").onclick = () => { if (micTest) { micTest.stop(); micTest = null; $("#mictest1").textContent = "🎙️ Test mic"; } beginInterview(true); };
$("#typestart").onclick = () => beginInterview(false);
$("#voicestop").onclick = () => voiceOff();

// listen for one answer: starts recording, stops by itself after ~1.5 s of quiet once you have spoken
async function listenForAnswer() {
  if (!voice.on) return;
  if (useBrowserEars()) {                        // no Sarvam voice: the browser listens in the chosen language
    voiceState("🎤 Listening… speak your answer", true);
    browserListen(setupLang, (t) => { browserStopListen(); setupSend({ text: t }); }, true);
    return;
  }
  try { voice.stream = voice.stream && voice.stream.active ? voice.stream : await getMic(); }
  catch (e) { voiceState("Microphone not available: type your answer below."); return; }
  if (!voice.on) return;
  voice.ctx = voice.ctx && voice.ctx.state !== "closed" ? voice.ctx : new AudioContext();
  const an = voice.ctx.createAnalyser(); an.fftSize = 1024; voice.ctx.createMediaStreamSource(voice.stream).connect(an);
  const buf = new Float32Array(an.fftSize), pieces = [];
  // a long answer is recorded in pieces of 25 s (Sarvam hears up to ~30 s per request); the server joins them
  let spoke = 0, quiet = 0, peak = 0, floor = 0, finishing = false, segStart = 0; const t0 = performance.now();
  const finish = () => {
    cancelAnimationFrame(voice.raf);
    if (!voice.on) return;
    if (spoke < 15) {                            // nothing said
      voiceState(peak < 0.0015 ? "🎙️ Microphone is silent: check the input device in Windows Sound settings, or type." : "Didn't hear an answer. Tap here to try again.");
      $("#voicestate").onclick = () => { $("#voicestate").onclick = null; listenForAnswer(); };
      return;
    }
    voiceState("⏳ Thinking…"); voice.longAnswer = false;
    setupSend({ audio: pieces });
  };
  const startPiece = () => {
    const chunks = [], rec = voice.rec = new MediaRecorder(voice.stream);
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    rec.onstop = () => { pieces.push(new Blob(chunks, { type: rec.mimeType || "audio/webm" })); if (finishing) finish(); else if (voice.on) startPiece(); };
    rec.start(); segStart = performance.now();
  };
  startPiece(); voiceState("🎤 Listening… speak your answer", true);
  const tick = () => {
    an.getFloatTimeDomainData(buf); let s = 0; for (const v of buf) s += v * v; const lv = Math.sqrt(s / buf.length);
    peak = Math.max(peak, lv);
    const el = performance.now() - t0, long = voice.longAnswer;
    if (el < 500) { floor = Math.max(floor, lv); voice.raf = requestAnimationFrame(tick); return; }   // listen to the room first
    const thr = Math.max(0.006, floor * 2.5);
    if (lv > thr) { spoke++; quiet = 0; } else quiet++;
    if (long && spoke >= 15) voiceState(`🎤 Listening… ${Math.round(el / 1000)} s (pause for 3 s when you finish)`, true);
    // the answer ends after a pause: ~3 s for the long first answer (thinking pauses), ~1.5 s after that
    if ((spoke >= 15 && quiet > (long ? 180 : 90)) || el > (long ? 180000 : 60000) || (spoke < 15 && el > 15000)) {
      finishing = true; if (voice.rec.state === "recording") voice.rec.stop(); return;
    }
    const segAge = performance.now() - segStart;
    if (voice.rec.state === "recording" && (segAge > 28000 || (segAge > 25000 && quiet > 8))) voice.rec.stop();   // next piece, cut at a small pause
    voice.raf = requestAnimationFrame(tick);
  };
  tick();
}
async function setupSend(data) {
  if (data.text) bubble("#setupchat", "you", data.text);
  const wait = bubble("#setupchat", "sys", "thinking…");
  const r = await api("/api/setup/turn", { lang: setupLang, lock_lang: 1, ...data });
  wait.remove();
  if (r.error) { bubble("#setupchat", "sys", "⚠️ " + r.error); if (voice.on) listenForAnswer(); return; }
  if (data.audio) bubble("#setupchat", "you", r.heard);
  bubble("#setupchat", "agent", r.reply);
  $("#talkdone").classList.remove("hidden");     // after the first answer the owner can always open the dashboard
  if (r.progress) $("#setupprog").textContent = `(${r.progress.asked}/${r.progress.total} answered)`;
  playClips(r.audio, r.rest, r.lang, r.reply);
  if (voice.on && !r.done) { voiceState("🔊 Agent is speaking…"); playWhenDone().then(() => listenForAnswer()); }
  if (r.done) {
    bubble("#setupchat", "sys", "✅ Setup complete. Opening your dashboard…");
    const go = () => { voiceOff(); finishSetup(); };
    if (voice.on) { voiceState("✅ Setup complete"); playWhenDone().then(() => setTimeout(go, 800)); } else setTimeout(go, 4000);
  }
}
holdToTalk($("#setupmic"), (blob, text) => setupSend(text ? { text } : { audio: blob }));
$("#setupsend").onclick = () => { const t = $("#setuptext").value.trim(); if (t) { $("#setuptext").value = ""; setupSend({ text: t }); } };
$("#setuptext").onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); $("#setupsend").click(); } };
$("#talkdone").onclick = async () => { voiceOff(); await api("/api/setup/finish", {}); finishSetup(); };
$("#talkback").onclick = () => { stopPlayback(); show("s-type"); };
$("#talkrestart").onclick = () => { if (confirm("Start the setup questions again from the beginning?")) { stopPlayback(); startTalk(true); } };
$("#talklogout").onclick = async () => { stopPlayback(); await api("/api/auth/logout", {}); localStorage.removeItem("step"); location.reload(); };

// ---------------- big business: describe + admin dashboard ----------------
function startCompany() {
  $("#compchat").innerHTML = "";
  bubble("#compchat", "agent", "Hello! Tell me about your company and how I should help your customers. You can speak in any language.");
  $("#dashurl").value = status?.demo_dashboard_api || "http://127.0.0.1:9000";
  $("#dashkey").value = "demo-key-123";
  $("#adminbox").classList.toggle("hidden", !(owner.needs || []).includes("dashboard"));
  $("#compdone").classList.toggle("hidden", (owner.needs || []).includes("dashboard"));
}
async function compSend(data) {
  if (data.text) bubble("#compchat", "you", data.text);
  const wait = bubble("#compchat", "sys", "thinking…");
  const r = await api("/api/connect/describe", { lang: "en", ...data });
  wait.remove();
  if (r.error) return bubble("#compchat", "sys", "⚠️ " + r.error);
  if (data.audio) bubble("#compchat", "you", r.heard);
  if (!r.ok) return bubble("#compchat", "agent", r.error || "Please describe it again.");
  bubble("#compchat", "agent", r.readback + ((r.rules || []).length ? "\n\nRules I'll follow:\n• " + r.rules.map((x) => x.rule).join("\n• ") : ""));
  for (const x of r.rules || []) api("/api/rules/" + x.id, { action: "approve" });
  playClips(r.audio, r.rest, r.lang, r.readback);
}
holdToTalk($("#compmic"), (blob, text) => compSend(text ? { text } : { audio: blob }));
$("#compsend").onclick = () => { const t = $("#comptext").value.trim(); if (t) { $("#comptext").value = ""; compSend({ text: t }); } };
$("#comptext").onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); $("#compsend").click(); } };
$("#compdone").onclick = () => finishSetup();
$("#connbtn").onclick = async () => {
  $("#connerr").textContent = ""; $("#connbtn").disabled = true; $("#connbtn").textContent = "Connecting…";
  const r = await api("/api/connect", { base_url: $("#dashurl").value.trim(), api_key: $("#dashkey").value });
  $("#connbtn").disabled = false; $("#connbtn").textContent = "Connect & finish";
  if (r.error || r.ok === false) return $("#connerr").textContent = r.error || "Could not connect to that dashboard.";
  finishSetup();
};

async function finishSetup() {
  stopPlayback();
  owner.setup_done = true;
  await api("/api/onboarding", { data: JSON.stringify({ setup_done: true }) });
  openHome();
}

// ---------------- home ----------------
$$(".tabs button").forEach((b) => b.onclick = () => tabTo(b.dataset.pane));
function tabTo(p) {
  if (p === "p-set") fillMicList($("#micsel2"));
  $$(".tabs button").forEach((x) => x.classList.toggle("on", x.dataset.pane === p));
  ["p-dash", "p-phone", "p-set"].forEach((x) => $("#" + x).classList.toggle("hidden", x !== p));
}
async function openHome() {
  show("s-home"); tabTo("p-dash");
  numbers = await api("/api/numbers");
  const big = owner.type === "big";
  const mine = numbers.find((n) => n.section === (big ? "connect" : "service"));
  $("#mynum").textContent = mine.pretty; $("#numname").textContent = mine.name;
  $("#ownerline").textContent = "+91 " + (owner.mobile || "").replace(/(\d{5})(\d{5})/, "$1 $2");
  $("#dash-small").classList.toggle("hidden", big); $("#dash-big").classList.toggle("hidden", !big);
  $("#admlink").href = status?.demo_dashboard_url || "http://localhost:9000";
  $("#xlsbtn").classList.toggle("hidden", owner.dash !== "excel");
  $("#dashlang").value = owner.dash_lang || "en";
  api("/api/lan").then((l) => $("#callurl").textContent = l.call_url);
  $("#acct").innerHTML = `Mobile: <b>+91 ${esc(owner.mobile)}</b><br>Business: <b>${big ? "Big business / company" : "Small business"}</b><br>Needs: ${esc((owner.needs || []).join(", "))}<br>This device is linked to this number.`;
  $("#contacts").innerHTML = numbers.map((n) => `<div class="contact" data-num="${n.number}"><span><b>${esc(n.name)}</b><br><span class="muted">${n.pretty}</span></span><span>📞</span></div>`).join("");
  $$(".contact").forEach((c) => c.onclick = () => { dialed = c.dataset.num; renderDial(); });
  fillFrom(); refresh();
}
$("#gocall").onclick = () => { tabTo("p-phone"); dialed = numbers.find((n) => n.section === (owner.type === "big" ? "connect" : "service")).number; renderDial(); };
$("#redo").onclick = () => { owner.setup_done = false; show("s-type"); };
$("#logout").onclick = async () => { await api("/api/auth/logout", {}); location.reload(); };
$("#freshstart").onclick = async () => {
  if (!confirm("Start fresh as a new user?\n\nThis clears the login, the shop setup, all bookings, calls and updates. " +
               "The app then opens with the intro, login and setup, like a brand-new user.")) return;
  await api("/api/demo/reset", {});
  ["step", "setupLang", "callLang"].forEach((k) => localStorage.removeItem(k));
  location.reload();
};

// Everything callers said is shown in the owner's dashboard language (English by default).
const trCache = {};
async function tr(list) {
  const lang = owner.dash_lang || "en";
  const need = list.filter((t) => t && !(lang === "en" && /^[\x00-\x7F₹]*$/.test(t)) && trCache[lang + "|" + t] === undefined);
  if (need.length) {
    const r = await api("/api/translate", { texts: JSON.stringify([...new Set(need)]), lang });
    [...new Set(need)].forEach((t, i) => { trCache[lang + "|" + t] = (r.texts || [])[i] ?? t; });
  }
  return list.map((t) => trCache[lang + "|" + t] ?? t);
}
$("#dashlang").onchange = async () => {
  owner.dash_lang = $("#dashlang").value;
  await api("/api/onboarding", { data: JSON.stringify({ dash_lang: owner.dash_lang }) });
  seenBookings = null; refresh();
};
let seenBookings = null;
async function refresh() {
  if (CALLER_MODE || $("#s-home").classList.contains("hidden")) return;
  const big = owner.type === "big";
  const section = big ? "connect" : "service";
  const LN = { en: "English", kn: "Kannada", hi: "Hindi", te: "Telugu" };
  const calls = (await api("/api/calls?section=" + section) || []).slice(0, 6);
  const lasts = await tr(calls.map((c) => ((c.transcript || []).filter((t) => t.who === "caller").pop()?.text || "").slice(0, 120)));
  $("#recent").innerHTML = calls.map((c, i) =>
    `<div class="contact"><span><b>${esc(c.caller)}</b> <span class="badge">spoke ${esc(LN[c.lang] || c.lang)}</span><br><span class="muted">${esc(lasts[i])}</span></span><span class="muted">${esc(fmtWhen((c.created || "").replace(" ", "T") + "Z"))}</span></div>`
  ).join("") || '<p class="muted">No calls yet. Open the Phone tab and call your agent.</p>';
  if (!big) {
    const rows = (await api("/api/service/jobs")) || [];
    const ids = new Set(rows.map((b) => b.id));
    const probs = await tr(rows.map((b) => b.purpose || ""));
    const CB = { ringing: "📞 Calling customer…", answered: "📞 On call", completed: "✅ Customer told to collect", missed: "⚠️ Missed call: call them" };
    $("#bookings").innerHTML = rows.length ? `<table><tr><th>When</th><th>Name</th><th>Mobile</th><th>Problem</th><th>Status</th></tr>${rows.map((b, i) =>
      `<tr class="${seenBookings && !seenBookings.has(b.id) ? "new" : ""}"><td>${esc(fmtWhen(b.start))}</td><td>${esc(b.name)}</td><td>${esc(b.phone)}</td><td>${esc(probs[i])}</td>
       <td>${b.status === "done" ? `<span class="badge">${esc(CB[b.callback] || "✅ Repair done")}</span>${b.callback === "missed" ? ` <button class="btn ghost" style="padding:6px 10px;font-size:12px" data-done="${b.id}">Call again</button>` : ""}`
         : `<button class="btn primary" style="padding:8px 12px;font-size:13px" data-done="${b.id}">✓ Repair done</button>`}</td></tr>`).join("")}</table>`
      : '<p class="muted">No bookings yet. Try it: open the 📞 Phone tab, dial your agent&#39;s number and book a slot as a customer.</p>';
    $$("[data-done]").forEach((btn) => btn.onclick = async () => { btn.disabled = true; btn.textContent = "Calling…"; await api("/api/service/done", { booking_id: btn.dataset.done }); refresh(); });
    seenBookings = ids;
    const n = ((await api("/api/notifications?section=service")) || []).slice(0, 8);
    const nt = await tr(n.map((x) => x.text));
    $("#snotes").innerHTML = nt.map((t) => `<li>${esc(t)}</li>`).join("") || '<li class="muted">Nothing yet.</li>';
  } else {
    const n = ((await api("/api/notifications?section=connect")) || []).slice(0, 10);
    const nt = await tr(n.map((x) => x.text));
    $("#cnotes").innerHTML = nt.map((t) => `<li>${esc(t)}</li>`).join("") || '<li class="muted">Nothing yet.</li>';
    const c = await api("/api/connect");
    const tk = (c.tickets || []).slice(0, 6);
    const tt = await tr(tk.flatMap((t) => [t.issue || "", t.details || ""]));
    $("#ctickets").innerHTML = tk.map((t, i) => `<div class="contact"><span><b>${esc(tt[2 * i])}</b><br><span class="muted">${esc(tt[2 * i + 1])}</span></span><span class="badge">${esc(t.status)}</span></div>`).join("") || '<p class="muted">No tickets.</p>';
  }
}
function fmtWhen(s) { const d = new Date(String(s).replace(" ", "T")); return isNaN(d) ? s : d.toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }); }
setInterval(refresh, 4000);

// ---------------- phone keypad ----------------
let dialed = "";
const KEYS = [["1", ""], ["2", "ABC"], ["3", "DEF"], ["4", "GHI"], ["5", "JKL"], ["6", "MNO"], ["7", "PQRS"], ["8", "TUV"], ["9", "WXYZ"], ["*", ""], ["0", "+"], ["#", ""]];
$("#pad").innerHTML = KEYS.map(([k, l]) => `<button class="key" data-k="${k}">${k}<small>${l || "&nbsp;"}</small></button>`).join("");
$$(".key").forEach((b) => b.onclick = () => { if (dialed.length < 15) dialed += b.dataset.k; tone(b.dataset.k); $("#display").blur(); renderDial(); });
$("#delbtn").onclick = () => { dialed = dialed.slice(0, -1); $("#display").blur(); renderDial(); };
function renderDial() {
  const n = numbers.find((x) => x.number === dialed.replace(/\D/g, ""));
  if (document.activeElement !== $("#display")) $("#display").value = n ? n.pretty : dialed;
  $("#dispname").textContent = n ? n.name : "";
}
// typing or pasting a number with the keyboard works too
$("#display").oninput = () => { dialed = $("#display").value.replace(/[^\d*#+]/g, "").slice(0, 15); renderDial(); };
$("#display").onblur = () => renderDial();
// typing always continues at the end of the number (like a phone dialer)
const caretEnd = () => setTimeout(() => { const d = $("#display"); d.value = dialed; d.setSelectionRange(d.value.length, d.value.length); }, 0);
$("#display").onfocus = caretEnd; $("#display").onclick = caretEnd;
$("#display").onkeydown = (e) => {
  if (e.key === "Enter") { e.preventDefault(); return $("#dialbtn").click(); }
  if (e.ctrlKey || e.metaKey || e.altKey) return;                        // allow paste etc.
  if (/^[0-9*#+]$/.test(e.key)) { e.preventDefault(); if (dialed.length < 15) dialed += e.key; tone(e.key); }
  else if (e.key === "Backspace") { e.preventDefault(); dialed = dialed.slice(0, -1); }
  else if (e.key.length === 1) e.preventDefault();                       // ignore letters
  else return;
  $("#display").value = dialed; renderDial();
};
$("#callerno").oninput = () => { $("#callerno").value = $("#callerno").value.replace(/[^\d+ ]/g, ""); };
$("#callerno").onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); $("#display").focus(); } };
const DEMO_CALLERS = [["9123456780", "Lakshmi (QuickKart customer: KYC pending)"], ["9988776655", "Arun (QuickKart customer: KYC stuck)"],
                      ["9845012345", "Fatima (QuickKart customer: KYC not started)"], ["9000011111", "A new customer"]];
function fillFrom() {
  $("#fromsel").innerHTML = `<option value="${esc(owner.mobile)}">My number (+91 ${esc(owner.mobile)})</option>` +
    DEMO_CALLERS.map(([p, n]) => `<option value="${p}">${esc(n)}</option>`).join("");
}
let callLang = localStorage.callLang || "en";
$$("#langs button").forEach((b) => { b.classList.toggle("on", b.dataset.lang === callLang);
  b.onclick = () => { callLang = localStorage.callLang = b.dataset.lang; $$("#langs button").forEach((x) => x.classList.toggle("on", x === b)); }; });
$("#dialbtn").onclick = async () => {
  // phones only allow the browser voice after a tap: unlock it now, during this tap
  if (window.speechSynthesis) { const u = new SpeechSynthesisUtterance(" "); u.volume = 0; speechSynthesis.speak(u); }
  if (!numbers || !numbers.length) numbers = await api("/api/numbers");     // slow network: the list may not be loaded yet
  const n = (Array.isArray(numbers) ? numbers : []).find((x) => x.number === dialed.replace(/\D/g, ""));
  if (!dialed) return;
  if (!n) { $("#dispname").textContent = "This number is not reachable. Try a Sahaaya number below."; return; }
  let from = $("#fromsel").value;
  if (CALLER_MODE) {
    from = $("#callerno").value.replace(/\D/g, "").slice(-10);
    if (from.length !== 10) { $("#dispname").textContent = "Enter your 10-digit mobile number first."; return; }
    localStorage.callerno = from;
  }
  startCall(n, from);
};
let toneCtx = null;
function tone(k) {
  try {
    toneCtx = toneCtx || new AudioContext();
    const f = { 1: [697, 1209], 2: [697, 1336], 3: [697, 1477], 4: [770, 1209], 5: [770, 1336], 6: [770, 1477], 7: [852, 1209], 8: [852, 1336], 9: [852, 1477], "*": [941, 1209], 0: [941, 1336], "#": [941, 1477] }[k];
    const g = toneCtx.createGain(); g.gain.value = 0.06; g.connect(toneCtx.destination);
    f.forEach((hz) => { const o = toneCtx.createOscillator(); o.frequency.value = hz; o.connect(g); o.start(); o.stop(toneCtx.currentTime + 0.12); });
  } catch (_) {}
}

// ---------------- hold music (original, generated) ----------------
const hold = { ctx: null, timer: null, on: false };
function holdStart() {
  if (hold.on) return; hold.on = true; callUi("hold");
  hold.ctx = hold.ctx || new AudioContext();
  const notes = [523.25, 659.25, 783.99, 659.25, 587.33, 698.46, 880, 698.46, 523.25, 659.25, 783.99, 1046.5, 987.77, 783.99, 659.25, 587.33];
  let i = 0;
  const step = () => {
    if (!hold.on) return;
    const t = hold.ctx.currentTime, o = hold.ctx.createOscillator(), g = hold.ctx.createGain();
    o.type = "triangle"; o.frequency.value = notes[i++ % notes.length];
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(speaker ? 0.07 : 0.0001, t + 0.03); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
    o.connect(g); g.connect(hold.ctx.destination); o.start(t); o.stop(t + 0.55);
    hold.timer = setTimeout(step, 300);
  };
  step();
}
function holdStop() { hold.on = false; clearTimeout(hold.timer); }
const HOLD_LINE = { en: "Please hold for a moment while I check your account.", hi: "कृपया एक मिनट होल्ड कीजिए, मैं आपका account चेक कर रहा हूँ।",
                    kn: "ದಯವಿಟ್ಟು ಒಂದು ನಿಮಿಷ hold ಮಾಡಿ, ನಿಮ್ಮ account ನೋಡ್ತೀನಿ.", te: "దయచేసి ఒక్క నిమిషం hold చేయండి, మీ account చూస్తాను." };

// ---------------- the call ----------------
const call = { session: null, lang: "en", section: "service", t0: 0, timer: null, muted: false };
let speaker = true;
const mic = { stream: null, ctx: null, analyser: null, rec: null, chunks: [], loud: 0, quiet: 0, started: 0, busy: false, raf: 0 };

function callUi(state) {
  if (!call.session) return;
  const s = $("#cstate"); s.classList.toggle("hold", state === "hold");
  const label = { speaking: "Agent speaking…", listening: "Listening… speak now", thinking: "…", hold: "♪ On hold, checking your account", recording: "Listening…" }[state] || state;
  s.textContent = `${clock()} · ${label}`;
  $("#avatar").classList.toggle("talk", state === "speaking");
}
const clock = () => { const s = Math.floor((Date.now() - call.t0) / 1000); return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`; };
player.onIdle = () => callUi(mic.busy ? "thinking" : "listening");

async function startCall(n, from) {
  $("#incall").classList.remove("hidden"); $("#captions").innerHTML = "";
  $("#cname").textContent = n.name; $("#cnum").textContent = n.pretty;
  $("#cstate").textContent = "Calling…";
  $("#pttbtn").classList.toggle("hidden", $("#handsfree").checked);
  await ring();
  const r = await api("/api/call/start", { section: n.section, caller: from, lang: callLang });
  if (r.error) { $("#cstate").textContent = "⚠️ " + r.error; setTimeout(endUi, 3500); return; }
  await joinCall(r, n.section);
}
async function joinCall(r, section) {
  call.session = r.session; call.lang = r.lang; call.section = section; call.t0 = Date.now();
  call.timer = setInterval(() => { if (call.session && !player.playing && !hold.on) callUi(mic.busy ? "thinking" : "listening"); }, 1000);
  bubble("#captions", "agent", r.reply);
  status = await api("/api/status");
  if (useBrowserEars()) {
    // Sarvam voice is unavailable: Chrome listens (in the chosen language) and speaks instead
    bubble("#captions", "sys", "Sarvam voice is unavailable (" + (status.voice_service_problem || "offline") + "). Using the phone's own voice, in " + ({ en: "English", kn: "Kannada", hi: "Hindi", te: "Telugu" }[callLang]) + ".");
    browserListen(callLang, (t) => { if (call.muted || hold.on) return; if (player.playing) stopPlayback(); sendTurn({ text: t }); });
  } else if (!status.voice_service) {
    bubble("#captions", "sys", "Voice is unavailable on this browser. Type below to talk.");
  }
  await openMic();
  playClips(r.audio, r.rest, r.lang, r.reply);
}
function ring() {
  return new Promise((ok) => {
    try {
      const c = new AudioContext(); let n = 0;
      const one = () => { const o = c.createOscillator(), g = c.createGain(); o.frequency.value = 440; g.gain.value = 0.05; o.connect(g); g.connect(c.destination); o.start(); o.stop(c.currentTime + 0.8); };
      one(); const t = setInterval(() => { if (++n >= 1) { clearInterval(t); setTimeout(() => { c.close(); ok(); }, 900); } else one(); }, 1400);
    } catch (_) { setTimeout(ok, 1200); }
  });
}
async function openMic() {
  if (mic.stream) return true;
  try { mic.stream = await getMic(); }
  catch (e) { bubble("#captions", "sys", "Microphone not available (" + e.name + "). Allow it in the browser, or type below."); return false; }
  mic.ctx = new AudioContext(); mic.analyser = mic.ctx.createAnalyser(); mic.analyser.fftSize = 1024;
  mic.ctx.createMediaStreamSource(mic.stream).connect(mic.analyser);
  loop(); return true;
}
function closeMic() {
  cancelAnimationFrame(mic.raf);
  if (mic.rec && mic.rec.state === "recording") { mic.rec.onstop = null; mic.rec.stop(); }
  mic.stream?.getTracks().forEach((t) => t.stop()); mic.ctx?.close();
  Object.assign(mic, { stream: null, ctx: null, rec: null, analyser: null, busy: false });
}
function level() { const b = new Float32Array(mic.analyser.fftSize); mic.analyser.getFloatTimeDomainData(b); let s = 0; for (const v of b) s += v * v; return Math.sqrt(s / b.length); }
function startRec() {
  mic.chunks = []; mic.started = performance.now(); mic.voiced = 0; mic.ptt = false; mic.rec = new MediaRecorder(mic.stream);
  mic.rec.ondataavailable = (e) => e.data.size && mic.chunks.push(e.data);
  // send only real speech: at least ~0.25 s of voice, not a short bump or background noise
  mic.rec.onstop = () => { if (performance.now() - mic.started > 450 && (mic.voiced >= 15 || mic.ptt)) sendTurn({ audio: new Blob(mic.chunks, { type: mic.rec?.mimeType || "audio/webm" }) }); };
  mic.rec.start(); callUi("recording");
}
function stopRec() { if (mic.rec && mic.rec.state === "recording") mic.rec.stop(); }
function loop() {
  mic.raf = requestAnimationFrame(loop);
  if (!mic.analyser) return;
  const v = call.muted ? 0 : level();
  $("#level").style.width = Math.min(100, v * 600) + "%";
  if (!$("#handsfree").checked || !call.session || mic.busy || hold.on || useBrowserEars()) return;
  const thr = player.playing ? 0.05 : 0.01;
  const recording = mic.rec && mic.rec.state === "recording";
  if (v > thr) { mic.loud++; mic.quiet = 0; if (recording) mic.voiced++; } else { mic.quiet++; mic.loud = 0; }
  if (!recording && mic.loud > 5) { if (player.playing) stopPlayback(); startRec(); }
  if (recording && mic.quiet > 55) stopRec();
  if (recording && performance.now() - mic.started > 20000) stopRec();
}
const ptt = $("#pttbtn");
ptt.onpointerdown = (e) => { e.preventDefault(); if (!call.session || mic.busy || !mic.stream) return; stopPlayback(); ptt.classList.add("on"); startRec(); mic.ptt = true; };
ptt.onpointerup = ptt.onpointerleave = (e) => { e.preventDefault(); ptt.classList.remove("on"); stopRec(); };

async function sendTurn(data) {
  if (!call.session || mic.busy) return;
  mic.busy = true; callUi("thinking");
  if (data.text) bubble("#captions", "you", data.text);
  const r = await api("/api/call/turn", { session: call.session, ...data });
  if (!call.session) return;
  if (r.error) { mic.busy = false; bubble("#captions", "sys", "⚠️ " + r.error); callUi("listening"); return; }
  if (r.silent) { mic.busy = false; callUi("listening"); return; }          // only noise was heard: keep listening quietly
  if (data.audio) bubble("#captions", "you", r.heard || "(couldn't hear clearly)");
  call.lang = r.lang || call.lang;
  // The company agent looked something up in the admin dashboard: say so, hold, then give the answer.
  const looked = call.section === "connect" && (r.checked_dashboard || (r.actions || []).some((a) => !/^verify/.test(a.tool)));
  if (looked && !call.heldOnce) {
    call.heldOnce = true;
    const line = HOLD_LINE[call.lang] || HOLD_LINE.en;
    bubble("#captions", "agent", line);
    const t = await api("/api/tts", { text: line, lang: call.lang });
    playClips(t.audio ? [t.audio] : [], [], call.lang, line);
    await playWhenDone();
    if (!call.session) return;
    holdStart(); await new Promise((ok) => setTimeout(ok, 6000)); holdStop();
    if (!call.session) return;
  }
  mic.busy = false;
  bubble("#captions", "agent", r.reply);
  playClips(r.audio, r.rest, r.lang, r.reply);
  if (r.ended) setTimeout(endCall, 4500);
}
$("#typesend").onclick = () => { const t = $("#typed").value.trim(); if (t && call.session) { $("#typed").value = ""; stopPlayback(); sendTurn({ text: t }); } };
$("#typed").onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); $("#typesend").click(); } };
$("#mutebtn").onclick = () => { call.muted = !call.muted; $("#mutebtn").classList.toggle("on", call.muted); };
$("#spkbtn").onclick = () => { speaker = !speaker; $("#spkbtn").classList.toggle("on", !speaker); if (player.el) player.el.muted = !speaker; };
$("#hangup").onclick = () => endCall();
async function endCall() {
  const s = call.session; call.session = null;
  holdStop(); stopPlayback(); browserStopListen(); closeMic(); clearInterval(call.timer); call.heldOnce = false;
  if (s) await api("/api/call/end", { session: s });
  endUi(); refresh();
}
function endUi() { $("#incall").classList.add("hidden"); }

// ---------------- install (PWA) ----------------
if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
let installEvt = null;
window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault(); installEvt = e;
  $("#installhint").innerHTML = '<button class="btn primary block" id="installbtn">⬇️ Install Sahaaya AI on this device</button>';
  $("#installbtn").onclick = () => installEvt.prompt();
});
boot();
