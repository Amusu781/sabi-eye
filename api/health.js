'use strict';
// Vercel serverless function: GET /api/health
const { healthInfo } = require('../lib/handler');
module.exports = function handler(req, res) { res.status(200).json(healthInfo(process.env)); };
