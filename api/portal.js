const Stripe = require('stripe');
const subscribers = require('../db/subscribers');

const SESSION_ID = /^cs_(test|live)_[A-Za-z0-9]+$/;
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

// Stripe stores return_url and uses that exact URL as the portal's link back
// to the site (https://docs.stripe.com/api/customer_portal/sessions/create).
// A query string is part of the URL Stripe keeps. A hash is not a reliable
// target: Stripe treats "#" as the start of a client-side fragment and drops
// it when building a redirect (https://github.com/stripe/stripe-js/issues/368).
// The home page reads ?from=portal, shows a welcome banner, and scrolls to
// #llama-plus.
function portalReturnUrl(req) {
  return `${requestOrigin(req)}/?from=portal`;
}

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

function customerIdOf(session) {
  const customer = session && session.customer;
  if (!customer) return '';
  return typeof customer === 'string' ? customer : customer.id || '';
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
      return_url: portalReturnUrl(req),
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

async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    await record({ result: 'method not allowed', httpStatus: 405 });
    sendText(res, 405, 'Method not allowed.');
    return;
  }

  const sessionId = queryParam(req, 'session_id').trim();
  const email = queryParam(req, 'email').trim().toLowerCase();
  if (!sessionId && email) {
    await openPortalForEmail(req, res, email);
    return;
  }
  if (!sessionId) {
    await record({ result: 'missing session_id', error: 'Missing session_id.', httpStatus: 400 });
    sendText(res, 400, 'Missing session_id. Open Manage subscription from Llama Plus after you subscribe.');
    return;
  }
  if (!SESSION_ID.test(sessionId)) {
    await record({
      sessionId,
      result: 'invalid session_id',
      error: 'Checkout session id has the wrong format.',
      httpStatus: 400,
    });
    sendText(res, 400, "That checkout session id doesn't look right.");
    return;
  }

  const secretKey = process.env.STRIPE_SECRET_KEY;
  if (!secretKey) {
    await record({
      sessionId,
      result: 'error',
      error: 'STRIPE_SECRET_KEY is not set.',
      httpStatus: 500,
    });
    sendText(res, 500, 'Subscriptions are not configured. Set the STRIPE_SECRET_KEY environment variable.');
    return;
  }

  try {
    const stripe = new Stripe(secretKey);
    const session = await stripe.checkout.sessions.retrieve(sessionId);
    const customer = customerIdOf(session);
    if (!customer) {
      await record({
        sessionId,
        result: 'no customer',
        error: 'Checkout session has no customer.',
        httpStatus: 400,
      });
      sendText(res, 400, 'This checkout session has no customer yet, so the subscription cannot be managed.');
      return;
    }

    const portal = await stripe.billingPortal.sessions.create({
      customer,
      return_url: portalReturnUrl(req),
    });
    if (!portal || !portal.url) {
      throw new Error('Stripe did not return a Customer portal URL.');
    }

    await record({ sessionId, result: 'redirect', httpStatus: 303 });
    res.statusCode = 303;
    res.setHeader('Location', portal.url);
    res.setHeader('Cache-Control', 'no-store');
    res.end();
  } catch (err) {
    const message = err && err.message ? err.message : 'Unknown error';
    if (portalConfigMissing(err)) {
      const friendly = 'The Customer portal must be saved in Dashboard settings in test mode.';
      await record({ sessionId, result: 'portal not configured', error: message, httpStatus: 500 });
      sendText(res, 500, friendly);
      return;
    }
    const missing = /no such checkout\.session/i.test(message);
    const status = missing ? 404 : 500;
    const friendly = missing
      ? "We couldn't find that checkout session."
      : `Could not open the Customer portal. ${message}`;
    await record({ sessionId, result: 'error', error: message, httpStatus: status });
    sendText(res, status, friendly);
  }
}

handler.portalReturnUrl = portalReturnUrl;
module.exports = handler;
