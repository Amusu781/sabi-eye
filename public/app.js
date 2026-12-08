/* Sabi Eye front end. Plain JS, no build step. */
(function () {
  'use strict';

  const MODES = {
    money: { label: 'Count Money', hint: 'Lay the notes flat and apart, then tap.' },
    text: { label: 'Read Text', hint: 'Hold the page about one arm away, then tap.' },
    medicine: { label: 'Read Medicine', hint: 'Show the side with the name, then tap. Turn it for the expiry date.' },
    scene: { label: 'Around Me', hint: 'Hold the phone at chest height facing forward, then tap.' }
  };
  const DEFAULTS = { detail: 'normal', rate: 1.0, startMode: 'money', language: 'en', voice: 'female', lowVision: false, speak: true, vibrate: true };
  const SPITCH_LANGS = ['yo', 'pcm'];
  const SPEECH_LANG = { en: 'en-NG', pcm: 'en-NG', yo: 'yo-NG' };
  const KEY = 'sabi-eye-settings-v1';
  const TEST_PHRASE = {
    en: 'This is how fast Sabi Eye will talk.',
    pcm: 'Na so Sabi Eye go take talk.',
    yo: 'Báyìí ni Sabi Eye yóò ṣe máa sọ̀rọ̀.'
  };
  const MAX_SIDE = 1280;

  const $ = id => document.getElementById(id);
  const els = {
    shutter: $('shutter'), video: $('video'), label: $('shutterLabel'), canvas: $('canvas'),
    status: $('status'), answer: $('answerText'), answerEnglish: $('answerEnglish'), answerBox: $('answer'),
    repeat: $('repeatBtn'), ask: $('askBtn'), askBox: $('askBox'), askInput: $('askInput'), askSend: $('askSend'),
    file: $('fileInput'), settingsBtn: $('settingsBtn'), dialog: $('settings'), rate: $('rate'), rateOut: $('rateOut'),
    startMode: $('startMode'), language: $('language'), voice: $('voice'), lowVision: $('lowVision'), speak: $('speak'), vibrate: $('vibrate'),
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
  let last = null; // { imageBase64, mimeType, answer (English facts), spoken (what was said), spokenLang }
  let demo = false;
  let voicesAvailable = false; // true when the server has Spitch (Nigerian Yoruba/Pidgin voices)
  let audioEl = null;
  let speakSeq = 0;

  // ---------- speech out ----------
  // App speed slider is 0.6x-1.8x; Spitch accepts 0.7-1.2 (same mapping as lib/spitch.js mapAppRate).
  function spitchSpeed(rate) {
    const r = Number(rate) || 1;
    const v = r <= 1 ? 0.7 + (Math.max(r, 0.6) - 0.6) / 0.4 * 0.3 : 1 + (Math.min(r, 1.8) - 1) / 0.8 * 0.2;
    return Math.round(Math.min(1.2, Math.max(0.7, v)) * 100) / 100;
  }
  function stopSpeaking() {
    speakSeq++;
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    if (audioEl) { try { audioEl.pause(); } catch (_) {} audioEl = null; }
  }
  function speakWithPhone(text, lang) {
    if (!('speechSynthesis' in window)) return;
    const u = new SpeechSynthesisUtterance(text);
    u.rate = Number(settings.rate) || 1;
    u.lang = SPEECH_LANG[lang] || 'en-NG';
    const voices = window.speechSynthesis.getVoices();
    const want = lang === 'yo' ? /^yo/i : /en[-_]NG/i;
    const v = voices.find(x => want.test(x.lang)) || voices.find(x => /en[-_]NG/i.test(x.lang)) || voices.find(x => /^en/i.test(x.lang));
    if (v) u.voice = v;
    window.speechSynthesis.speak(u);
  }
  function announce(msg) { els.status.textContent = msg; }
  async function speakWithSpitch(text, lang, seq) {
    const res = await fetch('/api/speak', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, language: lang, voice: settings.voice, speed: spitchSpeed(settings.rate) })
    });
    if (!res.ok) throw new Error('voice failed');
    const blob = await res.blob();
    if (seq !== speakSeq) return; // a newer answer started
    const url = URL.createObjectURL(blob);
    const a = new Audio(url);
    audioEl = a;
    a.onended = () => URL.revokeObjectURL(url);
    await a.play();
  }
  function speak(text, { force = false, lang = settings.language } = {}) {
    if ((!settings.speak && !force) || !text) return;
    stopSpeaking();
    if (SPITCH_LANGS.includes(lang) && voicesAvailable) {
      const seq = speakSeq;
      speakWithSpitch(text, lang, seq).catch(() => {
        if (seq !== speakSeq) return;
        announce('The Nigerian voice is not available right now. Using the phone voice; the answer is also on screen.');
        speakWithPhone(text, lang);
      });
      return;
    }
    speakWithPhone(text, lang);
  }
  // App messages (status lines, errors) are English UI text, so they always use the phone voice;
  // only AI answers go to the Nigerian Spitch voice.
  function say(text, { status = false, ui = status } = {}) {
    if (status) els.status.textContent = text; else els.answer.textContent = text;
    if (ui) { if (settings.speak && text) { stopSpeaking(); speakWithPhone(text, 'en'); } return; }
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

  // Pidgin / Yoruba: the photo is read in English first, then only the answer text is translated.
  // Every number is checked on the server; if translation fails, the English answer is used.
  async function translateAnswer(text, language) {
    const res = await fetch('/api/translate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, language }) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.text) throw new Error(data.error || 'translation failed');
    return data;
  }
  function showEnglishBackup(english) {
    if (!els.answerEnglish) return;
    els.answerEnglish.hidden = !english;
    els.answerEnglish.textContent = english ? `In English: ${english}` : '';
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
      const english = data.spoken;
      let shown = english, shownLang = 'en', translateFailed = false;
      showEnglishBackup('');
      if (SPITCH_LANGS.includes(settings.language)) {
        els.status.textContent = 'Translating…';
        try {
          const t = await translateAnswer(english, settings.language);
          shown = t.text; shownLang = settings.language;
          showEnglishBackup(t.english || english);
        } catch (_) { translateFailed = true; }
      }
      last = { imageBase64, mimeType: 'image/jpeg', answer: english, spoken: shown, spokenLang: shownLang };
      els.answer.classList.toggle('unsure', data.status === 'unsure');
      els.answer.lang = shownLang === 'yo' ? 'yo' : 'en';
      const base = data.status === 'unsure' ? 'Not sure. Please try another photo.' : `${MODES[mode].label} answer`;
      els.status.textContent = translateFailed ? `${base.replace(/\.$/, "")}. Translation is not available right now, so the answer is in English.` : base;
      els.answer.textContent = shown;
      if (translateFailed) {
        if (settings.speak) { stopSpeaking(); speakWithPhone(`Translation is not available right now, so here is the answer in English. ${english}`, 'en'); }
      } else {
        speak(shown, { lang: shownLang });
      }
      if (data.status === 'unsure') buzz([80, 80, 80]);
      els.repeat.disabled = false;
      els.ask.disabled = false;
    } catch (_) {
      els.answer.classList.add('unsure');
      say('Sorry, something went wrong. Please try again.', { ui: true });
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
      r.lang = SPEECH_LANG[settings.language] || 'en-NG'; r.interimResults = false; r.maxAlternatives = 1;
      let heard = false;
      r.onresult = e => { heard = true; const q = e.results[0][0].transcript; els.askInput.value = q; askFollowUp(q); };
      r.onerror = () => { showTypedAsk(); };
      r.onend = () => { if (!heard && els.askBox.hidden) showTypedAsk(); };
      stopSpeaking();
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
  function updateVoiceRow() {
    const row = document.getElementById('voiceRow');
    if (row) row.hidden = !SPITCH_LANGS.includes(settings.language);
  }
  function applySettings() {
    document.body.classList.toggle('low-vision', !!settings.lowVision);
    document.querySelectorAll('input[name="detail"]').forEach(r => { r.checked = r.value === settings.detail; });
    els.rate.value = settings.rate; els.rateOut.textContent = Number(settings.rate).toFixed(1) + 'x';
    els.startMode.value = settings.startMode; els.language.value = settings.language; els.voice.value = settings.voice;
    updateVoiceRow();
    els.lowVision.checked = !!settings.lowVision; els.speak.checked = !!settings.speak; els.vibrate.checked = !!settings.vibrate;
  }
  function bindSettings() {
    els.settingsBtn.addEventListener('click', () => { applySettings(); els.dialog.showModal(); });
    document.querySelectorAll('input[name="detail"]').forEach(r => r.addEventListener('change', () => { settings.detail = r.value; saveSettings(); }));
    els.rate.addEventListener('input', () => { settings.rate = Number(els.rate.value); els.rateOut.textContent = settings.rate.toFixed(1) + 'x'; saveSettings(); });
    els.startMode.addEventListener('change', () => { settings.startMode = els.startMode.value; saveSettings(); });
    els.language.addEventListener('change', () => {
      settings.language = els.language.value; saveSettings(); updateVoiceRow();
      document.documentElement.lang = settings.language === 'yo' ? 'yo' : 'en';
      if (SPITCH_LANGS.includes(settings.language) && !voicesAvailable) {
        announce('Nigerian voices are not switched on yet, so answers will be shown on screen and read with the phone voice.');
      }
    });
    els.voice.addEventListener('change', () => { settings.voice = els.voice.value; saveSettings(); });
    els.lowVision.addEventListener('change', () => { settings.lowVision = els.lowVision.checked; document.body.classList.toggle('low-vision', settings.lowVision); saveSettings(); });
    els.speak.addEventListener('change', () => { settings.speak = els.speak.checked; saveSettings(); });
    els.vibrate.addEventListener('change', () => { settings.vibrate = els.vibrate.checked; saveSettings(); });
    els.testVoice.addEventListener('click', () => speak(TEST_PHRASE[settings.language] || TEST_PHRASE.en, { force: true }));
  }

  // ---------- wire up ----------
  document.querySelectorAll('.mode').forEach(b => b.addEventListener('click', () => setMode(b.dataset.mode, true)));
  els.shutter.addEventListener('click', onShutter);
  els.repeat.addEventListener('click', () => { if (last) { speak(last.spoken || last.answer, { force: true, lang: last.spokenLang || 'en' }); els.answerBox.focus(); } });
  els.ask.addEventListener('click', onAsk);
  els.askSend.addEventListener('click', () => askFollowUp(els.askInput.value));
  els.askInput.addEventListener('keydown', e => { if (e.key === 'Enter') askFollowUp(els.askInput.value); });
  els.file.addEventListener('change', async () => {
    const f = els.file.files && els.file.files[0];
    els.file.removeAttribute('capture');
    if (!f) return;
    try { await run(await fileToDataUrl(f)); } catch (e) { say(e.message, { ui: true }); }
    els.file.value = '';
  });
  els.demoUnsure.addEventListener('click', () => {
    // Tiny grey placeholder image; the mock server answers "unsure" for it.
    run('data:image/jpeg;base64,' + 'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', { demoUnsure: true });
  });

  bindSettings();
  applySettings();
  document.documentElement.lang = settings.language === 'yo' ? 'yo' : 'en';
  setMode(mode, false);
  if ('speechSynthesis' in window) window.speechSynthesis.getVoices();

  fetch('/api/health').then(r => r.json()).then(h => {
    demo = h.mode !== 'live';
    voicesAvailable = h.voices === 'spitch';
    els.demoBanner.hidden = !demo;
    els.demoUnsure.hidden = !demo;
  }).catch(() => {});

  startCamera().then(ok => {
    els.status.textContent = ok ? 'Camera ready.' : 'Camera not available here. Tapping will open your camera or photos instead.';
  });
})();
