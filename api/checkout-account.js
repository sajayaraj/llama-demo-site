const Stripe = require('stripe');
const { createClient } = require('@supabase/supabase-js');
const { adminSupabaseConfig } = require('../lib/supabase-admin');
const { claimAccount } = require('../lib/checkout-account');
const { userFromRequest } = require('../lib/supabase-user');

const SESSION_ID = /^cs_(test|live)_[A-Za-z0-9]+$/;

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

function publicError(err) {
  const message = err && err.message ? String(err.message) : '';
  const status = err && err.status >= 400 && err.status < 500 ? err.status : 500;
  if (status < 500 && message && message.length < 180 && !/sb_secret|service_role|eyJ/i.test(message)) {
    return { status: status, message: message };
  }
  return { status: 500, message: 'Could not sign in from that checkout.' };
}

async function magicLink(email) {
  const adminConfig = adminSupabaseConfig();
  const admin = createClient(adminConfig.url, adminConfig.secretKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await admin.auth.admin.generateLink({
    type: 'magiclink',
    email: email,
  });
  if (error) throw error;
  const properties = data && data.properties;
  return {
    token_hash: properties && properties.hashed_token,
    type: (properties && properties.verification_type) || 'magiclink',
  };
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
    sendJson(res, 400, { error: 'Send the checkout session id as JSON.' });
    return;
  }

  const sessionId = body && body.session_id ? String(body.session_id).trim() : '';
  if (!SESSION_ID.test(sessionId)) {
    sendJson(res, 400, { error: 'That checkout session is not valid.' });
    return;
  }

  const stripeKey = process.env.STRIPE_SECRET_KEY;
  if (!stripeKey) {
    sendJson(res, 500, { error: 'Checkout is not configured.' });
    return;
  }

  try {
    const stripe = new Stripe(stripeKey);
    const session = await stripe.checkout.sessions.retrieve(sessionId);
    const signedInUser = await userFromRequest(req);
    const result = await claimAccount({
      session: session,
      signedInUser: signedInUser,
      generateLink: magicLink,
    });
    sendJson(res, 200, result);
  } catch (err) {
    const failure = publicError(err);
    sendJson(res, failure.status, { error: failure.message });
  }
};
