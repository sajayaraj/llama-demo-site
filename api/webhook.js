const Stripe = require('stripe');
const subscribers = require('../db/subscribers');
const { PAYMENT_EVENTS, paymentRows } = require('../lib/payment-events');

const PREMIUM_STATUSES = new Set(['trialing', 'active']);

function stripeSignature(req) {
  const value = req.headers && req.headers['stripe-signature'];
  if (!value) return '';
  // Stripe-Signature is "t=...,v1=...,v0=...". Keep every comma-separated part.
  return Array.isArray(value) ? value.join(',') : String(value);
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

const HANDLED_EVENTS = new Set(
  [
    'checkout.session.completed',
    'customer.subscription.created',
    'customer.subscription.updated',
    'customer.subscription.deleted',
  ].concat(PAYMENT_EVENTS)
);

function objectIdFromEvent(event) {
  const object = event && event.data && event.data.object;
  return object && object.id ? object.id : null;
}

function peekUnsigned(payload) {
  try {
    const text = !payload ? '' : Buffer.isBuffer(payload) ? payload.toString('utf8') : String(payload);
    const json = JSON.parse(text);
    return { type: json.type || null, objectId: objectIdFromEvent(json) };
  } catch (err) {
    return { type: null, objectId: null };
  }
}

async function recordWebhook(entry) {
  try {
    await subscribers.logWebhookEvent(entry);
  } catch (err) {
    console.error('webhook log failed', err && err.message ? err.message : err);
  }
}

// Payment inserts never change the HTTP response. A subscriber update can
// still fail on its own; the payment row is recorded either way.
async function recordPayment(stripe, event) {
  let rows = [];
  try {
    rows = await paymentRows(event, stripe);
  } catch (err) {
    console.error('payment log failed', err && err.message ? err.message : err);
    return;
  }
  for (let i = 0; i < rows.length; i++) {
    if (!rows[i] || !rows[i].stripeObjectId) continue;
    try {
      await subscribers.upsertPayment(rows[i]);
    } catch (err) {
      console.error('payment log failed', err && err.message ? err.message : err);
    }
  }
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
    await recordWebhook({ status: 'ignored', error: 'Method not allowed.', httpStatus: 405 });
    sendJson(res, 405, { error: 'Method not allowed.' });
    return;
  }

  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!webhookSecret) {
    await recordWebhook({
      status: 'failed',
      error: 'STRIPE_WEBHOOK_SECRET is not set.',
      httpStatus: 500,
    });
    sendJson(res, 500, { error: 'Webhook is not configured. Set STRIPE_WEBHOOK_SECRET.' });
    return;
  }

  const secretKey = process.env.STRIPE_SECRET_KEY;
  if (!secretKey) {
    await recordWebhook({
      status: 'failed',
      error: 'STRIPE_SECRET_KEY is not set.',
      httpStatus: 500,
    });
    sendJson(res, 500, { error: 'Checkout is not configured. Set STRIPE_SECRET_KEY.' });
    return;
  }

  let payload = null;
  let event;
  try {
    payload = await rawBody(req);
    const signature = stripeSignature(req);
    const stripe = new Stripe(secretKey);
    event = stripe.webhooks.constructEvent(payload, signature, webhookSecret);
  } catch (err) {
    const message = err && err.message ? err.message : 'Invalid signature.';
    const peeked = peekUnsigned(payload);
    await recordWebhook({
      stripeEventId: null,
      type: peeked.type,
      status: 'bad_signature',
      error: message,
      objectId: peeked.objectId,
      httpStatus: 400,
    });
    sendJson(res, 400, { error: `Invalid signature. ${message}` });
    return;
  }

  console.log('stripe webhook', event.type);
  const objectId = objectIdFromEvent(event);
  const stripe = new Stripe(secretKey);
  let handlerError = null;
  try {
    await handleEvent(stripe, event);
  } catch (err) {
    handlerError = err;
  }

  await recordPayment(stripe, event);

  if (handlerError) {
    const message = handlerError.message ? handlerError.message : 'Unknown error';
    console.error('stripe webhook failed', event.type, message);
    await recordWebhook({
      stripeEventId: event.id || null,
      type: event.type,
      status: 'failed',
      error: message,
      objectId,
      httpStatus: 500,
    });
    sendJson(res, 500, { error: `Could not record the subscription. ${message}` });
    return;
  }

  await recordWebhook({
    stripeEventId: event.id || null,
    type: event.type,
    status: HANDLED_EVENTS.has(event.type) ? 'processed' : 'ignored',
    objectId,
    httpStatus: 200,
  });
  sendJson(res, 200, { received: true });
}

module.exports = handler;
module.exports.config = { api: { bodyParser: false } };
