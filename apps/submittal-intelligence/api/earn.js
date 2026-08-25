'use strict';

const { earnSnapshot, getLedger } = require('../server/earn-rule');

module.exports = async function earnHandler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed.', code: 'METHOD_NOT_ALLOWED' });
  }
  return res.status(200).json(earnSnapshot(getLedger()));
};
