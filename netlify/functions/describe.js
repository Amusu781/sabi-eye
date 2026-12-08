'use strict';
// Netlify function: POST /api/describe (routed by netlify.toml).
// Netlify's free plan stops a function after about 10 seconds, so each Gemini
// try gets a shorter timeout here (main model, then the lite fallback).
const { describe } = require('../../lib/handler');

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
  const env = { ...process.env, GEMINI_TIMEOUT_MS: process.env.GEMINI_TIMEOUT_MS || '4500' };
  const out = await describe(input, env);
  return { statusCode: out.status, headers: JSON_HEADERS, body: JSON.stringify(out.body) };
};
