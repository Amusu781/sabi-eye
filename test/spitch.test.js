'use strict';
// Pidgin + Yoruba: prompts, Spitch voice client, /api/speak on every host. No real network.
const test = require('node:test');
const assert = require('node:assert/strict');
const { synthesize, pickVoice, clampSpeed, mapAppRate, SPITCH_URL } = require('../lib/spitch');
const { speak, describe, healthInfo } = require('../lib/handler');
const { buildPrompt, LANGUAGE_RULES, NUMBER_RULE } = require('../lib/prompts');
const { mockAnswer, LANG_ANSWERS } = require('../lib/mock');
const { createServer } = require('../server');
const netlifySpeak = require('../netlify/functions/speak');

const MP3 = Buffer.from([0xff, 0xfb, 0x90, 0x44, 1, 2, 3, 4]);
const okAudio = () => ({ ok: true, status: 200, headers: { get: () => 'audio/mpeg' }, arrayBuffer: async () => MP3.buffer.slice(MP3.byteOffset, MP3.byteOffset + MP3.length) });

test('prompts: the photo is always read in English with digits; Yoruba rules still demand tone marks', () => {
  const yo = buildPrompt({ mode: 'money', language: 'yo' });
  assert.equal(yo.language, 'yo');
  assert.equal(yo.answerLanguage, 'en');
  assert.ok(yo.user.includes(LANGUAGE_RULES.en));
  assert.ok(!yo.user.includes(LANGUAGE_RULES.yo), 'Yoruba is made by /api/translate, not by the photo prompt');
  assert.ok(yo.user.includes(NUMBER_RULE));
  assert.match(NUMBER_RULE, /digits/);
  assert.match(NUMBER_RULE, /500 milligrams/);
  assert.match(LANGUAGE_RULES.yo, /tone mark/);
  const pcm = buildPrompt({ mode: 'medicine', language: 'pcm' });
  assert.ok(!pcm.user.includes(LANGUAGE_RULES.pcm));
  assert.equal(buildPrompt({ mode: 'text', language: 'fr' }).language, 'en');
  assert.ok(buildPrompt({ mode: 'money', language: 'pcm' }).user.includes('give no total'), 'money unsure rule kept');
});

test('mock answers: English from describe; demo translations keep the same numbers', () => {
  assert.equal(mockAnswer({ mode: 'money', detail: 'quick', language: 'yo' }).spoken, LANG_ANSWERS.yo.money.quick);
  assert.equal(mockAnswer({ mode: 'money', forceUnsure: true, language: 'pcm' }).spoken, LANG_ANSWERS.pcm.unsure);
  assert.match(mockAnswer({ mode: 'scene', language: 'yo' }).spoken, /sitting room/);
  assert.match(LANG_ANSWERS.yo.money.normal, /2,500/);
  assert.match(LANG_ANSWERS.pcm.money.quick, /2,500/);
});

test('live describe reads the photo in English even when Yoruba is chosen', async () => {
  let got;
  const out = await describe({ imageBase64: Buffer.from('fake-image-bytes-xx').toString('base64'), mimeType: 'image/jpeg', mode: 'money', language: 'yo' },
    { GEMINI_API_KEY: 'K' }, { ask: async p => { got = p; return { status: 'ok', spoken: '2,500 Naira.' }; } });
  assert.equal(out.body.language, 'yo');
  assert.equal(out.body.answerLanguage, 'en');
  assert.ok(got.user.includes(LANGUAGE_RULES.en));
  assert.ok(!got.user.includes(LANGUAGE_RULES.yo));
});

test('mock describe answers in English for Pidgin and Yoruba', async () => {
  const out = await describe({ imageBase64: Buffer.from('fake-image-bytes-xx').toString('base64'), mimeType: 'image/jpeg', mode: 'money', detail: 'quick', language: 'yo' }, { SABI_MOCK: '1' });
  assert.equal(out.body.spoken, '2,500 Naira.');
  assert.equal(out.body.answerLanguage, 'en');
});

test('voice picking and speed mapping', () => {
  assert.equal(pickVoice('yo'), 'sade');
  assert.equal(pickVoice('pcm'), 'justice');
  assert.equal(pickVoice('yo', 'male'), 'segun');
  assert.equal(pickVoice('pcm', 'female'), 'ufoma');
  assert.equal(pickVoice('yo', 'FEMI'), 'femi');
  assert.equal(pickVoice('yo', 'nonsense'), 'sade');
  assert.equal(clampSpeed(5), 1.2);
  assert.equal(clampSpeed(0.1), 0.7);
  assert.equal(clampSpeed('x'), 1);
  assert.equal(mapAppRate(1), 1);
  assert.equal(mapAppRate(0.6), 0.7);
  assert.equal(mapAppRate(1.8), 1.2);
});

test('synthesize sends the documented request with the key in a Bearer header', async () => {
  let url, init;
  const out = await synthesize({ apiKey: 'SPITCHKEY', text: 'Ẹ káàrọ̀', language: 'yo', voice: 'female', speed: 1.5,
    fetchImpl: async (u, i) => { url = u; init = i; return okAudio(); } });
  assert.equal(url, SPITCH_URL);
  assert.equal(url, 'https://api.spitch.app/v1/speech');
  assert.equal(init.method, 'POST');
  assert.equal(init.headers.Authorization, 'Bearer SPITCHKEY');
  assert.deepEqual(JSON.parse(init.body), { text: 'Ẹ káàrọ̀', voice: 'sade', language: 'yo', format: 'mp3', speed: 1.2 });
  assert.ok(!url.includes('SPITCHKEY') && !init.body.includes('SPITCHKEY'), 'key only in header');
  assert.deepEqual(out.audio, MP3);
  assert.equal(out.contentType, 'audio/mpeg');
});

test('synthesize: Pidgin retries once without language if Spitch rejects the code; other errors throw', async () => {
  const bodies = [];
  const out = await synthesize({ apiKey: 'k', text: 'Na so', language: 'pcm', fetchImpl: async (u, i) => {
    bodies.push(JSON.parse(i.body));
    return bodies.length === 1 ? { ok: false, status: 422, text: async () => 'bad language' } : okAudio();
  } });
  assert.equal(bodies.length, 2);
  assert.equal(bodies[0].language, 'pcm');
  assert.equal(bodies[1].language, undefined);
  assert.equal(bodies[1].voice, 'justice');
  assert.deepEqual(out.audio, MP3);
  await assert.rejects(synthesize({ apiKey: 'k', text: 'x', language: 'yo', fetchImpl: async () => ({ ok: false, status: 500, text: async () => '' }) }), /500/);
  await assert.rejects(synthesize({ apiKey: '', text: 'x', language: 'yo' }), /SPITCH_API_KEY/);
});

test('synthesize times out', async () => {
  const fetchImpl = (u, i) => new Promise((_, rej) => i.signal.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' }))));
  await assert.rejects(synthesize({ apiKey: 'k', text: 'x', language: 'yo', fetchImpl, timeoutMs: 20 }), /aborted/);
});

test('speak handler: validation, no key, success, graceful failure, key never in body', async () => {
  assert.equal((await speak(null, {})).status, 400);
  assert.equal((await speak({ text: '', language: 'yo' }, {})).status, 400);
  assert.equal((await speak({ text: 'hi', language: 'en' }, { SPITCH_API_KEY: 'k' })).status, 400);
  assert.equal((await speak({ text: 'x'.repeat(3001), language: 'yo' }, { SPITCH_API_KEY: 'k' })).status, 400);
  const none = await speak({ text: 'hi', language: 'yo' }, {});
  assert.equal(none.status, 503);
  assert.equal(none.body.voices, 'none');
  let args;
  const ok = await speak({ text: 'Báwo ni', language: 'yo', voice: 'male', speed: 9 }, { SPITCH_API_KEY: 'SECRETSPITCH' }, { synth: async a => { args = a; return { audio: MP3, contentType: 'audio/mpeg' }; } });
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.audio, MP3);
  assert.equal(args.apiKey, 'SECRETSPITCH');
  assert.equal(args.speed, 1.2);
  const bad = await speak({ text: 'hi', language: 'pcm' }, { SPITCH_API_KEY: 'SECRETSPITCH' }, { synth: async () => { throw Object.assign(new Error('x'), { status: 503 }); } });
  assert.equal(bad.status, 502);
  assert.ok(!JSON.stringify(bad.body).includes('SECRETSPITCH'));
});

test('health reports voices without exposing the Spitch key', () => {
  const h = healthInfo({ SPITCH_API_KEY: 'SECRETSPITCH' });
  assert.equal(h.voices, 'spitch');
  assert.ok(!JSON.stringify(h).includes('SECRETSPITCH'));
  assert.equal(healthInfo({}).voices, 'none');
});

test('front end never references the Spitch key or calls Spitch directly', () => {
  const fs = require('fs');
  const path = require('path');
  for (const f of ['app.js', 'index.html']) {
    const src = fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
    assert.ok(!/SPITCH_API_KEY|api\.spitch\.app/.test(src), `${f} must only call /api/speak`);
  }
});

test('HTTP server /api/speak: 503 without key, rejects GET', async () => {
  const srv = createServer({});
  await new Promise(r => srv.listen(0, r));
  const u = p => `http://127.0.0.1:${srv.address().port}${p}`;
  try {
    assert.equal((await fetch(u('/api/speak'))).status, 405);
    const r = await fetch(u('/api/speak'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: 'Báwo ni', language: 'yo' }) });
    assert.equal(r.status, 503);
    assert.equal((await fetch(u('/api/health')).then(x => x.json())).voices, 'none');
  } finally { srv.close(); }
});

test('Netlify speak function returns base64 MP3 with isBase64Encoded', async () => {
  const realFetch = global.fetch;
  const prev = process.env.SPITCH_API_KEY;
  process.env.SPITCH_API_KEY = 'netlify-test-key';
  let auth;
  global.fetch = async (u, i) => { auth = i.headers.Authorization; return okAudio(); };
  try {
    assert.equal((await netlifySpeak.handler({ httpMethod: 'GET' })).statusCode, 405);
    assert.equal((await netlifySpeak.handler({ httpMethod: 'POST', body: '{bad' })).statusCode, 400);
    const r = await netlifySpeak.handler({ httpMethod: 'POST', body: JSON.stringify({ text: 'Na so', language: 'pcm' }) });
    assert.equal(r.statusCode, 200);
    assert.equal(r.isBase64Encoded, true);
    assert.equal(r.headers['Content-Type'], 'audio/mpeg');
    assert.deepEqual(Buffer.from(r.body, 'base64'), MP3);
    assert.equal(auth, 'Bearer netlify-test-key');
    assert.ok(!r.body.includes('netlify-test-key'));
  } finally {
    global.fetch = realFetch;
    if (prev === undefined) delete process.env.SPITCH_API_KEY; else process.env.SPITCH_API_KEY = prev;
  }
});
