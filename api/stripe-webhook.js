'use strict';

const { denyPilotRoute } = require('../server/pilot-isolation');

module.exports = function stripeWebhook(req, res) {
  return denyPilotRoute(req, res);
};

module.exports.config = { api: { bodyParser: false } };
