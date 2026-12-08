'use strict';
// Netlify function: POST /api/translate (routed by netlify.toml).
// Turns the English answer into Yoruba (Spitch first) or Pidgin (Gemini lite first).
// Netlify's free plan stops a function after about 10 seconds, so each engine gets 4 s.
const { translate } = require('../../lib/handler');

const JSON_HEADERS = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };

exports.handler = async function handler(event) {
  if (event.httpMethod !== 'POST') return { statusCode: 405, headers: JSON_HEADERS, body: JSON.stringify({ error: 'POST only' }) };
  let input = null;
  try {
    const raw = event.isBase64Encoded ? Buffer.from(event.body || '', 'base64').toString('utf8') : (event.body || '{}');
    input = JSON.parse(raw);
  } catch (_) {
    return { statusCode: 400, headers: JSON_HEADERS, body: JSON.stringify({ error: 'Invalid JSON.' }) };
  }
  const env = { ...process.env, TRANSLATE_TIMEOUT_MS: process.env.TRANSLATE_TIMEOUT_MS || '4000', TRANSLATE_BUDGET_MS: process.env.TRANSLATE_BUDGET_MS || '8500' };
  const out = await translate(input, env);
  return { statusCode: out.status, headers: JSON_HEADERS, body: JSON.stringify(out.body) };
};
