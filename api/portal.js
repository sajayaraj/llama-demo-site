const Stripe = require('stripe');
const subscribers = require('../db/subscribers');
const auth = require('../lib/auth');

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function headerValue(req, name) {
  const value = req.headers[name];
  if (!value) return '';
  const first = Array.isArray(value) ? value[0] : value;
  return String(first).split(',')[0].trim();
}

function requestOrigin(req) {
  const host = headerValue(req, 'x-forwarded-host') || headerValue(req, 'host');
  if (!host) throw new Error('Could not determine the request host.');
  const proto = headerValue(req, 'x-forwarded-proto') || 'https';
  return `${proto}://${host}`;
}

function portalConfigMissing(err) {
  const message = (err && err.message) || '';
  return /configuration/i.test(message) && /portal/i.test(message);
}

function sendText(res, status, message) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(message);
}

async function record(entry) {
  try {
    await subscribers.logStatusCheck(Object.assign({ route: '/api/portal' }, entry));
  } catch (err) {
    console.error('portal log failed', err && err.message ? err.message : err);
  }
}

async function openPortalForEmail(req, res, email) {
  if (!EMAIL.test(email) || email.length > 254) {
    await record({ result: 'invalid email', error: 'Email has the wrong format.', httpStatus: 400 });
    sendText(res, 400, "That email doesn't look right.");
    return;
  }
  const secretKey = process.env.STRIPE_SECRET_KEY;
  if (!secretKey) {
    await record({ result: 'error', error: 'STRIPE_SECRET_KEY is not set.', httpStatus: 500 });
    sendText(res, 500, 'Subscriptions are not configured. Set the STRIPE_SECRET_KEY environment variable.');
    return;
  }
  try {
    const row = await subscribers.findLatestByEmail(email);
    const customer = row && row.stripe_customer_id;
    if (!customer) {
      await record({ result: 'no customer', error: 'No subscriber for that email.', httpStatus: 404 });
      sendText(res, 404, "We couldn't find a Llama Plus subscription for that email.");
      return;
    }
    const stripe = new Stripe(secretKey);
    const portal = await stripe.billingPortal.sessions.create({
      customer,
      return_url: `${requestOrigin(req)}/`,
    });
    if (!portal || !portal.url) throw new Error('Stripe did not return a Customer portal URL.');
    await record({ sessionId: row.checkout_session_id || null, result: 'redirect', httpStatus: 303 });
    res.statusCode = 303;
    res.setHeader('Location', portal.url);
    res.setHeader('Cache-Control', 'no-store');
    res.end();
  } catch (err) {
    const message = err && err.message ? err.message : 'Unknown error';
    if (portalConfigMissing(err)) {
      await record({ result: 'portal not configured', error: message, httpStatus: 500 });
      sendText(res, 500, 'The Customer portal must be saved in Dashboard settings in test mode.');
      return;
    }
    await record({ result: 'error', error: message, httpStatus: 500 });
    sendText(res, 500, `Could not open the Customer portal. ${message}`);
  }
}

module.exports = async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    await record({ result: 'method not allowed', httpStatus: 405 });
    sendText(res, 405, 'Method not allowed.');
    return;
  }

  let email = '';
  try {
    email = auth.readSession(req);
  } catch (err) {
    const message = err && err.message ? err.message : 'Set SESSION_SECRET.';
    await record({ result: 'error', error: message, httpStatus: 500 });
    sendText(res, 500, message);
    return;
  }
  if (!email) {
    await record({ result: 'unauthenticated', httpStatus: 401 });
    sendText(res, 401, 'Log in to manage your subscription.');
    return;
  }
  await openPortalForEmail(req, res, email);
};
