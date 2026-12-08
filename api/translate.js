'use strict';
// Vercel serverless function: POST /api/translate (English answer -> Yoruba or Pidgin).
const { translate } = require('../lib/handler');

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') { res.status(405).json({ error: 'POST only' }); return; }
  let input = req.body;
  if (typeof input === 'string') { try { input = JSON.parse(input); } catch (_) { input = null; } }
  const out = await translate(input, process.env);
  res.status(out.status).json(out.body);
};
