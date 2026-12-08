'use strict';
// Minimal Gemini client: one generateContent call, with an inline image (photo reading)
// or text only (translation).
// The API key is read from the environment on the server only.

const DEFAULT_MODEL = 'gemini-3.8-flash';
// Used automatically when the main model is busy (503/429) or times out.
const FALLBACK_MODEL = process.env.GEMINI_FALLBACK_MODEL || 'gemini-3.5-flash-lite';
const API_BASE = 'https://generativelanguage.googleapis.com/v1beta';

function parseReply(text) {
  if (typeof text !== 'string' || !text.trim()) {
    return { status: 'unsure', spoken: 'I could not get an answer for that photo. Please try again.' };
  }
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  try {
    const obj = JSON.parse(cleaned);
    const spoken = typeof obj.spoken === 'string' ? obj.spoken.trim() : '';
    if (spoken) return { status: obj.status === 'unsure' ? 'unsure' : 'ok', spoken };
  } catch (_) { /* fall through to plain text */ }
  return { status: 'ok', spoken: cleaned };
}

async function askOnce({ apiKey, model = DEFAULT_MODEL, system, user, imageBase64, mimeType, fetchImpl = fetch, timeoutMs = 25000 }) {
  if (!apiKey) throw Object.assign(new Error('GEMINI_API_KEY is not set'), { code: 'NO_KEY' });
  const body = {
    systemInstruction: { parts: [{ text: system }] },
    contents: [{ role: 'user', parts: imageBase64 ? [{ inlineData: { mimeType, data: imageBase64 } }, { text: user }] : [{ text: user }] }],
    generationConfig: {
      temperature: 0.2,
      responseMimeType: 'application/json',
      responseSchema: {
        type: 'OBJECT',
        properties: { status: { type: 'STRING', enum: ['ok', 'unsure'] }, spoken: { type: 'STRING' } },
        required: ['status', 'spoken']
      }
    }
  };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let res;
  try {
    res = await fetchImpl(`${API_BASE}/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify(body),
      signal: ctrl.signal
    });
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw Object.assign(new Error(`Gemini error ${res.status}`), { code: 'UPSTREAM', status: res.status, detail: detail.slice(0, 300) });
  }
  const data = await res.json();
  const cand = data && data.candidates && data.candidates[0];
  if (!cand) {
    return { status: 'unsure', spoken: 'I could not describe that photo. Please try a different photo.' };
  }
  const text = (cand.content && cand.content.parts || []).map(p => p.text || '').join('');
  return parseReply(text);
}

async function askGemini(opts) {
  try {
    return await askOnce(opts);
  } catch (err) {
    const busy = err.code === 'UPSTREAM' && [429, 500, 503].includes(err.status);
    const timedOut = err.name === 'AbortError';
    const model = opts.model || DEFAULT_MODEL;
    if ((busy || timedOut) && FALLBACK_MODEL && model !== FALLBACK_MODEL) {
      return askOnce({ ...opts, model: FALLBACK_MODEL });
    }
    throw err;
  }
}

module.exports = { askGemini, parseReply, DEFAULT_MODEL, FALLBACK_MODEL, API_BASE };
