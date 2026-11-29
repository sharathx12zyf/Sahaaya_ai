"""Makes tests/browser/caller_voice.wav: a caller sentence spoken by the app's own voice service,
followed by silence, used as Chromium's fake microphone in app_e2e.js."""
import base64
import io
import json
import sys
import urllib.parse
import urllib.request
import wave

text = sys.argv[1] if len(sys.argv) > 1 else "Hello, my phone is not charging. Can I come tomorrow at eleven in the morning?"
body = urllib.parse.urlencode({"text": text, "lang": "en"}).encode()
r = json.loads(urllib.request.urlopen("http://127.0.0.1:8000/api/tts", body, timeout=60).read())
src = wave.open(io.BytesIO(base64.b64decode(r["audio"])))
params, frames = src.getparams(), src.readframes(src.getnframes())
silence = b"\x00" * (params.sampwidth * params.nchannels * params.framerate * 6)   # 6 s quiet after speaking
out = wave.open("tests/browser/caller_voice.wav", "wb")
out.setparams(params)
out.writeframes(b"\x00" * (params.sampwidth * params.nchannels * params.framerate * 2) + frames + silence)
out.close()
print("wrote tests/browser/caller_voice.wav", params.framerate, "Hz,", round(len(frames) / params.framerate / params.sampwidth, 1), "s speech")
