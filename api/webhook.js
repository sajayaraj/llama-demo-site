const Stripe = require('stripe');
const subscribers = require('../db/subscribers');

const PREMIUM_STATUSES = new Set(['trialing', 'active']);

function headerValue(req, name) {
  const value = req.headers && req.headers[name];
  if (!value) return '';
  const first = Array.isArray(value) ? value[0] : value;
  return String(first).split(',')[0].trim();
}

function sendJson(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(body));
}

async function rawBody(req) {
  if (Buffer.isBuffer(req.body)) return req.body;
  if (typeof req.body === 'string') return Buffer.from(req.body);

  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buf.length;
    if (size > 1000000) throw new Error('Webhook body is too large.');
    chunks.push(buf);
  }
  return Buffer.concat(chunks);
}

function idOf(value) {
  if (!value) return null;
  return typeof value === 'string' ? value : value.id || null;
}

function planFromSubscription(subscription) {
  const item = subscription.items && subscription.items.data && subscription.items.data[0];
  const price = item && item.price;
  const interval = price && price.recurring && price.recurring.interval;
  if (interval === 'year') return 'yearly';
  if (interval === 'month') return 'monthly';
  return null;
}

function periodEnd(subscription) {
  const item = subscription.items && subscription.items.data && subscription.items.data[0];
  // Newer Stripe API versions put current_period_end on the subscription item.
  const unix = (item && item.current_period_end) || subscription.current_period_end;
  if (!unix) return null;
  return new Date(unix * 1000).toISOString();
}

function rowFromSubscription(subscription, extra) {
  const status = subscription.status || null;
  return {
    email: (extra && extra.email) || null,
    stripeCustomerId: idOf(subscription.customer) || (extra && extra.customerId) || null,
    stripeSubscriptionId: subscription.id,
    plan: planFromSubscription(subscription),
    status,
    isPremium: PREMIUM_STATUSES.has(status),
    currentPeriodEnd: periodEnd(subscription),
    checkoutSessionId: (extra && extra.checkoutSessionId) || null,
  };
}

function invoiceSubscriptionId(invoice) {
  const direct = idOf(invoice.subscription);
  if (direct) return direct;
  const parent = invoice.parent && invoice.parent.subscription_details;
  return parent ? idOf(parent.subscription) : null;
}

async function onCheckoutCompleted(stripe, session) {
  const subscriptionId = idOf(session.subscription);
  if (!subscriptionId) {
    throw new Error('Checkout session has no subscription.');
  }
  const subscription = await stripe.subscriptions.retrieve(subscriptionId);
  const email =
    (session.customer_details && session.customer_details.email) ||
    session.customer_email ||
    null;
  await subscribers.upsertSubscriber(
    rowFromSubscription(subscription, {
      email,
      customerId: idOf(session.customer),
      checkoutSessionId: session.id,
    })
  );
}

async function onSubscriptionEvent(subscription) {
  await subscribers.upsertSubscriber(rowFromSubscription(subscription));
}

async function onPaymentFailed(invoice) {
  const subscriptionId = invoiceSubscriptionId(invoice);
  if (!subscriptionId) {
    throw new Error('Invoice has no subscription.');
  }
  await subscribers.upsertSubscriber({
    stripeCustomerId: idOf(invoice.customer),
    stripeSubscriptionId: subscriptionId,
    status: 'past_due',
    isPremium: false,
  });
}

async function handleEvent(stripe, event) {
  const object = event.data && event.data.object;
  switch (event.type) {
    case 'checkout.session.completed':
      await onCheckoutCompleted(stripe, object);
      return;
    case 'customer.subscription.created':
    case 'customer.subscription.updated':
    case 'customer.subscription.deleted':
      await onSubscriptionEvent(object);
      return;
    case 'invoice.payment_failed':
      await onPaymentFailed(object);
      return;
    default:
      return;
  }
}

async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    sendJson(res, 405, { error: 'Method not allowed.' });
    return;
  }

  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!webhookSecret) {
    sendJson(res, 500, { error: 'Webhook is not configured. Set STRIPE_WEBHOOK_SECRET.' });
    return;
  }

  const secretKey = process.env.STRIPE_SECRET_KEY;
  if (!secretKey) {
    sendJson(res, 500, { error: 'Checkout is not configured. Set STRIPE_SECRET_KEY.' });
    return;
  }

  let event;
  try {
    const payload = await rawBody(req);
    const signature = headerValue(req, 'stripe-signature');
    const stripe = new Stripe(secretKey);
    event = stripe.webhooks.constructEvent(payload, signature, webhookSecret);
  } catch (err) {
    const message = err && err.message ? err.message : 'Invalid signature.';
    sendJson(res, 400, { error: `Invalid signature. ${message}` });
    return;
  }

  console.log('stripe webhook', event.type);

  try {
    const stripe = new Stripe(secretKey);
    await handleEvent(stripe, event);
    sendJson(res, 200, { received: true });
  } catch (err) {
    const message = err && err.message ? err.message : 'Unknown error';
    console.error('stripe webhook failed', event.type, message);
    sendJson(res, 500, { error: `Could not record the subscription. ${message}` });
  }
}

module.exports = handler;
module.exports.config = { api: { bodyParser: false } };
