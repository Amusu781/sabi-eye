'use strict';
const test = require('node:test');
const assert = require('node:assert');
const describeFn = require('../netlify/functions/describe');
const healthFn = require('../netlify/functions/health');

test('netlify health works in demo mode', async () => {
  delete process.env.GEMINI_API_KEY;
  const r = await healthFn.handler({ httpMethod: 'GET' });
  assert.strictEqual(r.statusCode, 200);
  assert.strictEqual(JSON.parse(r.body).mode, 'mock');
});

test('netlify describe rejects GET and bad JSON', async () => {
  assert.strictEqual((await describeFn.handler({ httpMethod: 'GET' })).statusCode, 405);
  assert.strictEqual((await describeFn.handler({ httpMethod: 'POST', body: '{nope' })).statusCode, 400);
});

test('netlify describe answers in demo mode', async () => {
  delete process.env.GEMINI_API_KEY;
  const body = JSON.stringify({ imageBase64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', mimeType: 'image/png', mode: 'money', detail: 'quick' });
  const r = await describeFn.handler({ httpMethod: 'POST', body });
  assert.strictEqual(r.statusCode, 200);
  const j = JSON.parse(r.body);
  assert.strictEqual(j.source, 'mock');
  assert.ok(j.spoken.length > 0);
});
