# Sahaaya AI — a multilingual voice agent for every business

Customers call and **talk in their own language** (English, Kannada, Hindi, Telugu, and mixed
speech like Kanglish/Hinglish). Sahaaya answers like a real person, **checks the business's real data**,
and **gets the job done**: books a slot, re-runs a KYC check, sends an upload link, or raises a ticket.

| Section | What it does | Example |
|---|---|---|
| 📞 **Service Center** | Voice receptionist for **any** small business (repair shop, kirana store, clinic, salon, restaurant, custom), set up by **talking to it** | "My phone screen broke, can I come tonight at 9?" → checks the schedule → books it → name, mobile and problem appear on the owner's dashboard |
| 🔗 **Dashboard Connect** | Plugs into **any** company's dashboard (API) or Google Sheet/CSV and works inside it | "Why is my order stuck? KYC pending?" → finds the account → documents fine → **re-runs KYC, order released** |

In Dashboard Connect the owner **teaches the agent by speaking, in any language**
("ಯಾರಾದರೂ KYC ಬಗ್ಗೆ ಕೇಳಿದರೆ… recheck ಮಾಡಿ"). Sahaaya turns it into clear rules, reads them back in the
owner's language, and uses them only after the owner approves.

## Screenshots

| Service Center: booking by voice in Kannada | Dashboard Connect: KYC fixed in Hindi |
|---|---|
| ![Booking](docs/screenshots/1-service-center-booking.png) | ![KYC](docs/screenshots/3-dashboard-connect-kyc-fixed.png) |
| **Company dashboard after the agent acted** | **Stranger can't see others' data** |
| ![Dashboard](docs/screenshots/4-company-dashboard-after.png) | ![Privacy](docs/screenshots/5-privacy-stranger-blocked.png) |

More: [teach the agent by voice](docs/screenshots/2-teach-agent-by-voice.png) · [phone view](docs/screenshots/6-phone-view.png) ·
[pitch deck](docs/Sahaaya-AI-pitch-deck.pdf) · [accuracy results](eval/RESULTS.md)

## Live demo
**https://sahaaya-ai-ajyy.onrender.com** (calling-only phone: https://sahaaya-ai-ajyy.onrender.com/call, sample admin dashboard: https://sahaaya-ai-ajyy.onrender.com/quickkart/).
It is one shared demo: press ⚙️ Settings → 🎬 Start fresh to begin as a new user.

## Run it in the browser with GitHub Codespaces (nothing to install)
1. On GitHub: **Settings → Codespaces → Secrets** → add `SARVAM_API_KEY` (and optionally `NVIDIA_API_KEY`),
   and allow this repository.
2. Open this repository → **Code → Codespaces → Create codespace on this branch**.
3. Wait about 2 minutes. Both servers start by themselves. Open the **PORTS** tab: **8000** = Sahaaya,
   **9000** = the company dashboard (click the globe icon to open).

## Run it (one command)

```bash
docker compose up --build
```

- App: http://localhost:8000
- Sample company dashboard (QuickKart, users/KYC/orders): http://localhost:9000

It **starts without any keys**. AI and voice show "key not set" until you add keys:

```bash
cp .env.example .env    # then add SARVAM_API_KEY (and optionally NVIDIA_API_KEY)
docker compose up --build
```

Without Docker: `pip install -r requirements.txt`, then run
`uvicorn sample_dashboard.main:app --port 9000` and
`DEMO_DASHBOARD_URL=http://127.0.0.1:9000 uvicorn app.main:app --port 8000`.

## Try it (5 minutes, first time)
Open http://localhost:8000 in **Chrome or Edge** and follow the screens. Nothing is real money or real SMS.

1. **Log in:** type any 10-digit mobile number → **Send OTP** → type the demo OTP shown on screen (**123456**).
2. **Small business** → tick what you need (answer calls, book slots) → **Continue**.
3. **Set up by voice or typing:** pick a language (English / ಕನ್ನಡ / हिंदी / తెలుగు), then tell everything in one go, e.g.
   *"My shop is Sharath Electronics, a mobile repair shop in Jayanagar. Book repair appointments. Open Monday to Saturday
   10 am to 8 pm, lunch 1:30 to 2:30, Sunday closed. 1-hour slots. Note name, phone model and problem. Never tell a price,
   ask them to visit for a quotation. Agent name Arjun, male voice."*
   The agent asks **once** for anything missing, reads back a summary, asks **one** confirmation → say **yes** →
   the dashboard opens. (You can also press **✅ Finish & open dashboard** any time.)
4. **Call your agent:** **📞 Phone** tab → dial the number shown (**080 4718 2001**) → green button → talk or type:
   *"My laptop is not charging, I'm Kiran, can I come tomorrow at 5 pm?"* → *"Yes"*. The booking shows on the
   **Dashboard** (📗 Excel download too).
5. **Repair done → call back:** on the booking press **✓ Repair done**. Open http://localhost:8000/call in another tab
   (the calling-only phone), type the customer's mobile; it rings → **Answer**. The agent says the device is ready, in the
   language the customer used before. Ask about the price: it asks you to visit the shop.
6. **Big company (KYC):** **⚙️ Settings → Change business setup → Big business** → *"We run QuickKart, a shopping app. Help
   customers with KYC."* → **Connect & finish** (the sample admin dashboard is pre-filled). On the phone page use mobile
   **91234 56780**, dial **1800 419 2002**, say *"my KYC is not completed"* → confirm the registered number → hold music
   while it checks the admin dashboard → it explains the PAN photo is blurry and offers a re-upload link.
   See the QuickKart admin dashboard at http://localhost:9000.

**Start over as a new user:** ⚙️ Settings → **🎬 Start fresh**.
**Without keys** the app opens and shows a "key not set" banner; add `SARVAM_API_KEY` and/or `NVIDIA_API_KEY` to `.env`.
With only `NVIDIA_API_KEY`, everything works by typing and the browser's own voice.
The older all-in-one screen is still at http://localhost:8000/classic.

Use Chrome or Edge with a microphone. **Hands-free mode**: just talk, pause to finish, and talk over the
agent to interrupt it. Push-to-talk and typing work too.

## How it works

```
Caller (mic / phone) ─► Sarvam Saarika speech-to-text (auto language detection)
                     ─► Agent brain: Sarvam-105B (backup: NVIDIA Nemotron) with tool calling
                          ├─ Service Center tools: free slots, book, cancel, repair status, ticket
                          └─ Dashboard tools: generated automatically from the dashboard's OpenAPI
                     ─► Sarvam Bulbul text-to-speech (natural Indian voices), sentence by sentence
```

**Connecting any dashboard:** Sahaaya reads the dashboard's API description (`/openapi.json`) and turns
each action into a tool. Default permissions: reading **allowed**, changing **ask the caller first**,
deleting **blocked**. The owner can change each one.

## Accuracy & safety (enforced in code, not just in prompts)
- Answers only from records and the owner's info. Never invents prices, dates or promises. Order totals and
  delivery rules are calculated by code, not by the AI.
- The owner can turn off "AI assistant" in the greeting, but if a caller sincerely asks, the agent always says honestly
  that it's an AI assistant and offers a staff callback.
- Replies in the caller's language and script. A reply in the wrong script or with mixed scripts is redone.
- Reads key details back and acts only after the caller says yes.
- **Privacy guard:** records whose phone number isn't the caller's are withheld unless the caller
  verifies with the last 4 digits. Changing actions run only on the caller's own records.
- Silence or noise: asks again, then creates a callback ticket. A broken dashboard or AI service never
  leaves the caller in silence. If the main AI fails, it automatically switches to the backup.
- Phone numbers are masked in all saved call logs.

## Dependencies and what happens if they fail
| Service | Used for | If it's costly or down |
|---|---|---|
| Sarvam AI | Speech-to-text, voices, main brain | Brain falls back to NVIDIA. Typing still works. Open-source AI4Bharat models are the self-hosted path |
| NVIDIA NIM | Backup brain | Sarvam is primary |
| Company dashboard API | Live data | Agent apologises and raises a ticket |

## Tests
```bash
pip install -r requirements.txt && python -m pytest -q
```
Full end-to-end browser test (needs keys, the app on :8000 and the sample dashboard on :9000; uses Playwright):
`node tests/browser/app_e2e.js` checks 38 things in the app (login, one-go setup with confirmation, keypad call,
booking, Excel, repair-done callback, language memory, big-company KYC with hold music).
Offline tests (no keys) cover: starting without keys, slot logic (breaks, closed days, double booking),
privacy guard, blocked actions, verification, language guard, and broken-dashboard handling.
