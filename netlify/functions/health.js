'use strict';
// Netlify function: GET /api/health (routed by netlify.toml).
const { healthInfo } = require('../../lib/handler');
exports.handler = async function handler() {
  return { statusCode: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, body: JSON.stringify(healthInfo(process.env)) };
};
