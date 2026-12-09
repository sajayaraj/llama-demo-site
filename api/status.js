const Stripe = require('stripe');
const subscribers = require('../db/subscribers');

function queryParam(req, name) {
  if (req.query && req.query[name] != null) {
    const value = req.query[name];
    return Array.isArray(value) ? String(value[0]) : String(value);
  }
  if (!req.url) return '';
  try {
    return new URL(req.url, 'http://localhost').searchParams.get(name) || '';
  } catch (err) {
    return '';
  }
}

function sendJson(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

async function recordStatus(entry) {
  try {
    await subscribers.logStatusCheck(entry);
  } catch (err) {
    console.error('status log failed', err && err.message ? err.message : err);
  }
}

module.exports = async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    await recordStatus({ result: 'method not allowed', httpStatus: 405 });
    sendJson(res, 405, { error: 'Method not allowed.' });
    return;
  }

  const sessionId = queryParam(req, 'session_id').trim();
  if (!sessionId) {
    await recordStatus({
      result: 'missing session_id',
      error: 'Missing session_id.',
      httpStatus: 400,
    });
    sendJson(res, 400, { error: 'Missing session_id.' });
    return;
  }

  try {
    const row = await subscribers.findByCheckoutSessionId(sessionId);
    if (row) {
      const body = {
        found: true,
        is_premium: Boolean(row.is_premium),
        plan: row.plan,
        status: row.status,
        email: row.email,
      };
      await recordStatus({
        sessionId,
        result: `found premium=${body.is_premium} plan=${body.plan || ''} status=${body.status || ''}`,
        httpStatus: 200,
      });
      sendJson(res, 200, body);
      return;
    }

    const secretKey = process.env.STRIPE_SECRET_KEY;
    if (!secretKey) {
      throw new Error('STRIPE_SECRET_KEY is not set.');
    }
    const stripe = new Stripe(secretKey);
    await stripe.checkout.sessions.retrieve(sessionId);
    await recordStatus({ sessionId, result: 'pending', httpStatus: 200 });
    sendJson(res, 200, { found: false, pending: true });
  } catch (err) {
    const message = err && err.message ? err.message : 'Unknown error';
    await recordStatus({ sessionId, result: 'error', error: message, httpStatus: 500 });
    sendJson(res, 500, { error: `Could not check subscription status. ${message}` });
  }
};
