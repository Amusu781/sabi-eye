// Render check: launches headless Chromium with a fake camera, opens Sabi Eye in mock mode,
// taps the shutter in each mode, and saves phone-sized screenshots. Dev tool, not shipped to users.
// Usage: CHROME=/path/to/chrome node scripts/render-check.js
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const { createServer } = require('../server');

const CHROME = process.env.CHROME || 'chromium';
const OUT = path.join(__dirname, '..', 'docs', 'screenshots');
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const srv = createServer({ SABI_MOCK: '1' });
  await new Promise(r => srv.listen(0, r));
  const appUrl = `http://127.0.0.1:${srv.address().port}/`;
  const port = 9300 + Math.floor(Math.random() * 500);
  const chrome = spawn(CHROME, ['--headless=new', '--no-sandbox', '--disable-gpu', `--remote-debugging-port=${port}`,
    '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--user-data-dir=/tmp/sabi-eye-chrome-' + port, 'about:blank'], { stdio: 'ignore' });
  let ws, id = 0; const pending = new Map(); const errors = [];
  try {
    let target;
    for (let i = 0; i < 50 && !target; i++) {
      await sleep(200);
      try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(t => t.type === 'page'); } catch (_) {}
    }
    if (!target) throw new Error('chrome did not start');
    ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise(r => ws.addEventListener('open', r));
    ws.addEventListener('message', ev => {
      const m = JSON.parse(ev.data);
      if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
      if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.text + ' ' + (m.params.exceptionDetails.exception || {}).description);
      if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map(a => a.value || a.description).join(' '));
    });
    const cmd = (method, params = {}) => new Promise(r => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
    const evalJs = async expr => (await cmd('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })).result.result.value;
    const shot = async name => { const r = await cmd('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(OUT, name), Buffer.from(r.result.data, 'base64')); };

    await cmd('Runtime.enable'); await cmd('Page.enable');
    await cmd('Browser.grantPermissions', { permissions: ['videoCapture'], origin: appUrl.replace(/\/$/, '') }).catch(() => {});
    await cmd('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await cmd('Page.navigate', { url: appUrl });
    await sleep(2500);

    const results = {};
    results.title = await evalJs('document.title');
    results.cameraStatus = await evalJs('document.getElementById("status").textContent');
    results.demoBanner = await evalJs('!document.getElementById("demoBanner").hidden');
    results.overflowX = await evalJs('document.documentElement.scrollWidth > window.innerWidth');
    results.shutterLabel = await evalJs('document.getElementById("shutter").getAttribute("aria-label")');
    await shot('01-home-count-money.png');

    for (const mode of ['money', 'text', 'medicine', 'scene']) {
      await evalJs(`document.querySelector('.mode[data-mode="${mode}"]').click()`);
      await sleep(200);
      await evalJs('document.getElementById("shutter").click()');
      await sleep(1200);
      results[mode] = await evalJs('document.getElementById("answerText").textContent');
    }
    await shot('02-around-me-answer.png');

    await evalJs('document.querySelector(\'.mode[data-mode="money"]\').click()');
    await evalJs('document.getElementById("demoUnsureBtn").click()');
    await sleep(1200);
    results.unsure = await evalJs('document.getElementById("answerText").textContent');
    results.unsureClass = await evalJs('document.getElementById("answerText").classList.contains("unsure")');
    await shot('03-money-unsure.png');

    // Settings: switch to Full + low vision, check persistence in localStorage
    await evalJs('document.getElementById("settingsBtn").click()');
    await sleep(300);
    await evalJs('document.querySelector(\'input[name="detail"][value="full"]\').click(); const lv=document.getElementById("lowVision"); lv.click();');
    await sleep(200);
    await shot('04-settings.png');
    await evalJs('document.querySelector("#settings button[value=close]").click()');
    results.saved = await evalJs('localStorage.getItem("sabi-eye-settings-v1")');
    await evalJs('document.querySelector(\'.mode[data-mode="medicine"]\').click()');
    await evalJs('document.getElementById("shutter").click()');
    await sleep(1200);
    results.medicineFull = await evalJs('document.getElementById("answerText").textContent');
    results.overflowXLowVision = await evalJs('document.documentElement.scrollWidth > window.innerWidth');
    await shot('05-low-vision-medicine-full.png');

    // Language: Yoruba and Pidgin are selectable. The photo is read in English, then /api/translate
    // gives the demo translation (Count Money quick/normal only) with the English shown underneath.
    await evalJs('document.querySelector(\'input[name="detail"][value="normal"]\').click()');
    results.languageOptionsEnabled = await evalJs('[...document.querySelectorAll("#language option")].filter(o => !o.disabled).map(o => o.value)');
    for (const lang of ['yo', 'pcm']) {
      await evalJs(`(() => { const s = document.getElementById('language'); s.value = '${lang}'; s.dispatchEvent(new Event('change')); })()`);
      results['voiceRowShown_' + lang] = await evalJs('!document.getElementById("voiceRow").hidden');
      await evalJs('document.querySelector(\'.mode[data-mode="money"]\').click()');
      await evalJs('document.getElementById("shutter").click()');
      await sleep(1200);
      results['money_' + lang] = await evalJs('document.getElementById("answerText").textContent');
      results['english_' + lang] = await evalJs('document.getElementById("answerEnglish").hidden ? null : document.getElementById("answerEnglish").textContent');
      if (lang === 'yo') await shot('06-yoruba-money-with-english.png');
    }
    // Translation unavailable (demo has no translation for Read Text): English answer + honest status.
    await evalJs('document.querySelector(\'.mode[data-mode="text"]\').click()');
    await evalJs('document.getElementById("shutter").click()');
    await sleep(1500);
    results.fallback_text = await evalJs('document.getElementById("answerText").textContent');
    results.fallback_status = await evalJs('document.getElementById("status").textContent');
    results.fallback_englishHidden = await evalJs('document.getElementById("answerEnglish").hidden');
    results.htmlLang = await evalJs('document.documentElement.lang');
    await evalJs(`(() => { const s = document.getElementById('language'); s.value = 'en'; s.dispatchEvent(new Event('change')); })()`);
    results.voiceRowHiddenEn = await evalJs('document.getElementById("voiceRow").hidden');

    results.errors = errors;
    console.log(JSON.stringify(results, null, 2));
  } finally {
    try { ws && ws.close(); } catch (_) {}
    chrome.kill('SIGKILL');
    srv.close();
  }
}
main().catch(e => { console.error(e); process.exit(1); });
