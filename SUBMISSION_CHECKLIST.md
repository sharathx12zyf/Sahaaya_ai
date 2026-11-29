# Round 2 submission checklist (deadline 30 Nov, 11:59 pm, one submission only)

| # | Requirement | Status |
|---|---|---|
| 1 | GitHub code, public | ✅ https://github.com/sharathx12zyf/Sahaaya_ai/tree/sahaaya-voice-agent |
| 1 | `docker-compose.yml` (one command) | ✅ `docker compose up --build` → app :8000, sample dashboard :9000 |
| 1 | Starts without secret keys, shows "key not set" | ✅ tested on a fresh download: main screen opens, yellow "key not set" banner |
| 1 | ~300+ lines of own code | ✅ about 4,900 lines |
| 2 | Demo video on YouTube, ≤ 3 min, public or unlisted | ✅ recorded (upload as Public or Unlisted, paste the link) |
| 3 | Pitch deck PDF (problem/solution, users, dependencies, launch plan) | ✅ `docs/Sahaaya-AI-pitch-deck.pdf` |
| 4 | Live link (optional) | ✅ https://sahaaya-ai-ajyy.onrender.com (Render, built from the Dockerfile; kept awake by a GitHub Action) |

## Two clicks before you submit
1. **Default branch:** the repo opens on `main` (old code). On GitHub: **Settings → General → Default branch** →
   choose **sahaaya-voice-agent** → **Update**. (Or submit the branch link above.)
2. **Public:** Settings → General → bottom: Danger Zone → visibility must say **Public**.

## What was tested
- Fresh clone from GitHub + clean `pip install` + no keys: the app opens and the unit tests pass (19/19).
- Full browser test (Chromium), 38/38: login, one-go setup with one confirmation, keypad call, booking, Excel,
  repair-done callback in the caller's language, big company KYC call with hold music.
- Docker: fresh clone + `docker compose up --build` with no keys: both containers start, main screen 200.
- Live site: the same 38-check browser test passed 38/38 on https://sahaaya-ai-ajyy.onrender.com.
