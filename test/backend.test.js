'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { describe, validate, healthInfo } = require('../lib/handler');
const { askGemini, parseReply } = require('../lib/gemini');
const { ANSWERS, UNSURE } = require('../lib/mock');
const { createServer, rateLimited } = require('../server');

const IMG = Buffer.from('fake-jpeg-bytes-for-testing-only').toString('base64');
const base = { imageBase64: IMG, mimeType: 'image/jpeg' };

test('validate rejects bad input', () => {
  assert.ok(validate(null));
  assert.ok(validate({}));
  assert.ok(validate({ imageBase64: 'data:image/jpeg;base64,' + IMG, mimeType: 'image/jpeg' }));
  assert.ok(validate({ ...base, mimeType: 'text/html' }));
  assert.ok(validate({ ...base, imageBase64: 'A'.repeat(9 * 1024 * 1024) }));
  assert.equal(validate(base), null);
});

test('mock mode when no key: canned answer by mode and detail', async () => {
  const out = await describe({ ...base, mode: 'money', detail: 'quick' }, {});
  assert.equal(out.status, 200);
  assert.equal(out.body.source, 'mock');
  assert.equal(out.body.spoken, ANSWERS.money.quick);
  const full = await describe({ ...base, mode: 'medicine', detail: 'full' }, {});
  assert.equal(full.body.spoken, ANSWERS.medicine.full);
});

test('mock unsure demo', async () => {
  const out = await describe({ ...base, mode: 'money', demoUnsure: true }, {});
  assert.equal(out.body.status, 'unsure');
  assert.equal(out.body.spoken, UNSURE);
});

test('SABI_MOCK=1 forces mock even with a key', async () => {
  let called = false;
  const out = await describe(base, { GEMINI_API_KEY: 'k', SABI_MOCK: '1' }, { ask: async () => { called = true; } });
  assert.equal(out.body.source, 'mock');
  assert.equal(called, false);
});

test('live mode passes key, model, prompt and image to Gemini', async () => {
  let got;
  const out = await describe({ ...base, mode: 'text', detail: 'full' }, { GEMINI_API_KEY: 'secret', GEMINI_MODEL: 'm1' }, {
    ask: async args => { got = args; return { status: 'ok', spoken: 'Hello' }; }
  });
  assert.equal(out.status, 200);
  assert.equal(out.body.source, 'gemini');
  assert.equal(out.body.spoken, 'Hello');
  assert.equal(got.apiKey, 'secret');
  assert.equal(got.model, 'm1');
  assert.equal(got.imageBase64, IMG);
  assert.match(got.user, /read every word/);
  assert.ok(!JSON.stringify(out.body).includes('secret'), 'key must not leak to client');
});

test('upstream failure returns a spoken, honest error', async () => {
  const out = await describe(base, { GEMINI_API_KEY: 'k' }, { ask: async () => { throw Object.assign(new Error('x'), { status: 429 }); } });
  assert.equal(out.status, 502);
  assert.equal(out.body.status, 'unsure');
  assert.match(out.body.spoken, /busy/);
});

test('askGemini builds the right request and parses JSON reply', async () => {
  let url, init;
  const fetchImpl = async (u, i) => {
    url = u; init = i;
    return { ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: '{"status":"unsure","spoken":"Too blurry."}' }] } }] }) };
  };
  const r = await askGemini({ apiKey: 'KEY', model: 'gemini-x', system: 'S', user: 'U', imageBase64: IMG, mimeType: 'image/jpeg', fetchImpl });
  assert.deepEqual(r, { status: 'unsure', spoken: 'Too blurry.' });
  assert.match(url, /models\/gemini-x:generateContent$/);
  assert.equal(init.headers['x-goog-api-key'], 'KEY');
  assert.ok(!url.includes('KEY'), 'key must be in header, not URL');
  const body = JSON.parse(init.body);
  assert.equal(body.contents[0].parts[0].inlineData.data, IMG);
  assert.equal(body.generationConfig.responseMimeType, 'application/json');
});

test('askGemini throws on HTTP error and without key', async () => {
  await assert.rejects(askGemini({ apiKey: '', system: '', user: '', imageBase64: IMG, mimeType: 'image/jpeg' }), /GEMINI_API_KEY/);
  const fetchImpl = async () => ({ ok: false, status: 400, text: async () => 'bad' });
  await assert.rejects(askGemini({ apiKey: 'k', system: '', user: '', imageBase64: IMG, mimeType: 'image/jpeg', fetchImpl }), /400/);
});

test('parseReply handles fenced JSON, plain text and empty', () => {
  assert.deepEqual(parseReply('```json\n{"status":"ok","spoken":"Hi"}\n```'), { status: 'ok', spoken: 'Hi' });
  assert.deepEqual(parseReply('Just text'), { status: 'ok', spoken: 'Just text' });
  assert.equal(parseReply('').status, 'unsure');
});

test('healthInfo reports mode without exposing the key', () => {
  assert.deepEqual(healthInfo({}), { ok: true, mode: 'mock', model: null, voices: 'none', translate: 'mock' });
  const h = healthInfo({ GEMINI_API_KEY: 'abc' });
  assert.equal(h.mode, 'live');
  assert.ok(!JSON.stringify(h).includes('abc'));
});

test('rate limiter allows 30 then blocks', () => {
  const ip = 'test-ip-' + Math.random();
  for (let i = 0; i < 30; i++) assert.equal(rateLimited(ip, 1000), false);
  assert.equal(rateLimited(ip, 1000), true);
});

test('HTTP server: health, describe, static, traversal', async () => {
  const srv = createServer({});
  await new Promise(r => srv.listen(0, r));
  const { port } = srv.address();
  const u = p => `http://127.0.0.1:${port}${p}`;
  try {
    const h = await (await fetch(u('/api/health'))).json();
    assert.equal(h.mode, 'mock');
    const d = await fetch(u('/api/describe'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...base, mode: 'scene', detail: 'quick' }) });
    assert.equal(d.status, 200);
    assert.equal((await d.json()).spoken, ANSWERS.scene.quick);
    const bad = await fetch(u('/api/describe'), { method: 'POST', body: 'not json' });
    assert.equal(bad.status, 400);
    const page = await fetch(u('/'));
    assert.equal(page.status, 200);
    assert.match(await page.text(), /Sabi Eye/);
    const trav = await fetch(u('/..%2f..%2fserver.js'));
    assert.ok([403, 404].includes(trav.status));
  } finally {
    srv.close();
  }
});

test('falls back to lite model when main model is busy', async () => {
  const { askGemini, FALLBACK_MODEL } = require('../lib/gemini');
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    if (calls.length === 1) return { ok: false, status: 503, text: async () => 'busy' };
    return { ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: '{"status":"ok","spoken":"hi"}' }] } }] }) };
  };
  const out = await askGemini({ apiKey: 'k', system: 's', user: 'u', imageBase64: 'AA', mimeType: 'image/png', fetchImpl });
  assert.equal(out.spoken, 'hi');
  assert.equal(calls.length, 2);
  assert.ok(calls[1].includes(FALLBACK_MODEL));
});
