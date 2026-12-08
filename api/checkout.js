const Stripe = require('stripe');

const PRICE_ID = 'price_1UkSHBBuLl8i1vUwA0AnMbgF';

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

function countryParam(req) {
  if (req.query && req.query.country != null) {
    const value = req.query.country;
    return Array.isArray(value) ? String(value[0]) : String(value);
  }
  if (!req.url) return '';
  try {
    return new URL(req.url, 'http://localhost').searchParams.get('country') || '';
  } catch (err) {
    return '';
  }
}

// Stripe test mode treats test+location_CC@example.com as a customer in that country.
function testLocationEmail(req, secretKey) {
  if (!String(secretKey).startsWith('sk_test_')) return null;
  const country = countryParam(req);
  if (!/^[A-Za-z]{2}$/.test(country)) return null;
  return `test+location_${country.toUpperCase()}@example.com`;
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
    const sessionParams = {
      mode: 'subscription',
      line_items: [{ price: PRICE_ID, quantity: 1 }],
      success_url: `${origin}/success.html?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${origin}/#pricing`,
    };
    const customerEmail = testLocationEmail(req, secretKey);
    if (customerEmail) sessionParams.customer_email = customerEmail;
    const session = await stripe.checkout.sessions.create(sessionParams);

    if (!session || !session.url) {
      throw new Error('Stripe did not return a Checkout URL.');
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
