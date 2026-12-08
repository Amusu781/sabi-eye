'use strict';
// Shared request handler for POST /api/describe.
// Used by the local Node server (server.js) and the Vercel function (api/describe.js).

const { buildPrompt } = require('./prompts');
const { askGemini, DEFAULT_MODEL } = require('./gemini');
const { mockAnswer } = require('./mock');

const MAX_IMAGE_BYTES = 6 * 1024 * 1024; // decoded size limit
const ALLOWED_MIME = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'];

function validate(input) {
  if (!input || typeof input !== 'object') return 'Request body must be JSON.';
  const { imageBase64, mimeType } = input;
  if (typeof imageBase64 !== 'string' || imageBase64.length < 20) return 'imageBase64 is required.';
  if (!/^[A-Za-z0-9+/=\s]+$/.test(imageBase64)) return 'imageBase64 must be plain base64 (no data: prefix).';
  if (Math.floor(imageBase64.length * 3 / 4) > MAX_IMAGE_BYTES) return 'Image is too large (max 6 MB).';
  if (!ALLOWED_MIME.includes(mimeType)) return 'mimeType must be a JPEG, PNG, WebP or HEIC image.';
  return null;
}

/**
 * @param {object} input parsed JSON body
 * @param {object} env { GEMINI_API_KEY, GEMINI_MODEL, SABI_MOCK }
 * @param {object} [deps] { ask } injectable for tests
 * @returns {Promise<{status:number, body:object}>}
 */
async function describe(input, env = process.env, deps = {}) {
  const err = validate(input);
  if (err) return { status: 400, body: { error: err } };
  const prompt = buildPrompt(input);
  const useMock = env.SABI_MOCK === '1' || !env.GEMINI_API_KEY;
  if (useMock) {
    const a = mockAnswer({ mode: prompt.mode, detail: prompt.detail, question: input.question, forceUnsure: input.demoUnsure === true });
    return { status: 200, body: { ...a, mode: prompt.mode, detail: prompt.detail, source: 'mock' } };
  }
  const ask = deps.ask || askGemini;
  try {
    const a = await ask({
      apiKey: env.GEMINI_API_KEY,
      model: env.GEMINI_MODEL || DEFAULT_MODEL,
      system: prompt.system,
      user: prompt.user,
      imageBase64: input.imageBase64.replace(/\s+/g, ''),
      mimeType: input.mimeType,
      timeoutMs: Number(env.GEMINI_TIMEOUT_MS) || undefined
    });
    return { status: 200, body: { ...a, mode: prompt.mode, detail: prompt.detail, source: 'gemini' } };
  } catch (e) {
    const busy = e && (e.status === 429 || e.status === 503);
    return {
      status: 502,
      body: {
        error: 'upstream',
        status: 'unsure',
        spoken: busy ? 'The AI is busy right now. Please wait a moment and try again.' : 'Sorry, I could not reach the AI. Please check your connection and try again.'
      }
    };
  }
}

function healthInfo(env = process.env) {
  const live = !!env.GEMINI_API_KEY && env.SABI_MOCK !== '1';
  return { ok: true, mode: live ? 'live' : 'mock', model: live ? (env.GEMINI_MODEL || DEFAULT_MODEL) : null };
}

module.exports = { describe, validate, healthInfo, MAX_IMAGE_BYTES };
