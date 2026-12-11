const Stripe = require('stripe');
const { customerEmailForCheckout } = require('../lib/checkout-account');
const { bearerToken, userFromRequest } = require('../lib/supabase-user');

const MONTHLY_PRICE_ID = 'price_1UkSHBBuLl8i1vUwA0AnMbgF';
const YEARLY_PRODUCT_ID = 'prod_Vm5tQx9cE0Z88W';

function headerValue(req, name) {
  const value = req.headers[name];
  if (!value) return '';
  const first = Array.isArray(value) ? value[0] : value;
  return String(first).split(',')[0].trim();
}

function requestOrigin(req) {
  const host = headerValue(req, 'x-forwarded-host') || headerValue(req, 'host');
  if (!host) {
    throw new Error('Could not determine the request host.');
  }
  // Vercel terminates TLS at the edge and sets x-forwarded-proto.
  const proto = headerValue(req, 'x-forwarded-proto') || 'https';
  return `${proto}://${host}`;
}

function sendText(res, status, message) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(message);
}

function sendJson(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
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

function countryParam(req) {
  return queryParam(req, 'country');
}

function selectedPlan(req) {
  return queryParam(req, 'plan').trim().toLowerCase() === 'yearly' ? 'yearly' : 'monthly';
}

function priceIdOf(price) {
  if (!price) return '';
  return typeof price === 'string' ? price : price.id || '';
}

async function priceForPlan(stripe, plan) {
  if (plan !== 'yearly') return MONTHLY_PRICE_ID;

  const listed = await stripe.prices.list({
    product: YEARLY_PRODUCT_ID,
    active: true,
    limit: 100,
  });
  const yearly = (listed.data || []).find(function (price) {
    return price.recurring && price.recurring.interval === 'year';
  });
  if (yearly && yearly.id) return yearly.id;

  const product = await stripe.products.retrieve(YEARLY_PRODUCT_ID);
  const fallback = priceIdOf(product && product.default_price);
  if (fallback) return fallback;

  throw new Error('No yearly price found for Llama Plus.');
}

module.exports = async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    sendText(res, 405, 'Method not allowed.');
    return;
  }

  try {
    const secretKey = process.env.STRIPE_SECRET_KEY;
    if (!secretKey) {
      sendText(
        res,
        500,
        'Checkout is not configured. Set the STRIPE_SECRET_KEY environment variable.'
      );
      return;
    }

    const origin = requestOrigin(req);
    const stripe = new Stripe(secretKey);
    let signedIn = null;
    if (bearerToken(req)) {
      signedIn = await userFromRequest(req);
      if (!signedIn && req.method === 'POST') {
        sendJson(res, 401, { error: 'Sign in again before checkout.' });
        return;
      }
    }
    const sessionParams = {
      mode: 'subscription',
      line_items: [{ price: await priceForPlan(stripe, selectedPlan(req)), quantity: 1 }],
      subscription_data: { trial_period_days: 2 },
      // Anonymous GET links stay open. A verified sign-in on POST attaches that account.
      client_reference_id: signedIn ? signedIn.id : 'demo-user',
      metadata: { app: 'llama' },
      success_url: `${origin}/success.html?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${origin}/#pricing`,
    };
    if (signedIn) sessionParams.metadata.supabase_user_id = signedIn.id;
    const customerEmail = customerEmailForCheckout({
      secretKey,
      country: countryParam(req),
      signedInEmail: signedIn && signedIn.email,
    });
    if (customerEmail) sessionParams.customer_email = customerEmail;
    const session = await stripe.checkout.sessions.create(sessionParams);

    if (!session || !session.url) {
      throw new Error('Stripe did not return a Checkout URL.');
    }

    if (req.method === 'POST') {
      sendJson(res, 200, { url: session.url });
      return;
    }
    res.statusCode = 303;
    res.setHeader('Location', session.url);
    res.setHeader('Cache-Control', 'no-store');
    res.end();
  } catch (err) {
    const message = err && err.message ? err.message : 'Unknown error';
    sendText(res, 500, `Could not start checkout. ${message}`);
  }
};
