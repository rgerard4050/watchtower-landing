'use strict';

const { denyPilotRoute } = require('../server/pilot-isolation');

module.exports = function payDriver(req, res) {
  return denyPilotRoute(req, res);
};
