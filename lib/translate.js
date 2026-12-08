'use strict';
// Translate an English Sabi Eye answer into Yoruba or Nigerian Pidgin.
//
// Why a separate step: the photo is always read in English first (the most reliable path),
// then only the short answer text is translated. Each request stays well inside Netlify's
// ~10 second function limit, and the English facts stay on screen as a safety backup.
//
// Order:
//   Yoruba: Spitch translation (POST https://api.spitch.app/v1/translate, Bearer key,
//           JSON {text, source, target} -> JSON {request_id, text}), then Gemini lite text-only.
//   Pidgin: Gemini lite text-only (Spitch Pidgin translation is not confirmed in its docs),
//           then Spitch as a last try.
// Every translation must keep every number from the English answer (doses, money, dates),
// and Yoruba must carry tone marks; otherwise it is rejected and the next engine is tried.
// If nothing passes, the caller gets an error and the app speaks the English answer.

const { askGemini } = require('./gemini');

const SPITCH_TRANSLATE_URL = 'https://api.spitch.app/v1/translate';
const TRANSLATE_MODEL = 'gemini-3.5-flash-lite';
const TARGETS = ['yo', 'pcm'];
const MAX_TEXT = 3000;

// Spell out short units so the English answer and any voice read them clearly.
const UNIT_WORDS = [
  [/(\d)\s?mg\b/gi, '$1 milligrams'],
  [/(\d)\s?mcg\b/gi, '$1 micrograms'],
  [/(\d)\s?ml\b/gi, '$1 millilitres'],
  [/(\d)\s?kg\b/gi, '$1 kilograms'],
  [/₦\s?(\d[\d,]*)/g, '$1 Naira'],
  [/\bN(\d[\d,]{2,})\b/g, '$1 Naira']
];
function spellUnits(text) {
  let out = String(text || '');
  for (const [re, rep] of UNIT_WORDS) out = out.replace(re, rep);
  return out;
}

// All digit groups in a text, commas removed ("2,500" -> "2500"; "03/2025" -> "03", "2025").
function numbersIn(text) {
  return (String(text || '').match(/\d[\d,]*/g) || []).map(n => n.replace(/,/g, '')).filter(Boolean);
}
// Every number in the English must still be in the translation, at least as many times.
function numbersKept(english, translated) {
  const want = numbersIn(english);
  const have = numbersIn(translated);
  const count = list => list.reduce((m, n) => (m[n] = (m[n] || 0) + 1, m), {});
  const w = count(want), h = count(have);
  return Object.keys(w).every(n => (h[n] || 0) >= w[n]);
}
// Yoruba text read by a voice needs tone marks / under-dots; plain ASCII Yoruba is rejected.
function hasYorubaMarks(text) {
  return /[àáèéìíòóùúẹọṣÀÁÈÉÌÍÒÓÙÚẸỌṢ\u0300\u0301\u0323]/.test(String(text || '').normalize('NFC'))
    || /[\u0300\u0301\u0323]/.test(String(text || '').normalize('NFD'));
}
function checkTranslation(english, translated, target) {
  const t = typeof translated === 'string' ? translated.trim() : '';
  if (!t) return 'empty';
  if (!numbersKept(english, t)) return 'numbers changed';
  if (target === 'yo' && !hasYorubaMarks(t)) return 'no tone marks';
  return null;
}

async function spitchTranslate({ apiKey, text, target, fetchImpl = fetch, timeoutMs = 4000 }) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(SPITCH_TRANSLATE_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ text, source: 'en', target }),
      signal: ctrl.signal
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw Object.assign(new Error(`Spitch translate error ${res.status}`), { code: 'UPSTREAM', status: res.status, detail: detail.slice(0, 300) });
    }
    const data = await res.json();
    const out = data && (data.text || data.translation || data.translated_text);
    if (typeof out !== 'string' || !out.trim()) throw Object.assign(new Error('Spitch returned no translation'), { code: 'EMPTY' });
    return out.trim();
  } finally {
    clearTimeout(timer);
  }
}

const GEMINI_RULES = {
  yo: [
    'Translate the English text into standard Yoruba (Yorùbá) for a blind person to hear.',
    'Write full, correct Yoruba orthography: every tone mark and every under-dot (ẹ, ọ, ṣ) on every word.',
    'Use these exact words: hour/hours = wákàtí, day/days = ọjọ́, week = ọ̀sẹ̀, month = oṣù, year = ọdún, tablet/tablets = kóró, every = ní gbogbo, take (medicine) = lo, expires = yóò parí ní, has expired = ti kọjá àsìkò rẹ̀, money = owó, note = ẹyọ owó, total = àpapọ̀.',
    'Example: "take 2 tablets every 6 hours" = "lo kóró 2 ní gbogbo wákàtí 6".'
  ],
  pcm: [
    'Translate the English text into natural Nigerian Pidgin, the way people talk in Lagos.',
    'Use everyday Pidgin, not English with a few Pidgin words.'
  ]
};
const STRICT_RULES = [
  'Accuracy matters more than style: this is for medicine and money, so do not add, drop or change any fact.',
  'Copy every number exactly as digits, the same as in the English (for example 500, 2, 6, 2025, 2,500). Never write numbers as words.',
  'Keep medicine names, units and month names exactly as in the English (for example "Paracetamol", "500 milligrams", "March 2025", "Naira").',
  'Keep every instruction and warning, including how many to take, how often, and whether it has expired.',
  'If the English says it is not sure, say that too.',
  'Reply only as JSON with "status" set to "ok" and "spoken" set to the translation.'
].join(' ');

async function geminiTranslate({ apiKey, text, target, model = TRANSLATE_MODEL, ask = askGemini, timeoutMs = 4000 }) {
  const a = await ask({
    apiKey,
    model,
    system: 'You are a careful translator for Sabi Eye, a talking camera for blind and low-vision people in Nigeria.',
    user: [...GEMINI_RULES[target], STRICT_RULES, `English text: """${text}"""`].join('\n'),
    timeoutMs
  });
  return a && typeof a.spoken === 'string' ? a.spoken.trim() : '';
}

/**
 * Translate an English answer.
 * @param {object} p { text, target: 'yo'|'pcm', env, deps: { fetchImpl, ask } }
 * @returns {Promise<{ text, english, engine: 'spitch'|'gemini' }>} throws { code: 'NO_ENGINE'|'FAILED', tried }
 */
async function translateAnswer({ text, target, env = process.env, deps = {} }) {
  const english = spellUnits(text).trim();
  const timeoutMs = Number(env.TRANSLATE_TIMEOUT_MS) || 4000;
  const engines = [];
  const spitch = env.SPITCH_API_KEY ? async () => spitchTranslate({ apiKey: env.SPITCH_API_KEY, text: english, target, fetchImpl: deps.fetchImpl || fetch, timeoutMs }) : null;
  const gemini = env.GEMINI_API_KEY ? async () => geminiTranslate({ apiKey: env.GEMINI_API_KEY, text: english, target, model: env.GEMINI_TRANSLATE_MODEL || TRANSLATE_MODEL, ask: deps.ask, timeoutMs }) : null;
  if (target === 'yo') { if (spitch) engines.push(['spitch', spitch]); if (gemini) engines.push(['gemini', gemini]); }
  else { if (gemini) engines.push(['gemini', gemini]); if (spitch) engines.push(['spitch', spitch]); }
  if (!engines.length) throw Object.assign(new Error('no translation engine'), { code: 'NO_ENGINE', tried: [] });

  // Keep the whole job inside one short request: stop trying once the budget is spent.
  const budgetMs = Number(env.TRANSLATE_BUDGET_MS) || 8500;
  const started = Date.now();
  const tried = [];
  for (const [name, run] of engines) {
    if (Date.now() - started > budgetMs - 1000) { tried.push(`${name}: skipped (time)`); break; }
    try {
      const out = await run();
      const problem = checkTranslation(english, out, target);
      if (!problem) return { text: out, english, engine: name };
      tried.push(`${name}: ${problem}`);
    } catch (e) {
      tried.push(`${name}: ${e && e.name === 'AbortError' ? 'timeout' : (e && e.status) || (e && e.code) || 'error'}`);
    }
  }
  throw Object.assign(new Error('translation failed'), { code: 'FAILED', tried, english });
}

function translateEngines(env = process.env) {
  if (env.SABI_MOCK === '1') return 'mock';
  if (env.SPITCH_API_KEY && env.GEMINI_API_KEY) return 'spitch+gemini';
  if (env.SPITCH_API_KEY) return 'spitch';
  if (env.GEMINI_API_KEY) return 'gemini';
  return 'none';
}

module.exports = {
  translateAnswer, spitchTranslate, geminiTranslate, checkTranslation, numbersKept, numbersIn,
  hasYorubaMarks, spellUnits, translateEngines, SPITCH_TRANSLATE_URL, TRANSLATE_MODEL, TARGETS, MAX_TEXT
};
