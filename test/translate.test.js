'use strict';
// English answer -> Yoruba / Pidgin translation: engines, number checks, fallbacks, every host. No real network.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const {
  translateAnswer, spitchTranslate, checkTranslation, numbersKept, hasYorubaMarks, spellUnits, translateEngines, SPITCH_TRANSLATE_URL
} = require('../lib/translate');
const { translate, healthInfo } = require('../lib/handler');
const { ANSWERS, LANG_ANSWERS } = require('../lib/mock');
const { createServer } = require('../server');
const netlifyTranslate = require('../netlify/functions/translate');

const EN = 'Paracetamol 500 milligrams. Take 2 tablets every 6 hours. Expires March 2025. Warning, this medicine has expired.';
const YO_GOOD = 'Paracetamol 500 milligrams. Mu oògùn 2 ní gbogbo wákàtí 6. Ó parí ní March 2025. Ìkìlọ̀: oògùn yìí ti parí.';
const YO_BAD_NUMBERS = 'Paracetamol lẹ́tàlẹ́tà márùndínlọ́gọ́fùn miligiramu. Ọjọ́ orí rẹ̀ jẹ́ ọjọ́ kẹta oṣù kẹta.';
const PCM_GOOD = 'Na Paracetamol 500 milligrams. Take 2 tablets every 6 hours. E don expire since March 2025, abeg no take am.';
const json = obj => ({ ok: true, status: 200, json: async () => obj, text: async () => JSON.stringify(obj) });
const httpErr = status => ({ ok: false, status, json: async () => ({}), text: async () => 'busy' });

test('spellUnits spells short units and Naira signs', () => {
  assert.equal(spellUnits('Paracetamol 500mg, 5 ml, ₦2,500'), 'Paracetamol 500 milligrams, 5 millilitres, 2,500 Naira');
  assert.equal(spellUnits('N1000 total'), '1000 Naira total');
});

test('numbersKept: every number must survive, commas ignored, counts respected', () => {
  assert.ok(numbersKept(EN, YO_GOOD));
  assert.ok(!numbersKept(EN, YO_BAD_NUMBERS));
  assert.ok(numbersKept('Total 2,500 Naira', 'Àpapọ̀ jẹ́ 2500 Naira'));
  assert.ok(!numbersKept('2 notes of 1,000 and 2 of 500', '2 notes of 1,000 and of 500'));
  assert.ok(numbersKept('No numbers here', 'Kò sí nọ́mbà'));
});

test('Yoruba must carry tone marks', () => {
  assert.ok(hasYorubaMarks(YO_GOOD));
  assert.ok(!hasYorubaMarks('Mo ri owo meji'));
  assert.equal(checkTranslation(EN, YO_BAD_NUMBERS, 'yo'), 'numbers changed');
  assert.equal(checkTranslation('2 notes', 'Mo ri owo 2', 'yo'), 'no tone marks');
  assert.equal(checkTranslation(EN, PCM_GOOD, 'pcm'), null);
  assert.equal(checkTranslation(EN, '', 'pcm'), 'empty');
});

test('spitchTranslate sends the documented request with a Bearer key and reads "text"', async () => {
  let url, init;
  const out = await spitchTranslate({ apiKey: 'SPKEY', text: EN, target: 'yo', fetchImpl: async (u, i) => { url = u; init = i; return json({ request_id: 'r1', text: YO_GOOD }); } });
  assert.equal(url, SPITCH_TRANSLATE_URL);
  assert.equal(url, 'https://api.spitch.app/v1/translate');
  assert.equal(init.method, 'POST');
  assert.equal(init.headers.Authorization, 'Bearer SPKEY');
  assert.deepEqual(JSON.parse(init.body), { text: EN, source: 'en', target: 'yo' });
  assert.equal(out, YO_GOOD);
  await assert.rejects(spitchTranslate({ apiKey: 'K', text: EN, target: 'yo', fetchImpl: async () => httpErr(503) }), e => e.status === 503);
  await assert.rejects(spitchTranslate({ apiKey: 'K', text: EN, target: 'yo', fetchImpl: async () => json({ request_id: 'r' }) }), e => e.code === 'EMPTY');
});

test('Yoruba: Spitch first; a number-changing Spitch answer falls back to Gemini lite', async () => {
  const env = { SPITCH_API_KEY: 'S', GEMINI_API_KEY: 'G' };
  let geminiCalls = 0;
  const good = await translateAnswer({ text: EN, target: 'yo', env, deps: { fetchImpl: async () => json({ text: YO_GOOD }), ask: async () => { geminiCalls++; return { spoken: 'x' }; } } });
  assert.equal(good.engine, 'spitch');
  assert.equal(good.text, YO_GOOD);
  assert.equal(geminiCalls, 0);

  let prompt;
  const fb = await translateAnswer({ text: EN, target: 'yo', env, deps: {
    fetchImpl: async () => json({ text: YO_BAD_NUMBERS }),
    ask: async p => { prompt = p; return { status: 'ok', spoken: YO_GOOD }; }
  } });
  assert.equal(fb.engine, 'gemini');
  assert.equal(prompt.model, 'gemini-3.5-flash-lite');
  assert.equal(prompt.imageBase64, undefined, 'text-only translation');
  assert.match(prompt.user, /digits/);
  assert.match(prompt.user, /tone mark/);
  assert.ok(prompt.user.includes(EN));
});

test('Pidgin: Gemini lite first, Spitch as last try; unit spelling applied before translating', async () => {
  let sent;
  const out = await translateAnswer({ text: 'Paracetamol 500mg. Take 2 tablets every 6 hours.', target: 'pcm', env: { SPITCH_API_KEY: 'S', GEMINI_API_KEY: 'G' },
    deps: { ask: async p => { sent = p.user; return { spoken: 'Na Paracetamol 500 milligrams. Take 2 tablets every 6 hours.' }; }, fetchImpl: async () => { throw new Error('should not call Spitch'); } } });
  assert.equal(out.engine, 'gemini');
  assert.ok(sent.includes('500 milligrams'));
  assert.match(sent, /Nigerian Pidgin/);
  const last = await translateAnswer({ text: EN, target: 'pcm', env: { SPITCH_API_KEY: 'S', GEMINI_API_KEY: 'G' },
    deps: { ask: async () => { throw Object.assign(new Error('busy'), { status: 503 }); }, fetchImpl: async () => json({ text: PCM_GOOD }) } });
  assert.equal(last.engine, 'spitch');
});

test('all engines fail or change numbers -> FAILED with the English kept', async () => {
  await assert.rejects(
    translateAnswer({ text: EN, target: 'yo', env: { SPITCH_API_KEY: 'S', GEMINI_API_KEY: 'G' },
      deps: { fetchImpl: async () => httpErr(500), ask: async () => ({ spoken: YO_BAD_NUMBERS }) } }),
    e => e.code === 'FAILED' && e.english === EN && e.tried.length === 2);
  await assert.rejects(translateAnswer({ text: EN, target: 'yo', env: {} }), e => e.code === 'NO_ENGINE');
});

test('translate handler: validation, demo translations, honest failure, keys never in the body', async () => {
  assert.equal((await translate(null, {})).status, 400);
  assert.equal((await translate({ text: '', language: 'yo' }, {})).status, 400);
  assert.equal((await translate({ text: 'hi', language: 'fr' }, {})).status, 400);
  assert.equal((await translate({ text: 'x'.repeat(3001), language: 'yo' }, {})).status, 400);

  const demo = await translate({ text: ANSWERS.money.quick, language: 'yo' }, { SABI_MOCK: '1' });
  assert.equal(demo.status, 200);
  assert.equal(demo.body.text, LANG_ANSWERS.yo.money.quick);
  assert.equal(demo.body.english, ANSWERS.money.quick);
  const demoMiss = await translate({ text: 'Something else', language: 'pcm' }, {});
  assert.equal(demoMiss.status, 502);
  assert.equal(demoMiss.body.english, 'Something else');

  const env = { SPITCH_API_KEY: 'SECRET-SPITCH', GEMINI_API_KEY: 'SECRET-GEMINI' };
  const ok = await translate({ text: EN, language: 'yo' }, env, { fetchImpl: async () => json({ text: YO_GOOD }) });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.engine, 'spitch');
  assert.equal(ok.body.english, EN);
  const bad = await translate({ text: EN, language: 'yo' }, env, { fetchImpl: async () => httpErr(503), ask: async () => ({ spoken: YO_BAD_NUMBERS }) });
  assert.equal(bad.status, 502);
  assert.equal(bad.body.english, EN);
  for (const r of [ok, bad]) assert.ok(!JSON.stringify(r.body).includes('SECRET'));
});

test('demo translations keep every number of the English sample answers', () => {
  for (const lang of ['yo', 'pcm']) for (const d of ['quick', 'normal']) {
    assert.equal(checkTranslation(ANSWERS.money[d], LANG_ANSWERS[lang].money[d], lang), null, `${lang} ${d}`);
  }
});

test('health reports the translation engines without exposing keys', () => {
  assert.equal(translateEngines({ SABI_MOCK: '1', GEMINI_API_KEY: 'G' }), 'mock');
  assert.equal(translateEngines({ GEMINI_API_KEY: 'G' }), 'gemini');
  assert.equal(translateEngines({ GEMINI_API_KEY: 'G', SPITCH_API_KEY: 'S' }), 'spitch+gemini');
  const h = healthInfo({ GEMINI_API_KEY: 'SECRET-G', SPITCH_API_KEY: 'SECRET-S' });
  assert.equal(h.translate, 'spitch+gemini');
  assert.ok(!JSON.stringify(h).includes('SECRET'));
});

test('Netlify translate function: GET rejected, bad JSON, demo answer', async () => {
  assert.equal((await netlifyTranslate.handler({ httpMethod: 'GET' })).statusCode, 405);
  assert.equal((await netlifyTranslate.handler({ httpMethod: 'POST', body: '{nope' })).statusCode, 400);
  const prev = process.env.SABI_MOCK; process.env.SABI_MOCK = '1';
  try {
    const r = await netlifyTranslate.handler({ httpMethod: 'POST', body: JSON.stringify({ text: ANSWERS.money.normal, language: 'pcm' }) });
    assert.equal(r.statusCode, 200);
    assert.equal(JSON.parse(r.body).text, LANG_ANSWERS.pcm.money.normal);
  } finally { if (prev === undefined) delete process.env.SABI_MOCK; else process.env.SABI_MOCK = prev; }
});

test('HTTP server /api/translate works in demo mode and rejects GET', async () => {
  const srv = createServer({ SABI_MOCK: '1' });
  await new Promise(r => srv.listen(0, r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    assert.equal((await fetch(base + '/api/translate')).status, 405);
    const r = await fetch(base + '/api/translate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: ANSWERS.money.quick, language: 'yo' }) });
    assert.equal(r.status, 200);
    assert.equal((await r.json()).text, LANG_ANSWERS.yo.money.quick);
  } finally { srv.close(); }
});

test('front end calls /api/translate, keeps an English backup and never calls Spitch or Gemini directly', () => {
  const app = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
  const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  assert.match(app, /\/api\/translate/);
  assert.match(html, /id="answerEnglish"/);
  assert.ok(!/spitch\.app|generativelanguage/.test(app));
});
