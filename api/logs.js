const subscribers = require('../db/subscribers');

function sendJson(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

module.exports = async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    sendJson(res, 405, { error: 'Method not allowed.' });
    return;
  }

  try {
    const logs = await subscribers.listRecentLogs();
    sendJson(res, 200, logs);
  } catch (err) {
    const message = err && err.message ? err.message : 'Unknown error';
    sendJson(res, 500, { error: `Could not read logs. ${message}` });
  }
};
