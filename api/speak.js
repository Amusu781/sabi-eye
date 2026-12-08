'use strict';
// Vercel serverless function: POST /api/speak (Spitch Yoruba/Pidgin voice, returns MP3).
const { speak } = require('../lib/handler');

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') { res.status(405).json({ error: 'POST only' }); return; }
  let input = req.body;
  if (typeof input === 'string') { try { input = JSON.parse(input); } catch (_) { input = null; } }
  const out = await speak(input, process.env);
  if (out.audio) {
    res.setHeader('Content-Type', out.contentType);
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).send(out.audio);
    return;
  }
  res.status(out.status).json(out.body);
};
