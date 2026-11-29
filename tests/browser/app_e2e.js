// Full Chromium test of the Sahaaya AI app (new UI): real keyboard typing, a fake microphone that speaks
// tests/browser/caller_voice.wav, both demo flows and the calling-only phone page.
// Needs: app on :8000 (+ https copy on :8443), sample dashboard on :9000, keys in .env.
// Run:  node tests/browser/app_e2e.js
const path = require('path');
const { chromium } = require('playwright');
const BASE = process.env.BASE_URL || 'http://127.0.0.1:8000', PHONE = process.env.PHONE_URL || 'https://127.0.0.1:8443/call';
const results = [];
const check = (name, ok, info = '') => { results.push([ok ? 'PASS' : 'FAIL', name, String(info).slice(0, 220)]); console.log(ok ? 'PASS' : 'FAIL', '-', name, ok ? '' : ':: ' + String(info).slice(0, 220)); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const agentCount = (p, box) => p.$$eval(box + ' .msg.agent', (e) => e.length);
async function waitAgent(p, box, n, ms = 90000) {
  await p.waitForFunction(([b, n]) => document.querySelectorAll(b + ' .msg.agent').length > n && !document.querySelector(b).innerText.includes('thinking…'), [box, n], { timeout: ms });
  await sleep(300);
  return p.$$eval(box + ' .msg.agent', (e) => e[e.length - 1].innerText);
}
async function sayInCall(p, text) {
  const n = await agentCount(p, '#captions');
  await p.click('#typed'); await p.keyboard.type(text); await p.keyboard.press('Enter');
  // wait for the real answer (skip the "please hold" line and the hold music)
  await p.waitForFunction((n) => {
    const a = [...document.querySelectorAll('#captions .msg.agent')];
    return a.length > n && !/^Please hold|होल्ड|hold ಮಾಡಿ|hold చేయండి/.test(a[a.length - 1].innerText) && !document.querySelector('#cstate').classList.contains('hold');
  }, n, { timeout: 120000 });
  await sleep(300);
  return p.$eval('#captions .msg.agent:last-of-type', (e) => e.innerText);
}

(async () => {
  const b = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
    '--use-file-for-fake-audio-capture=' + path.resolve(__dirname, 'caller_voice.wav'), '--autoplay-policy=no-user-gesture-required'] });
  const ctx = await b.newContext({ viewport: { width: 1280, height: 800 }, permissions: ['microphone'], ignoreHTTPSErrors: true });
  const p = await ctx.newPage(); const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  const owner = '9' + String(Date.now()).slice(-9);

  // ---------- 1. splash + login ----------
  await p.goto(BASE + '/');
  await sleep(1500);
  const word = await p.$eval('#word', (e) => e.innerText.replace(/\s/g, ''));
  check('Splash animation shows "SAHAAYA AI"', word === 'SAHAAYAAI' && await p.isVisible('#splash'), word);
  await p.waitForSelector('#mobile', { state: 'visible', timeout: 8000 });
  await p.click('#mobile'); await p.keyboard.type('12345'); await p.keyboard.press('Enter');
  await p.waitForFunction(() => /10-digit/.test(document.querySelector('#loginerr').innerText), null, { timeout: 15000 }).catch(() => {});
  check('Short mobile number is rejected with a message', /10-digit/.test(await p.innerText('#loginerr')), await p.innerText('#loginerr'));
  await p.fill('#mobile', ''); await p.keyboard.type(owner.slice(0, 5) + ' ' + owner.slice(5)); await p.keyboard.press('Enter');
  await p.waitForSelector('#otp', { state: 'visible' });
  check('OTP screen appears, Verify button on screen', await p.isVisible('#loginbtn') && (await p.innerText('#loginbtn')).includes('Verify'), await p.innerText('#loginbtn'));
  await p.keyboard.type('111111'); await sleep(900);
  check('Wrong OTP is rejected', /Wrong OTP/.test(await p.innerText('#loginerr')), await p.innerText('#loginerr'));
  await p.fill('#otp', ''); await p.keyboard.type('123456');            // verifies by itself at 6 digits
  await p.waitForSelector('#s-type:not(.hidden)', { timeout: 8000 });
  check('Login with mobile + OTP (typed) works', true);

  // ---------- 2. small business onboarding ----------
  await p.click('[data-type=small]');
  await p.click('[data-need=bookings]'); await p.click('[data-dash=excel]');
  check('Asks where customer details should show (app / Excel)', await p.isVisible('#dashq'));
  await p.click('#needsnext');
  // the agent interviews the owner: one question at a time, answered by typing
  await p.waitForSelector('#s-talk:not(.hidden)');
  check('Setup asks which language, with voice or type', await p.isVisible('#setuplangs') && await p.isVisible('#voicestart'));
  await p.click('#setuplangs button[data-v=en]'); await p.click('#typestart');
  const q0 = await p.innerText('#setupchat');
  check('Setup agent starts by asking the first question', /in one go|one go/i.test(q0), q0);
  const ANSWERS = ["I'm Sharath. My shop is Sharath Electronics, a mobile and laptop repair shop in Jayanagar, Bangalore. Book repair appointments " +
    "and tell customers their repair status. Open Monday to Saturday, 10 am to 8 pm, lunch break 1:30 to 2:30, Sunday closed. 1-hour slots. " +
    "Note the customer's name, device model and problem. Never tell a price: ask them to visit, we check and give a quotation. " +
    "3 months warranty on screens. Agent name Arjun, male voice.", 'Name, device model and problem. That is everything.', 'Yes, finish.'];
  let n = 0, a = '', turns = 0;
  let confirmQ = '';
  for (const ans0 of ANSWERS) {
    const ans = confirmQ ? 'Yes' : ans0;
    if (await p.isVisible('#s-home')) break;
    n = await agentCount(p, '#setupchat');
    await p.click('#setuptext'); await p.keyboard.type(ans); await p.keyboard.press('Enter'); turns++;
    try { a = await waitAgent(p, '#setupchat', n); } catch (e) { console.log('SETUP CHAT AT TIMEOUT:\n' + await p.innerText('#setupchat')); throw e; }
    if (/Setup complete/.test(await p.innerText('#setupchat'))) break;
    if (/open your dashboard\?/i.test(a)) confirmQ = a;
  }
  console.log('CHAT:\n' + await p.innerText('#setupchat'));
  check('One full answer, then ONE final confirmation, finishes setup (2-3 turns)', turns <= 3 && !!confirmQ, 'turns: ' + turns);
  check('Finish & open dashboard button shown during setup', await p.$('#talkdone') !== null);
  await p.waitForSelector('#s-home:not(.hidden)', { timeout: 20000 });
  check('Agent read back a summary before confirming', /Sharath|Arjun/.test(confirmQ), confirmQ);
  const s = await (await p.request.get(BASE + '/api/service/overview')).json();
  check('Interview saved: name, 10-20, Sunday closed, 1:30-2:30 break, 60-min slots', /Sharath/.test(s.settings.name) && s.settings.open === '10:00' && s.settings.close === '20:00' && s.settings.slot_minutes === 60 && (s.settings.closed_days || []).includes('Sunday') && (s.settings.break || [])[0] === '13:30',
    JSON.stringify({ n: s.settings.name, o: s.settings.open, c: s.settings.close, m: s.settings.slot_minutes, cd: s.settings.closed_days, b: s.settings.break }));
  check('Interview saved: collect model, price = visit/quotation, address + warranty', /model/.test(s.settings.words.purpose) && /quotation/i.test(s.settings.info + s.settings.steps) && /Jayanagar/.test(s.settings.info) && /warrant/i.test(s.settings.info),
    JSON.stringify({ p: s.settings.words.purpose, info: s.settings.info, st: s.settings.steps }).slice(0, 220));
  check('Dashboard shows the agent number + calling-phone link', (await p.innerText('#mynum')).includes('080 4718 2001') && /\/call$/.test(await p.innerText('#callurl')), await p.innerText('#callurl'));
  check('Excel download button shown', await p.isVisible('#xlsbtn'));

  // ---------- 3. demo 1: call the shop by typing the number on the keypad ----------
  await p.click('.tabs button[data-pane=p-phone]');
  await p.click('.key[data-k="0"]'); await p.click('.key[data-k="8"]');                  // keypad buttons
  await p.click('#display'); await p.keyboard.type('047182001');                       // then the keyboard
  check('Keypad + keyboard typing dials the number', (await p.innerText('#dispname')) === 'Sharath Electronics', await p.inputValue('#display'));
  await p.selectOption('#fromsel', '9000011111');
  await p.click('#dialbtn');
  await p.waitForSelector('#captions .msg.agent', { timeout: 30000 });
  const greet = await p.innerText('#captions');
  check('Shop agent answers the call (Arjun, Sharath Electronics)', /Arjun/.test(greet) && /Sharath/.test(greet) && !/Microphone not available/.test(greet), greet);
  // the fake microphone speaks the caller sentence: hands-free voice must be heard
  const vs = await (await p.request.get(BASE + '/api/status')).json();
  if (vs.voice_service) {
    // the fake mic loops the clip; a recording that starts mid-sentence is heard as unclear, the next loop is whole
    await p.waitForFunction(() => [...document.querySelectorAll('#captions .msg.you')].some((m) => /charg/i.test(m.innerText)), null, { timeout: 90000 }).catch(() => {});
    const heard = await p.$$eval('#captions .msg.you', (e) => e.map((x) => x.innerText).join(' | '));
    check('Voice through the microphone is heard (speech-to-text)', /charg/i.test(heard), heard);
  } else {
    console.log('NOTE - Sarvam voice unavailable (' + vs.voice_service_problem + '): app uses Chrome speech instead; mic speech-to-text not testable headless');
    check('No-credit fallback: no "technical problem" reply, no audio sent to Sarvam', !/technical problem/i.test(await p.innerText('#captions')), await p.innerText('#captions'));
  }
  await p.click('#mutebtn');                                   // stop the looping fake mic, continue by typing
  await sleep(4000);
  a = await sayInCall(p, "I'm Kiran, my laptop is not charging. Can I come tomorrow at 5 pm?");
  check('Agent offers the 5 pm slot / asks to confirm', /5|five/i.test(a), a);
  a = await sayInCall(p, 'Yes, please book it.');
  check('Agent confirms the booking', /book|done|confirm|see you/i.test(a), a);
  await p.click('#hangup');
  await p.click('.tabs button[data-pane=p-dash]'); await sleep(5000);
  const bk = await p.innerText('#bookings');
  check('Booking shows on the dashboard (name, mobile, problem)', /Kiran/i.test(bk) && bk.includes('9000011111') && /charg/i.test(bk), bk);
  const csv = await (await p.request.get(BASE + '/api/service/bookings.csv')).text();
  check('Excel (CSV) download has the booking', csv.includes('9000011111') && /Kiran/i.test(csv), csv.slice(0, 150));

  // ---------- 3b. repair done -> the agent calls the customer back ----------
  const cust = await ctx.newPage();
  cust.on('pageerror', (e) => errs.push('customer: ' + e.message));
  await cust.goto(PHONE); await cust.waitForSelector('#callerno', { state: 'visible', timeout: 15000 });
  await cust.click('#callerno'); await cust.keyboard.type('9000011111');
  const row = p.locator('#bookings tr', { hasText: '9000011111' }).last();
  await row.locator('[data-done]').click();
  await cust.waitForSelector('#ringctl:not(.hidden)', { timeout: 20000 }).catch(() => {});
  check('Repair done -> customer phone rings (incoming call from the shop)', await cust.isVisible('#answerbtn') && /Sharath/.test(await cust.innerText('#cname')), await cust.innerText('#incall'));
  await cust.click('#answerbtn');
  await cust.waitForSelector('#captions .msg.agent', { timeout: 30000 });
  const cg = await cust.innerText('#captions .msg.agent');
  check('Agent says the repair is done, please collect (in English, as Kiran spoke)', /collect|ready|done|fixed|pick/i.test(cg) && /[a-z]{4}/i.test(cg) && !/[ऀ-ൿ]/.test(cg), cg);
  await cust.click('#mutebtn'); await sleep(2500);
  const pay = await sayInCall(cust, 'How much do I have to pay for it?');
  check('Money question -> "please visit the shop", no amount said', /visit|shop|store|counter/i.test(pay) && !/₹|rs\.?\s*\d|\d+\s*(rupees|rs)/i.test(pay), pay);
  await cust.click('#hangup'); await sleep(5000);
  const st = await p.innerText('#bookings');
  check('Dashboard shows the customer was told to collect', /told to collect/i.test(st), st);
  const again = await (await p.request.post(BASE + '/api/call/start', { form: { section: 'service', caller: '9000011111', lang: 'kn' } })).json();
  check('Agent remembers the language the customer spoke (English, not the Kannada default)', !/[ಀ-೿]/.test(again.reply) && /[a-z]{4}/i.test(again.reply), again.reply);
  await p.request.post(BASE + '/api/call/end', { form: { session: again.session } });
  await cust.close();

  // ---------- 4. big company onboarding ----------
  await p.click('.tabs button[data-pane=p-set]'); await p.click('#redo');
  await p.click('[data-type=big]'); await p.click('[data-need=dashboard]');
  check('Small-only Excel question hidden for big companies', await p.isHidden('#dashq'));
  await p.click('#needsnext');
  await p.waitForSelector('#s-company:not(.hidden)');
  n = await agentCount(p, '#compchat');
  await p.click('#comptext'); await p.keyboard.type('We run QuickKart, a shopping and payments app. Help customers with KYC and orders. Agent name Priya.'); await p.keyboard.press('Enter');
  a = await waitAgent(p, '#compchat', n);
  check('Company described (typed)', /QuickKart/i.test(a), a);
  check('Admin dashboard access form shown', await p.isVisible('#adminbox'));
  await p.click('#connbtn');
  await p.waitForSelector('#s-home:not(.hidden)', { timeout: 30000 }).catch(() => {});
  await p.waitForFunction(() => document.querySelector('#mynum').innerText.includes('1800 419 2002'), null, { timeout: 20000 }).catch(() => {});
  if (!(await p.isVisible('#s-home'))) await p.screenshot({ path: 'fail-connect.png' });
  check('Admin dashboard connected', await p.isVisible('#s-home') && (await p.innerText('#mynum')).includes('1800 419 2002'), await p.innerText('#connerr'));

  // ---------- 5. demo 2: second phone, calling-only page (https so the mic works) ----------
  const ph = await ctx.newPage();
  ph.on('pageerror', (e) => errs.push('phone: ' + e.message));
  await ph.goto(PHONE); await ph.waitForSelector('#pad', { state: 'visible', timeout: 15000 }).catch(() => {});
  const phInfo = { secure: await ph.evaluate(() => isSecureContext), tabsHidden: await ph.isHidden('.tabs'), pad: await ph.isVisible('#pad'),
    incall: await ph.isVisible('#incall'), step: await ph.evaluate(() => localStorage.step) };
  check('Calling phone page: secure page, only the keypad (no login/tabs)', phInfo.secure && phInfo.tabsHidden && phInfo.pad, JSON.stringify(phInfo));
  await ph.click('#callerno'); await ph.keyboard.type('91234 56780');
  await ph.click('#display'); await ph.keyboard.type('18004192002'); await ph.keyboard.press('Enter');
  const tDial = Date.now();
  await ph.waitForSelector('#captions .msg.agent', { timeout: 90000 }).catch(async (e) => { await ph.screenshot({ path: 'fail-phone.png' }); await p.screenshot({ path: 'fail-owner.png' }); console.log('PHONE STATE:', await ph.innerText('#incall').catch(() => '?'), '| display:', await ph.inputValue('#display')); throw e; });
  console.log('NOTE - company call answered in', Math.round((Date.now() - tDial) / 1000), 's');
  const g2 = await ph.innerText('#captions');
  check('QuickKart support answers; mic works on the phone page', /QuickKart/.test(g2) && !/Microphone not available/.test(g2), g2);
  await ph.click('#mutebtn'); await sleep(3000);
  const p2 = ph; const page = p; void page;
  const sayP = async (t) => { const pp = p2; const n0 = await agentCount(pp, '#captions'); await pp.click('#typed'); await pp.keyboard.type(t); await pp.keyboard.press('Enter');
    let sawHold = false;
    for (let i = 0; i < 120; i++) { await sleep(1000); if (await pp.$eval('#cstate', (e) => e.classList.contains('hold'))) sawHold = true;
      const last = await pp.$$eval('#captions .msg.agent', (e) => e.map((x) => x.innerText));
      if (last.length > n0 && !/^Please hold/.test(last[last.length - 1]) && !sawHold || (sawHold && !(await pp.$eval('#cstate', (e) => e.classList.contains('hold'))) && last.length > n0 + 1)) return { text: last[last.length - 1], sawHold }; }
    return { text: '(timeout)', sawHold }; };
  let r1 = await sayP("Hi, I'm calling about the QuickKart app. My KYC is not completed, please check it.");
  check('Agent asks to confirm the registered number (ending 6780)', /6780/.test(r1.text) && /register/i.test(r1.text), r1.text);
  let r2 = await sayP('Yes.');
  check('Hold music plays while it checks the dashboard', r2.sawHold, JSON.stringify(r2));
  check('Agent explains why KYC failed (blurry PAN) and asks to re-upload', /blur/i.test(r2.text) && /PAN/i.test(r2.text) && /upload|link/i.test(r2.text), r2.text);
  await ph.click('#hangup'); await sleep(5000);
  const rec = await p.innerText('#recent');
  check('Call shows in the owner dashboard (recent calls)', /91\*+80/.test(rec), rec.slice(0, 200));

  check('No browser errors', errs.length === 0, errs.join(' | '));
  const pass = results.filter((r) => r[0] === 'PASS').length;
  console.log(`\n${pass}/${results.length} checks passed`);
  await b.close();
  process.exit(pass === results.length ? 0 : 1);
})().catch((e) => { console.log('CRASH', e.message); console.log(`\n${results.filter((r) => r[0] === 'PASS').length}/${results.length} checks passed before the crash`); process.exit(2); });
