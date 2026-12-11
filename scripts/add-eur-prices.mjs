import { createRequire } from 'module';
import Stripe from 'stripe';

const require = createRequire(import.meta.url);
const { MONTHLY_PRICE_ID, YEARLY_USD_MAJOR, activeYearlyPrice } = require('../lib/llama-prices.js');
const USD = { monthly: 89, yearly: YEARLY_USD_MAJOR };

const secretKey = process.env.STRIPE_SECRET_KEY || '';
if (!secretKey.startsWith('sk_test_')) {
  console.error('Set STRIPE_SECRET_KEY to the sk_test_ key used by the site, then re-run.');
  process.exit(1);
}

const stripe = new Stripe(secretKey);

async function eurPerUsd() {
  const response = await fetch('https://api.frankfurter.dev/v1/latest?base=USD&symbols=EUR');
  if (!response.ok) throw new Error('Could not load the USD to EUR rate (' + response.status + ').');
  const body = await response.json();
  const rate = body && body.rates && body.rates.EUR;
  if (!rate) throw new Error('The FX response did not include EUR.');
  return rate;
}

function wholeEuros(usd, rate) {
  return Math.round(usd * rate);
}

async function ensureEur(priceId, euros) {
  const unitAmount = euros * 100;
  const current = await stripe.prices.retrieve(priceId, { expand: ['currency_options'] });
  const existing = current.currency_options && current.currency_options.eur && current.currency_options.eur.unit_amount;
  if (existing === unitAmount) {
    console.log(priceId + ' already has EUR ' + euros);
    return;
  }
  await stripe.prices.update(priceId, {
    currency_options: { eur: { unit_amount: unitAmount } },
  });
  console.log(priceId + ' EUR set to ' + euros + ' (unit_amount ' + unitAmount + ')');
}

async function main() {
  const rate = await eurPerUsd();
  const monthlyEuros = wholeEuros(USD.monthly, rate);
  const yearlyEuros = wholeEuros(USD.yearly, rate);
  console.log('USD→EUR ' + rate + ' on this run → monthly €' + monthlyEuros + ', yearly €' + yearlyEuros);

  const yearlyId = (await activeYearlyPrice(stripe)).id;

  await ensureEur(MONTHLY_PRICE_ID, monthlyEuros);
  await ensureEur(yearlyId, yearlyEuros);

  const session = await stripe.checkout.sessions.create({
    mode: 'subscription',
    line_items: [{ price: MONTHLY_PRICE_ID, quantity: 1 }],
    subscription_data: { trial_period_days: 2 },
    customer_email: 'test+location_FR@example.com',
    success_url: 'https://llama-demo-site.vercel.app/success.html?session_id={CHECKOUT_SESSION_ID}',
    cancel_url: 'https://llama-demo-site.vercel.app/#pricing',
  });
  const full = await stripe.checkout.sessions.retrieve(session.id, { expand: ['line_items'] });
  const line = full.line_items && full.line_items.data && full.line_items.data[0];
  console.log(JSON.stringify({
    session: session.id,
    currency: full.currency,
    amount_total: full.amount_total,
    presentment: full.presentment_details || null,
    line_currency: line && line.currency,
    line_amount: line && (line.amount_subtotal || line.amount_total),
  }));
}

main().catch((err) => {
  console.error(err && err.message ? err.message : err);
  process.exit(1);
});
