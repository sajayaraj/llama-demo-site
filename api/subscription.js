const Stripe = require('stripe');
const subscribers = require('../db/subscribers');
const { entitledSubscription, portalPath } = require('../lib/subscription-guard');
const { bearerToken, userFromRequest } = require('../lib/supabase-user');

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

  if (!bearerToken(req)) {
    sendJson(res, 401, { error: 'Sign in again.' });
    return;
  }

  try {
    const signedIn = await userFromRequest(req);
    if (!signedIn) {
      sendJson(res, 401, { error: 'Sign in again.' });
      return;
    }

    const secretKey = process.env.STRIPE_SECRET_KEY;
    const stripe = secretKey ? new Stripe(secretKey) : null;
    const existing = await entitledSubscription({
      email: signedIn.email,
      stripe,
      findEntitledByEmail: subscribers.findEntitledByEmail,
      upsertSubscriber: subscribers.upsertSubscriber,
    });

    if (!existing) {
      sendJson(res, 200, {
        signed_in: true,
        found: false,
        is_premium: false,
        status: null,
        plan: null,
      });
      return;
    }

    sendJson(res, 200, {
      signed_in: true,
      found: true,
      is_premium: true,
      status: existing.status,
      plan: existing.plan,
      checkout_session_id: existing.checkoutSessionId,
      portal_url: portalPath(signedIn.email, existing.checkoutSessionId),
    });
  } catch (err) {
    const message = err && err.message ? err.message : 'Unknown error';
    sendJson(res, 500, { error: `Could not check the subscription. ${message}` });
  }
};
