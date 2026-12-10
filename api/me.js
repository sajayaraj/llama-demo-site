const auth = require('../lib/auth');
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

  let email = '';
  try {
    email = auth.readSession(req);
  } catch (err) {
    const message = err && err.message ? err.message : 'Unknown error';
    sendJson(res, 500, { error: message });
    return;
  }
  if (!email) {
    sendJson(res, 200, { authenticated: false, is_premium: false });
    return;
  }

  try {
    const sub = await subscribers.findLatestByEmail(email);
    sendJson(res, 200, {
      authenticated: true,
      email,
      is_premium: subscribers.isPremiumAccount(sub),
      plan: sub && sub.plan || null,
      status: sub && sub.status || null
    });
  } catch (err) {
    sendJson(res, 500, { error: "We couldn't load your account right now." });
  }
};
