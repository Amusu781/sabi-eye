'use strict';
// Vercel serverless function: POST /api/describe
const { describe } = require('../lib/handler');

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') { res.status(405).json({ error: 'POST only' }); return; }
  let input = req.body;
  if (typeof input === 'string') { try { input = JSON.parse(input); } catch (_) { input = null; } }
  const out = await describe(input, process.env);
  res.status(out.status).json(out.body);
};

module.exports.config = { api: { bodyParser: { sizeLimit: '8mb' } } };
