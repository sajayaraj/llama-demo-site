const Stripe = require('stripe');

const MONTHLY_PRICE_ID = 'price_1UkSHBBuLl8i1vUwA0AnMbgF';
const YEARLY_PRODUCT_ID = 'prod_Vm5tQx9cE0Z88W';
const USD = { monthly: 89, yearly: 800 };
const CACHE_MS = 60 * 1000;
const EUROZONE = new Set([
  'AT', 'BE', 'BG', 'HR', 'CY', 'EE', 'FI', 'FR', 'DE', 'GR', 'IE', 'IT',
  'LV', 'LT', 'LU', 'MT', 'NL', 'PT', 'SK', 'SI', 'ES',
]);

const cache = new Map();

function headerValue(req, name) {
  const value = req.headers && req.headers[name];
  if (!value) return '';
  const first = Array.isArray(value) ? value[0] : value;
  return String(first).split(',')[0].trim();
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

function countryCode(raw) {
  const code = String(raw || '').trim().toUpperCase();
  return /^[A-Z]{2}$/.test(code) ? code : '';
}

function visitorCountry(req) {
  return countryCode(queryParam(req, 'country')) || countryCode(headerValue(req, 'x-vercel-ip-country')) || 'US';
}

function sendJson(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=60');
  res.end(JSON.stringify(body));
}

function majorUnits(unitAmount) {
  return Math.round(Number(unitAmount) / 100);
}

function eurOption(price) {
  const options = price && price.currency_options;
  const eur = options && options.eur;
  if (!eur || eur.unit_amount == null) return null;
  return majorUnits(eur.unit_amount);
}

async function eurPerUsd() {
  const response = await fetch('https://api.frankfurter.dev/v1/latest?base=USD&symbols=EUR');
  if (!response.ok) throw new Error('FX rate unavailable');
  const body = await response.json();
  const rate = body && body.rates && body.rates.EUR;
  if (!rate) throw new Error('FX rate unavailable');
  return rate;
}

async function yearlyPrice(stripe) {
  const listed = await stripe.prices.list({
    product: YEARLY_PRODUCT_ID,
    active: true,
    limit: 100,
    expand: ['data.currency_options'],
  });
  const yearly = (listed.data || []).find((price) => price.recurring && price.recurring.interval === 'year');
  if (yearly) return yearly;
  const product = await stripe.products.retrieve(YEARLY_PRODUCT_ID);
  const id = typeof product.default_price === 'string' ? product.default_price : product.default_price && product.default_price.id;
  if (!id) throw new Error('No yearly price found.');
  return stripe.prices.retrieve(id, { expand: ['currency_options'] });
}

function usdPayload(country) {
  return {
    country,
    currency: 'USD',
    approximate: false,
    monthly: { amount: USD.monthly, currency: 'USD' },
    yearly: { amount: USD.yearly, currency: 'USD' },
  };
}

module.exports = async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    sendJson(res, 405, { error: 'Method not allowed.' });
    return;
  }

  const country = visitorCountry(req);
  const currency = EUROZONE.has(country) ? 'EUR' : 'USD';
  const cached = cache.get(country + ':' + currency);
  if (cached && Date.now() - cached.at < CACHE_MS) {
    sendJson(res, 200, cached.body);
    return;
  }

  if (currency === 'USD') {
    const body = usdPayload(country);
    cache.set(country + ':' + currency, { at: Date.now(), body });
    sendJson(res, 200, body);
    return;
  }

  const secretKey = process.env.STRIPE_SECRET_KEY;
  try {
    if (!secretKey) throw new Error('STRIPE_SECRET_KEY is not set.');
    const stripe = new Stripe(secretKey);
    const monthly = await stripe.prices.retrieve(MONTHLY_PRICE_ID, { expand: ['currency_options'] });
    const yearly = await yearlyPrice(stripe);
    const monthlyEur = eurOption(monthly);
    const yearlyEur = eurOption(yearly);
    let body;
    if (monthlyEur != null && yearlyEur != null) {
      body = {
        country,
        currency: 'EUR',
        approximate: false,
        monthly: { amount: monthlyEur, currency: 'EUR' },
        yearly: { amount: yearlyEur, currency: 'EUR' },
      };
    } else {
      const rate = await eurPerUsd();
      const monthlyAmount = Math.round(USD.monthly * rate);
      const yearlyAmount = Math.round(USD.yearly * rate);
      body = {
        country,
        currency: 'EUR',
        approximate: true,
        monthly: { amount: monthlyAmount, currency: 'EUR' },
        yearly: { amount: yearlyAmount, currency: 'EUR' },
      };
    }
    cache.set(country + ':' + currency, { at: Date.now(), body });
    sendJson(res, 200, body);
  } catch (err) {
    sendJson(res, 200, usdPayload(country));
  }
};
