const subscribers = require('../db/subscribers');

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
    await record({ result: 'invalid json', error: 'Request body was not JSON.', httpStatus: 400 });
    sendJson(res, 400, { error: 'Send an email address as JSON.' });
    return;
  }

  const email = body && body.email ? String(body.email).trim().toLowerCase() : '';
  if (!EMAIL.test(email) || email.length > 254) {
    await record({ result: 'invalid email ' + email, error: 'Email has the wrong format.', httpStatus: 400 });
    sendJson(res, 400, { error: 'Enter a valid email address.' });
    return;
  }

  try {
    const entitled = await subscribers.findEntitledByEmail(email);
    const row = entitled || await subscribers.findLatestByEmail(email);
    if (!row) {
      await record({ result: 'not found ' + email, httpStatus: 200 });
      sendJson(res, 200, {
        found: false,
        message: "We couldn't find a Llama Plus subscription for that email.",
        subscribe_url: '/#pricing'
      });
      return;
    }

    const status = row.status ? String(row.status).toLowerCase() : null;
    const premium = status === 'active' || status === 'trialing';
    const payload = {
      found: true,
      is_premium: premium,
      status: status,
      plan: row.plan || null,
      checkout_session_id: row.checkout_session_id || null
    };
    await record({
      sessionId: payload.checkout_session_id,
      result: 'login ' + email + ' premium=' + payload.is_premium + ' plan=' + (payload.plan || ''),
      httpStatus: 200
    });
    sendJson(res, 200, payload);
  } catch (err) {
    const message = err && err.message ? err.message : 'Unknown error';
    await record({ result: 'error ' + email, error: message, httpStatus: 500 });
    sendJson(res, 500, { error: "We couldn't look up that email right now." });
  }
};
