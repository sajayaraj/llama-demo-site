const subscribers = require('../db/subscribers');
const auth = require('../lib/auth');

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const WINDOW_MS = 10 * 60 * 1000;
const MAX_ATTEMPTS = 8;
const attempts = new Map();

function clientIp(req) {
  const forwarded = req.headers && (req.headers['x-forwarded-for'] || '');
  const first = String(Array.isArray(forwarded) ? forwarded[0] : forwarded).split(',')[0].trim();
  return first || (req.socket && req.socket.remoteAddress) || 'unknown';
}

function rateLimited(ip) {
  const now = Date.now();
  const recent = (attempts.get(ip) || []).filter(function (time) { return now - time < WINDOW_MS; });
  if (recent.length >= MAX_ATTEMPTS) {
    attempts.set(ip, recent);
    return true;
  }
  recent.push(now);
  attempts.set(ip, recent);
  return false;
}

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

async function record(entry) {
  try {
    await subscribers.logStatusCheck(Object.assign({ route: '/api/login' }, entry));
  } catch (err) {
    console.error('login log failed', err && err.message ? err.message : err);
  }
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    await record({ result: 'method not allowed', httpStatus: 405 });
    sendJson(res, 405, { error: 'Method not allowed.' });
    return;
  }
  if (rateLimited(clientIp(req))) {
    await record({ result: 'rate limited', error: 'Too many sign-in attempts.', httpStatus: 429 });
    sendJson(res, 429, { error: 'Too many sign-in attempts. Please wait a few minutes and try again.' });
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
  if (!password) {
    sendJson(res, 400, { error: 'Enter your password.' });
    return;
  }

  try {
    const user = await subscribers.findUserByEmail(email);
    const ok = user && await auth.verifyPassword(password, user.password_hash);
    if (!ok) {
      await record({ result: 'rejected ' + email, httpStatus: 401 });
      sendJson(res, 401, { error: "That email and password don't match." });
      return;
    }
    auth.setSessionCookie(req, res, email);
    const sub = await subscribers.findLatestByEmail(email);
    const premium = subscribers.isPremiumAccount(sub);
    await record({
      result: 'login ' + email + ' premium=' + premium + ' plan=' + ((sub && sub.plan) || ''),
      httpStatus: 200
    });
    sendJson(res, 200, {
      authenticated: true,
      email,
      is_premium: premium,
      plan: sub && sub.plan || null,
      status: sub && sub.status || null
    });
  } catch (err) {
    const message = err && err.message ? err.message : 'Unknown error';
    await record({ result: 'error ' + email, error: message, httpStatus: 500 });
    sendJson(res, 500, { error: message.indexOf('SESSION_SECRET') !== -1 ? message : "We couldn't sign you in right now." });
  }
};
