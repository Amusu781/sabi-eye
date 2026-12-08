'use strict';
// Netlify function: POST /api/speak (routed by netlify.toml).
// Calls Spitch for a Nigerian Yoruba or Pidgin voice and returns the MP3 as base64.
// Netlify's free plan stops a function after about 10 seconds, so Spitch gets 8.
const { speak } = require('../../lib/handler');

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
  const env = { ...process.env, SPITCH_TIMEOUT_MS: process.env.SPITCH_TIMEOUT_MS || '8000' };
  const out = await speak(input, env);
  if (out.audio) {
    return {
      statusCode: 200,
      headers: { 'Content-Type': out.contentType, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
      body: out.audio.toString('base64'),
      isBase64Encoded: true
    };
  }
  return { statusCode: out.status, headers: JSON_HEADERS, body: JSON.stringify(out.body) };
};
