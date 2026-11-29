# Recording the Sahaaya AI demo video

## Before you record (5 minutes)

1. **Add Sarvam credit.** At https://dashboard.sarvam.ai, top up the account. Without credit, Sahaaya switches to
   Chrome's built-in voice, which works but sounds robotic and isn't as good in Kannada.
2. **Start both servers.** Open PowerShell in the Sahaaya folder and run these two commands, each in its own window:
   ```powershell
   .\.venv\Scripts\python -m uvicorn sample_dashboard.main:app --host 0.0.0.0 --port 9000
   ```
   ```powershell
   $env:DEMO_DASHBOARD_URL="http://127.0.0.1:9000"; .\.venv\Scripts\python -m uvicorn app.main:app --host 0.0.0.0 --port 8000
   ```
   For the second phone (it needs https for the microphone), start a third window:
   ```powershell
   $env:DEMO_DASHBOARD_URL="http://127.0.0.1:9000"; .\.venv\Scripts\python -m uvicorn app.main:app --host 0.0.0.0 --port 8443 --ssl-keyfile certs/sahaaya.key --ssl-certfile certs/sahaaya.crt
   ```
3. **Second phone:** connect it to the same Wi-Fi as the PC. Open `https://<PC-IP>:8443/call` in Chrome. The owner
   dashboard shows the exact address under "Calling phone". Tap **Advanced → Proceed** on the warning, then allow the microphone.
   If the PC's Wi-Fi address changes, make a new certificate with `.\.venv\Scripts\python tools\make_cert.py <new-IP>`
   and restart the 8443 window.
4. Use **Chrome or Edge**, use headphones if you can (so the agent doesn't hear itself), and keep the room quiet.

## Before each take: start fresh

In the app: **Settings → 🎬 Start fresh (new user, for the video)** → confirm. This clears the login, the shop setup,
bookings, calls and updates, so the app opens like a brand-new user (intro → login → setup). The QuickKart sample
connection for Scene 3 is kept. Then reload the page on the phone too.

## Scene 1: Setup (PC or the owner's phone): http://localhost:8000

1. The **Sahaaya AI** opening animation plays.
2. Log in: type your mobile number → **Send OTP** → type **123456**. It verifies on its own.
3. Choose **Small business**, tick **Answer all customer calls** and **Book slots**, then pick **Sahaaya dashboard**
   or **Excel sheet too** → **Continue**.
4. Choose your language (English / ಕನ್ನಡ / हिंदी / తెలుగు) and tap **🎤 Talk with voice**. The agent asks you, out
   loud, to tell everything in one go. The list of what to include stays on the screen.
5. Say it all in **one answer** (pause for 3 seconds when you finish), for example:
   *"I'm Sharath. My shop is Sharath Electronics, a mobile and laptop repair shop in Jayanagar, Bangalore. Book repair
   appointments and tell customers their repair status. Open Monday to Saturday, 10 am to 8 pm, lunch break 1:30 to 2:30,
   Sunday closed. 1-hour slots. Note the customer's name, device model and problem. Never tell a price: ask them to visit,
   we check and give a quotation. 3 months warranty on screens. Agent name Arjun, male voice."*
6. If you missed anything, the agent asks **once** for all of it together; answer, and it finishes. It reads back a
   short summary and the dashboard opens with the agent's number, **080 4718 2001**.

## Scene 2: Customer call (second phone)

1. On the calling phone, type your mobile number, then dial **080 4718 2001** and press the green button.
2. Arjun answers. Say: *"Hello, my laptop is not charging. I'm Kiran. Can I come tomorrow at 5 pm?"* → *"Yes, book it."*
3. Hang up. On the owner's screen, the booking appears in **Bookings** with name, mobile and problem.
   **📗 Excel** downloads it.

## Scene 2b: Repair done, so the agent calls the customer back

1. Keep the calling phone open on the call page, with the customer's mobile number typed in.
2. On the owner's dashboard, in **Bookings**, press **✓ Repair done** on that customer's row.
3. Within a few seconds the phone **rings**: an incoming call from Sharath Electronics. Press the green **Answer** button.
4. The agent says the repair is done and asks them to come and collect it, **in the language the customer spoke
   before** (Hindi caller → Hindi, Kannada → Kannada).
5. Ask *"How much do I have to pay?"*. The agent doesn't say an amount; it asks you to visit the shop.
6. Hang up. The booking's status changes to **✅ Customer told to collect**. If the call isn't answered
   (declined, or 2 minutes of ringing), it shows **⚠️ Missed call** with a **Call again** button.

## Scene 3: Big company / KYC (setup screen, then second phone)

1. Owner screen → **Settings → Change business setup → Big business / company** → tick **Work inside my admin
   dashboard** → **Continue**.
2. Say: *"We run QuickKart, a shopping and payments app. Help customers with KYC and orders. Agent name Priya."*
3. The admin dashboard address and key are filled in for the demo → **Connect & finish**. The number is **1800 419 2002**.
4. On the calling phone, type **91234 56780** as your number (Lakshmi, a QuickKart customer whose KYC is pending), dial
   **1800 419 2002**.
5. Say: *"I'm calling about the QuickKart app, my KYC is not completed, please check."*
   → the agent asks *"are you calling from your registered number ending in 6780?"* → say *"Yes."*
   → *"Please hold…"* plus hold music → the agent explains that the **PAN card photo is blurry** and offers a re-upload link.
6. On the owner's screen, the call appears under **Recent calls**. You can also show the QuickKart admin page
   (http://localhost:9000).

## If something goes wrong

- **Agent can't hear you:** check the microphone level bar moves; untick *Hands-free* in Settings to get a hold-to-talk button.
- **Phone page says the microphone is not available:** it must be the **https** `:8443` address, not `:8000`.
- **"Can't reach the Sahaaya server":** a server window was closed; start it again (step 2).
- **Run the full automatic check** (about 4 minutes; it changes the demo setup, so run it *before* you record and then
  set up again):
  ```powershell
  node tests/browser/app_e2e.js
  ```
