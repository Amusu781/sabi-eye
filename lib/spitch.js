'use strict';
// Minimal Spitch text-to-speech client (Nigerian voices for Yoruba and Pidgin).
// Docs: POST https://api.spitch.app/v1/speech, Bearer auth, JSON {text, voice, language, format, speed}.
// The response body is streamed audio bytes (audio/mpeg for mp3).
// The API key is read from the server environment only and never sent to the browser.

const SPITCH_URL = 'https://api.spitch.app/v1/speech';

// Lowercase voice ids from Spitch's system voice list.
const VOICES = {
  yo: { female: ['sade', 'funmi'], male: ['segun', 'femi'], default: 'sade' },
  pcm: { female: ['ufoma', 'boma'], male: ['justice', 'tega'], default: 'justice' }
};
const ALL_VOICES = Object.values(VOICES).flatMap(v => [...v.female, ...v.male]);
const MAX_TEXT = 3000;

function clampSpeed(s) {
  const n = Number(s);
  if (!Number.isFinite(n)) return 1;
  return Math.min(1.2, Math.max(0.7, Math.round(n * 100) / 100));
}

// The app's talking-speed slider runs 0.6x to 1.8x; Spitch accepts 0.7 to 1.2.
function mapAppRate(rate) {
  const r = Number(rate);
  if (!Number.isFinite(r)) return 1;
  const lo = 0.6, hi = 1.8;
  if (r <= 1) return clampSpeed(0.7 + (Math.max(r, lo) - lo) / (1 - lo) * 0.3);
  return clampSpeed(1 + (Math.min(r, hi) - 1) / (hi - 1) * 0.2);
}

/** Pick a voice id: an explicit known id, or by gender ('female'|'male'), else the language default. */
function pickVoice(language, voice) {
  const set = VOICES[language];
  if (!set) return null;
  if (typeof voice === 'string') {
    const v = voice.toLowerCase();
    if (ALL_VOICES.includes(v)) return v;
    if (v === 'female' || v === 'male') return set[v][0];
  }
  return set.default;
}

async function callOnce({ apiKey, body, fetchImpl, timeoutMs }) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(SPITCH_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}`, Accept: 'audio/mpeg' },
      body: JSON.stringify(body),
      signal: ctrl.signal
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw Object.assign(new Error(`Spitch error ${res.status}`), { code: 'UPSTREAM', status: res.status, detail: detail.slice(0, 300) });
    }
    const buf = Buffer.from(await res.arrayBuffer());
    if (!buf.length) throw Object.assign(new Error('Spitch returned no audio'), { code: 'EMPTY' });
    return { audio: buf, contentType: (res.headers && res.headers.get && res.headers.get('content-type')) || 'audio/mpeg' };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Generate speech. Returns { audio: Buffer, contentType }.
 * For Pidgin, if Spitch rejects the language code, retries once without it
 * (every Spitch voice can read any text; the Pidgin voices then read it as written).
 */
async function synthesize({ apiKey, text, language, voice, speed = 1, fetchImpl = fetch, timeoutMs = 12000 }) {
  if (!apiKey) throw Object.assign(new Error('SPITCH_API_KEY is not set'), { code: 'NO_KEY' });
  const body = { text, voice: pickVoice(language, voice), language, format: 'mp3', speed: clampSpeed(speed) };
  try {
    return await callOnce({ apiKey, body, fetchImpl, timeoutMs });
  } catch (err) {
    if (language === 'pcm' && err.code === 'UPSTREAM' && [400, 422].includes(err.status)) {
      const { language: _drop, ...noLang } = body;
      return callOnce({ apiKey, body: noLang, fetchImpl, timeoutMs });
    }
    throw err;
  }
}

module.exports = { synthesize, pickVoice, clampSpeed, mapAppRate, VOICES, SPITCH_URL, MAX_TEXT };
