const resident = require('./resident');

module.exports = function handler(req, res) {
  req.query = { ...(req.query || {}), resource: 'collection' };
  return resident(req, res);
};
