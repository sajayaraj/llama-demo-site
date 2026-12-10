const subscribers = require('../db/subscribers');
const auth = require('../lib/auth');

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MIN_PASSWORD = 8;

function sendJson(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

async function readJson(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string' && req.body) return JSON.parse(req.body);
  const chunks = [];
  for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  const text = Buffer.concat(chunks).toString('utf8');
  return text ? JSON.parse(text) : {};
}

function isUnique(err) {
  const code = err && (err.code || (err.sourceError && err.sourceError.code));
  return code === '23505';
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    sendJson(res, 405, { error: 'Method not allowed.' });
    return;
  }

  let body;
  try {
    body = await readJson(req);
  } catch (err) {
    sendJson(res, 400, { error: 'Send email and password as JSON.' });
    return;
  }

  const email = body && body.email ? String(body.email).trim().toLowerCase() : '';
  const password = body && body.password ? String(body.password) : '';
  if (!EMAIL.test(email) || email.length > 254) {
    sendJson(res, 400, { error: 'Enter a valid email address.' });
    return;
  }
  if (password.length < MIN_PASSWORD) {
    sendJson(res, 400, { error: 'Use at least 8 characters.' });
    return;
  }

  try {
    const existing = await subscribers.findUserByEmail(email);
    if (existing) {
      sendJson(res, 409, { error: 'An account with that email already exists. Log in instead.' });
      return;
    }
    await subscribers.createUser(email, await auth.hashPassword(password));
    auth.setSessionCookie(req, res, email);
    const sub = await subscribers.findLatestByEmail(email);
    sendJson(res, 200, {
      authenticated: true,
      email,
      is_premium: subscribers.isPremiumAccount(sub),
      plan: sub && sub.plan || null,
      status: sub && sub.status || null
    });
  } catch (err) {
    if (isUnique(err)) {
      sendJson(res, 409, { error: 'An account with that email already exists. Log in instead.' });
      return;
    }
    const message = err && err.message ? err.message : 'Unknown error';
    sendJson(res, 500, { error: message.indexOf('SESSION_SECRET') !== -1 ? message : "We couldn't create that account right now." });
  }
};
