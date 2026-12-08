'use strict';
// Shared request handler for POST /api/describe.
// Used by the local Node server (server.js) and the Vercel function (api/describe.js).

const { buildPrompt } = require('./prompts');
const { askGemini, DEFAULT_MODEL } = require('./gemini');
const { mockAnswer, mockTranslate } = require('./mock');
const { translateAnswer, translateEngines, MAX_TEXT: MAX_TRANSLATE } = require('./translate');
const { synthesize, MAX_TEXT, clampSpeed } = require('./spitch');

const SPEAK_LANGUAGES = ['yo', 'pcm'];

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
    const a = mockAnswer({ mode: prompt.mode, detail: prompt.detail, language: 'en', question: input.question, forceUnsure: input.demoUnsure === true });
    return { status: 200, body: { ...a, mode: prompt.mode, detail: prompt.detail, language: prompt.language, answerLanguage: 'en', source: 'mock' } };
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
    return { status: 200, body: { ...a, mode: prompt.mode, detail: prompt.detail, language: prompt.language, answerLanguage: prompt.answerLanguage, source: 'gemini' } };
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
  return {
    ok: true,
    mode: live ? 'live' : 'mock',
    model: live ? (env.GEMINI_MODEL || DEFAULT_MODEL) : null,
    voices: env.SPITCH_API_KEY ? 'spitch' : 'none',
    translate: live ? translateEngines(env) : 'mock'
  };
}

/**
 * POST /api/speak: turn a Yoruba or Pidgin answer into Nigerian-voice MP3 audio with Spitch.
 * @param {object} input { text, language: 'yo'|'pcm', voice?: id|'female'|'male', speed?: 0.7-1.2 }
 * @param {object} env { SPITCH_API_KEY, SPITCH_TIMEOUT_MS }
 * @param {object} [deps] { synth } injectable for tests
 * @returns {Promise<{status:number, audio?:Buffer, contentType?:string, body?:object}>}
 */
async function speak(input, env = process.env, deps = {}) {
  if (!input || typeof input !== 'object') return { status: 400, body: { error: 'Request body must be JSON.' } };
  const text = typeof input.text === 'string' ? input.text.trim() : '';
  if (!text) return { status: 400, body: { error: 'text is required.' } };
  if (text.length > MAX_TEXT) return { status: 400, body: { error: `text is too long (max ${MAX_TEXT} characters).` } };
  if (!SPEAK_LANGUAGES.includes(input.language)) return { status: 400, body: { error: 'language must be yo or pcm.' } };
  if (!env.SPITCH_API_KEY) return { status: 503, body: { error: 'voices unavailable', voices: 'none' } };
  const synth = deps.synth || synthesize;
  try {
    const out = await synth({
      apiKey: env.SPITCH_API_KEY,
      text,
      language: input.language,
      voice: input.voice,
      speed: clampSpeed(input.speed === undefined ? 1 : input.speed),
      timeoutMs: Number(env.SPITCH_TIMEOUT_MS) || undefined
    });
    return { status: 200, audio: out.audio, contentType: out.contentType || 'audio/mpeg' };
  } catch (e) {
    const busy = e && (e.status === 429 || e.status === 503);
    return { status: 502, body: { error: busy ? 'voice busy' : 'voice failed' } };
  }
}

/**
 * POST /api/translate: turn the English answer into Yoruba or Pidgin, keeping every number.
 * @param {object} input { text, language: 'yo'|'pcm' }
 * @param {object} env { SPITCH_API_KEY, GEMINI_API_KEY, SABI_MOCK, TRANSLATE_TIMEOUT_MS }
 * @param {object} [deps] { fetchImpl, ask } injectable for tests
 */
async function translate(input, env = process.env, deps = {}) {
  if (!input || typeof input !== 'object') return { status: 400, body: { error: 'Request body must be JSON.' } };
  const text = typeof input.text === 'string' ? input.text.trim() : '';
  if (!text) return { status: 400, body: { error: 'text is required.' } };
  if (text.length > MAX_TRANSLATE) return { status: 400, body: { error: `text is too long (max ${MAX_TRANSLATE} characters).` } };
  if (!SPEAK_LANGUAGES.includes(input.language)) return { status: 400, body: { error: 'language must be yo or pcm.' } };
  if (env.SABI_MOCK === '1' || !env.GEMINI_API_KEY && !env.SPITCH_API_KEY) {
    const t = mockTranslate(text, input.language);
    if (t) return { status: 200, body: { text: t, english: text, language: input.language, engine: 'mock' } };
    return { status: 502, body: { error: 'translation unavailable', english: text } };
  }
  try {
    const out = await translateAnswer({ text, target: input.language, env, deps });
    return { status: 200, body: { text: out.text, english: out.english, language: input.language, engine: out.engine } };
  } catch (e) {
    return { status: 502, body: { error: 'translation failed', english: text } };
  }
}

module.exports = { describe, speak, translate, validate, healthInfo, MAX_IMAGE_BYTES };
