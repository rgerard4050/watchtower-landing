const resident = require('./resident');

module.exports = function handler(req, res) {
  req.query = { ...(req.query || {}), resource: 'pickup' };
  return resident(req, res);
};
