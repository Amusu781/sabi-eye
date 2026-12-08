/* Sabi Eye front end. Plain JS, no build step. */
(function () {
  'use strict';

  const MODES = {
    money: { label: 'Count Money', hint: 'Lay the notes flat and apart, then tap.' },
    text: { label: 'Read Text', hint: 'Hold the page about one arm away, then tap.' },
    medicine: { label: 'Read Medicine', hint: 'Show the side with the name, then tap. Turn it for the expiry date.' },
    scene: { label: 'Around Me', hint: 'Hold the phone at chest height facing forward, then tap.' }
  };
  const DEFAULTS = { detail: 'normal', rate: 1.0, startMode: 'money', language: 'en', lowVision: false, speak: true, vibrate: true };
  const KEY = 'sabi-eye-settings-v1';
  const MAX_SIDE = 1280;

  const $ = id => document.getElementById(id);
  const els = {
    shutter: $('shutter'), video: $('video'), label: $('shutterLabel'), canvas: $('canvas'),
    status: $('status'), answer: $('answerText'), answerBox: $('answer'),
    repeat: $('repeatBtn'), ask: $('askBtn'), askBox: $('askBox'), askInput: $('askInput'), askSend: $('askSend'),
    file: $('fileInput'), settingsBtn: $('settingsBtn'), dialog: $('settings'), rate: $('rate'), rateOut: $('rateOut'),
    startMode: $('startMode'), language: $('language'), lowVision: $('lowVision'), speak: $('speak'), vibrate: $('vibrate'),
    testVoice: $('testVoice'), demoBanner: $('demoBanner'), demoUnsure: $('demoUnsureBtn')
  };

  function loadSettings() {
    try { return Object.assign({}, DEFAULTS, JSON.parse(localStorage.getItem(KEY) || '{}')); }
    catch (_) { return Object.assign({}, DEFAULTS); }
  }
  function saveSettings() { try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch (_) { /* private mode */ } }

  const settings = loadSettings();
  let mode = MODES[settings.startMode] ? settings.startMode : 'money';
  let stream = null;
  let busy = false;
  let last = null; // { imageBase64, mimeType, answer }
  let demo = false;

  // ---------- speech out ----------
  function speak(text) {
    if (!settings.speak || !('speechSynthesis' in window) || !text) return;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.rate = Number(settings.rate) || 1;
    u.lang = 'en-NG';
    const voices = window.speechSynthesis.getVoices();
    const v = voices.find(x => /en[-_]NG/i.test(x.lang)) || voices.find(x => /^en/i.test(x.lang));
    if (v) u.voice = v;
    window.speechSynthesis.speak(u);
  }
  function say(text, { status = false } = {}) {
    if (status) els.status.textContent = text; else els.answer.textContent = text;
    speak(text);
  }
  function buzz(ms) { if (settings.vibrate && navigator.vibrate) navigator.vibrate(ms); }

  // ---------- modes ----------
  function setMode(m, announce) {
    mode = m;
    document.querySelectorAll('.mode').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.mode === m)));
    els.label.textContent = `${MODES[m].label}: tap anywhere to take a photo`;
    els.shutter.setAttribute('aria-label', `Take photo. Mode: ${MODES[m].label}. ${MODES[m].hint}`);
    if (announce) say(`${MODES[m].label}. ${MODES[m].hint}`, { status: true });
  }

  // ---------- camera ----------
  async function startCamera() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return false;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
      els.video.srcObject = stream;
      await els.video.play().catch(() => {});
      return true;
    } catch (_) {
      stream = null;
      return false;
    }
  }

  function grabFrame() {
    const v = els.video;
    if (!stream || !v.videoWidth) return null;
    const scale = Math.min(1, MAX_SIDE / Math.max(v.videoWidth, v.videoHeight));
    const c = els.canvas;
    c.width = Math.round(v.videoWidth * scale); c.height = Math.round(v.videoHeight * scale);
    c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.85);
  }

  function fileToDataUrl(file) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      const url = URL.createObjectURL(file);
      img.onload = () => {
        const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
        const c = els.canvas;
        c.width = Math.round(img.naturalWidth * scale); c.height = Math.round(img.naturalHeight * scale);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        resolve(c.toDataURL('image/jpeg', 0.85));
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Could not open that image.')); };
      img.src = url;
    });
  }

  // ---------- AI call ----------
  async function ask(payload) {
    const res = await fetch('/api/describe', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    const data = await res.json().catch(() => ({}));
    if (!data.spoken) throw new Error(data.error || 'No answer');
    return data;
  }

  async function run(dataUrl, extra = {}) {
    if (busy) return;
    busy = true;
    els.shutter.classList.add('busy');
    els.shutter.setAttribute('aria-busy', 'true');
    say('Looking…', { status: true });
    try {
      const imageBase64 = dataUrl.split(',')[1];
      const payload = Object.assign({ mode, detail: settings.detail, language: settings.language, imageBase64, mimeType: 'image/jpeg' }, extra);
      const data = await ask(payload);
      last = { imageBase64, mimeType: 'image/jpeg', answer: data.spoken };
      els.answer.classList.toggle('unsure', data.status === 'unsure');
      els.status.textContent = data.status === 'unsure' ? 'Not sure. Please try another photo.' : `${MODES[mode].label} answer`;
      say(data.spoken);
      if (data.status === 'unsure') buzz([80, 80, 80]);
      els.repeat.disabled = false;
      els.ask.disabled = false;
    } catch (_) {
      els.answer.classList.add('unsure');
      say('Sorry, something went wrong. Please try again.');
    } finally {
      busy = false;
      els.shutter.classList.remove('busy');
      els.shutter.removeAttribute('aria-busy');
    }
  }

  async function onShutter() {
    if (busy) return;
    const frame = grabFrame();
    if (frame) { buzz(40); return run(frame); }
    // No live camera (permission denied or not supported): fall back to the phone's camera app / gallery.
    els.file.setAttribute('capture', 'environment');
    els.file.click();
  }

  // ---------- follow-up questions ----------
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  function askFollowUp(question) {
    if (!last || !question || !question.trim()) return;
    els.askBox.hidden = true;
    run('data:image/jpeg;base64,' + last.imageBase64, { question: question.trim(), previousAnswer: last.answer });
  }
  function onAsk() {
    if (!last) return;
    if (Recognition) {
      const r = new Recognition();
      r.lang = 'en-NG'; r.interimResults = false; r.maxAlternatives = 1;
      let heard = false;
      r.onresult = e => { heard = true; const q = e.results[0][0].transcript; els.askInput.value = q; askFollowUp(q); };
      r.onerror = () => { showTypedAsk(); };
      r.onend = () => { if (!heard && els.askBox.hidden) showTypedAsk(); };
      if (window.speechSynthesis) window.speechSynthesis.cancel();
      els.status.textContent = 'Listening. Ask your question.';
      try { r.start(); } catch (_) { showTypedAsk(); }
    } else {
      showTypedAsk();
    }
  }
  function showTypedAsk() {
    els.askBox.hidden = false;
    els.status.textContent = 'Type your question.';
    els.askInput.focus();
  }

  // ---------- settings UI ----------
  function applySettings() {
    document.body.classList.toggle('low-vision', !!settings.lowVision);
    document.querySelectorAll('input[name="detail"]').forEach(r => { r.checked = r.value === settings.detail; });
    els.rate.value = settings.rate; els.rateOut.textContent = Number(settings.rate).toFixed(1) + 'x';
    els.startMode.value = settings.startMode; els.language.value = settings.language;
    els.lowVision.checked = !!settings.lowVision; els.speak.checked = !!settings.speak; els.vibrate.checked = !!settings.vibrate;
  }
  function bindSettings() {
    els.settingsBtn.addEventListener('click', () => { applySettings(); els.dialog.showModal(); });
    document.querySelectorAll('input[name="detail"]').forEach(r => r.addEventListener('change', () => { settings.detail = r.value; saveSettings(); }));
    els.rate.addEventListener('input', () => { settings.rate = Number(els.rate.value); els.rateOut.textContent = settings.rate.toFixed(1) + 'x'; saveSettings(); });
    els.startMode.addEventListener('change', () => { settings.startMode = els.startMode.value; saveSettings(); });
    els.language.addEventListener('change', () => { settings.language = els.language.value; saveSettings(); });
    els.lowVision.addEventListener('change', () => { settings.lowVision = els.lowVision.checked; document.body.classList.toggle('low-vision', settings.lowVision); saveSettings(); });
    els.speak.addEventListener('change', () => { settings.speak = els.speak.checked; saveSettings(); });
    els.vibrate.addEventListener('change', () => { settings.vibrate = els.vibrate.checked; saveSettings(); });
    els.testVoice.addEventListener('click', () => { const s = settings.speak; settings.speak = true; speak('This is how fast Sabi Eye will talk.'); settings.speak = s; });
  }

  // ---------- wire up ----------
  document.querySelectorAll('.mode').forEach(b => b.addEventListener('click', () => setMode(b.dataset.mode, true)));
  els.shutter.addEventListener('click', onShutter);
  els.repeat.addEventListener('click', () => { if (last) { const s = settings.speak; settings.speak = true; speak(last.answer); settings.speak = s; els.answerBox.focus(); } });
  els.ask.addEventListener('click', onAsk);
  els.askSend.addEventListener('click', () => askFollowUp(els.askInput.value));
  els.askInput.addEventListener('keydown', e => { if (e.key === 'Enter') askFollowUp(els.askInput.value); });
  els.file.addEventListener('change', async () => {
    const f = els.file.files && els.file.files[0];
    els.file.removeAttribute('capture');
    if (!f) return;
    try { await run(await fileToDataUrl(f)); } catch (e) { say(e.message); }
    els.file.value = '';
  });
  els.demoUnsure.addEventListener('click', () => {
    // Tiny grey placeholder image; the mock server answers "unsure" for it.
    run('data:image/jpeg;base64,' + 'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', { demoUnsure: true });
  });

  bindSettings();
  applySettings();
  setMode(mode, false);
  if ('speechSynthesis' in window) window.speechSynthesis.getVoices();

  fetch('/api/health').then(r => r.json()).then(h => {
    demo = h.mode !== 'live';
    els.demoBanner.hidden = !demo;
    els.demoUnsure.hidden = !demo;
  }).catch(() => {});

  startCamera().then(ok => {
    els.status.textContent = ok ? 'Camera ready.' : 'Camera not available here. Tapping will open your camera or photos instead.';
  });
})();
