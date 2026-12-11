// Payment rows recorded from Stripe webhooks.
// A successful subscription charge is invoice.paid only. Checkout completion
// and payment_intent.succeeded describe that same invoice, so they are not
// stored again. A failed attempt is keyed by its PaymentIntent id, and both
// failure events update that row. Refunds are keyed by refund id. Disputes
// are keyed by dispute id so created, updated, and closed change one row.

const PAYMENT_EVENTS = [
  'invoice.paid',
  'invoice.payment_failed',
  'payment_intent.payment_failed',
  'charge.refunded',
  'refund.created',
  'refund.updated',
  'refund.failed',
  'charge.refund.updated',
  'charge.dispute.created',
  'charge.dispute.updated',
  'charge.dispute.closed',
];

const PAYMENT_EVENT_TYPES = new Set(PAYMENT_EVENTS);
const LOOKUP_TIMEOUT_MS = 4000;

function idOf(value) {
  if (!value) return null;
  return typeof value === 'string' ? value : value.id || null;
}

function minorAmount(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null;
  return Math.trunc(value);
}

function currencyOf(value) {
  if (!value || typeof value !== 'string') return null;
  return value.toLowerCase();
}

function livemodeOf(event, object) {
  if (object && object.livemode != null) return Boolean(object.livemode);
  if (event && event.livemode != null) return Boolean(event.livemode);
  return false;
}

function eventCreated(event) {
  if (!event || typeof event.created !== 'number' || !Number.isFinite(event.created)) return null;
  return new Date(event.created * 1000).toISOString();
}

function blankRow(event, object) {
  return {
    stripeObjectId: object && object.id ? object.id : null,
    eventType: event.type,
    status: null,
    amount: null,
    currency: currencyOf(object && object.currency),
    stripeCustomerId: idOf(object && object.customer),
    subscriptionId: null,
    invoiceId: null,
    paymentIntentId: null,
    chargeId: null,
    failureCode: null,
    failureMessage: null,
    disputeReason: null,
    disputeStatus: null,
    stripeEventId: event.id || null,
    stripeEventCreated: eventCreated(event),
    livemode: livemodeOf(event, object),
  };
}

function invoiceSubscriptionId(invoice) {
  const direct = idOf(invoice.subscription);
  if (direct) return direct;
  const parent = invoice.parent && invoice.parent.subscription_details;
  return parent ? idOf(parent.subscription) : null;
}

function paymentIntentFromInvoice(invoice) {
  if (invoice.payment_intent) return invoice.payment_intent;
  const payments = invoice.payments && invoice.payments.data;
  if (!Array.isArray(payments)) return null;
  for (let i = 0; i < payments.length; i++) {
    const payment = payments[i] && payments[i].payment;
    if (payment && payment.payment_intent) return payment.payment_intent;
  }
  return null;
}

function chargeFromInvoice(invoice) {
  if (invoice.charge) return invoice.charge;
  const payments = invoice.payments && invoice.payments.data;
  if (!Array.isArray(payments)) return null;
  for (let i = 0; i < payments.length; i++) {
    const payment = payments[i] && payments[i].payment;
    if (payment && payment.charge) return payment.charge;
  }
  return null;
}

function failureFromError(err) {
  if (!err || typeof err !== 'object') return { code: null, message: null, chargeId: null };
  return {
    code: err.decline_code || err.code || null,
    message: err.message || null,
    chargeId: idOf(err.charge),
  };
}

function applyFailure(row, failure) {
  if (!failure) return;
  if (failure.code) row.failureCode = failure.code;
  if (failure.message) row.failureMessage = failure.message;
  if (failure.chargeId && !row.chargeId) row.chargeId = failure.chargeId;
}

function invoicePaidRow(event, invoice) {
  const row = blankRow(event, invoice);
  row.status = 'paid';
  row.amount = minorAmount(invoice.amount_paid);
  row.subscriptionId = invoiceSubscriptionId(invoice);
  row.invoiceId = invoice.id;
  row.paymentIntentId = idOf(paymentIntentFromInvoice(invoice));
  row.chargeId = idOf(chargeFromInvoice(invoice));
  return row;
}

function invoiceFailedRow(event, invoice) {
  const row = blankRow(event, invoice);
  const pi = paymentIntentFromInvoice(invoice);
  row.stripeObjectId = idOf(pi) || invoice.id;
  row.status = 'failed';
  row.amount = minorAmount(
    typeof invoice.amount_due === 'number' ? invoice.amount_due : invoice.amount_remaining
  );
  row.subscriptionId = invoiceSubscriptionId(invoice);
  row.invoiceId = invoice.id;
  row.paymentIntentId = idOf(pi);
  row.chargeId = idOf(chargeFromInvoice(invoice));
  applyFailure(row, failureFromError(invoice.last_finalization_error));
  if (pi && typeof pi === 'object') applyFailure(row, failureFromError(pi.last_payment_error));
  return row;
}

function paymentIntentFailedRow(event, pi) {
  const row = blankRow(event, pi);
  const failure = failureFromError(pi.last_payment_error);
  row.status = 'failed';
  row.amount = minorAmount(pi.amount);
  row.invoiceId = idOf(pi.invoice);
  row.paymentIntentId = pi.id;
  row.chargeId = failure.chargeId || idOf(pi.latest_charge);
  applyFailure(row, failure);
  return row;
}

function refundRow(event, refund, extra) {
  const row = blankRow(event, refund);
  const more = extra || {};
  row.status = refund.status || (refund.failure_reason ? 'failed' : 'succeeded');
  row.amount = minorAmount(refund.amount);
  row.currency = currencyOf(refund.currency) || more.currency || null;
  row.stripeCustomerId = row.stripeCustomerId || more.customerId || null;
  row.invoiceId = more.invoiceId || null;
  row.paymentIntentId = idOf(refund.payment_intent);
  row.chargeId = idOf(refund.charge);
  if (refund.failure_reason) row.failureCode = refund.failure_reason;
  return row;
}

function refundsFromCharge(event, charge) {
  const refunds = charge.refunds && charge.refunds.data;
  if (!Array.isArray(refunds)) return [];
  return refunds
    .filter((refund) => refund && refund.id)
    .map((refund) =>
      refundRow(event, refund, {
        customerId: idOf(charge.customer),
        currency: currencyOf(charge.currency),
        invoiceId: idOf(charge.invoice),
      })
    );
}

function disputeRow(event, dispute) {
  const row = blankRow(event, dispute);
  row.status = dispute.status || 'needs_response';
  row.amount = minorAmount(dispute.amount);
  row.paymentIntentId = idOf(dispute.payment_intent);
  row.chargeId = idOf(dispute.charge);
  row.disputeReason = dispute.reason || null;
  row.disputeStatus = dispute.status || null;
  const charge = dispute.charge;
  if (charge && typeof charge === 'object') {
    row.stripeCustomerId = row.stripeCustomerId || idOf(charge.customer);
    row.invoiceId = idOf(charge.invoice);
  }
  return row;
}

function draftRows(event) {
  const object = event && event.data && event.data.object;
  if (!event || !PAYMENT_EVENT_TYPES.has(event.type) || !object || !object.id) return [];

  switch (event.type) {
    case 'invoice.paid':
      return [invoicePaidRow(event, object)];
    case 'invoice.payment_failed':
      return [invoiceFailedRow(event, object)];
    case 'payment_intent.payment_failed':
      return [paymentIntentFailedRow(event, object)];
    case 'charge.refunded':
      return refundsFromCharge(event, object);
    case 'refund.created':
    case 'refund.updated':
    case 'refund.failed':
    case 'charge.refund.updated':
      return [refundRow(event, object)];
    case 'charge.dispute.created':
    case 'charge.dispute.updated':
    case 'charge.dispute.closed':
      return [disputeRow(event, object)];
    default:
      return [];
  }
}

function pickInvoicePayment(list) {
  const data = (list && list.data) || [];
  let best = null;
  for (let i = 0; i < data.length; i++) {
    const entry = data[i];
    const piId = entry && entry.payment && idOf(entry.payment.payment_intent);
    if (!piId) continue;
    if (!best || (entry.created || 0) >= (best.created || 0)) best = entry;
  }
  return best;
}

async function lookupInvoicePayment(stripe, invoiceId) {
  if (!stripe || typeof stripe.invoicePayments !== 'object' || !stripe.invoicePayments || !invoiceId) {
    return null;
  }
  const listed = await stripe.invoicePayments.list(
    { invoice: invoiceId, limit: 10 },
    { timeout: LOOKUP_TIMEOUT_MS }
  );
  return pickInvoicePayment(listed);
}

async function lookupInvoiceId(stripe, paymentIntentId) {
  if (!stripe || typeof stripe.invoicePayments !== 'object' || !stripe.invoicePayments || !paymentIntentId) {
    return null;
  }
  const listed = await stripe.invoicePayments.list(
    {
      payment: { type: 'payment_intent', payment_intent: paymentIntentId },
      limit: 1,
    },
    { timeout: LOOKUP_TIMEOUT_MS }
  );
  const entry = listed && listed.data && listed.data[0];
  return entry ? idOf(entry.invoice) : null;
}

async function enrich(rows, event, stripe) {
  if (!stripe || !rows.length) return rows;
  try {
    if (event.type === 'invoice.payment_failed' && rows[0] && !rows[0].paymentIntentId) {
      const found = await lookupInvoicePayment(stripe, rows[0].invoiceId);
      const pi = found && found.payment && found.payment.payment_intent;
      const piId = idOf(pi);
      // A later successful attempt is a different row (the invoice). Do not
      // mark that PaymentIntent failed when a stale failure event is retried.
      if (piId && found.status !== 'paid') {
        rows[0].stripeObjectId = piId;
        rows[0].paymentIntentId = piId;
        if (typeof pi === 'object') {
          applyFailure(rows[0], failureFromError(pi.last_payment_error));
          if (!rows[0].chargeId) rows[0].chargeId = idOf(pi.latest_charge);
        }
        if (!rows[0].chargeId && found.payment) rows[0].chargeId = idOf(found.payment.charge);
      }
    }
    if (event.type === 'payment_intent.payment_failed' && rows[0] && !rows[0].invoiceId) {
      const invoiceId = await lookupInvoiceId(stripe, rows[0].paymentIntentId);
      if (invoiceId) rows[0].invoiceId = invoiceId;
    }
  } catch (err) {
    console.error('payment log failed', err && err.message ? err.message : err);
  }
  return rows;
}

async function paymentRows(event, stripe) {
  const rows = draftRows(event);
  if (event && event.type === 'charge.refunded' && rows.length === 0) {
    const object = event.data && event.data.object;
    const id = object && object.id ? object.id : 'unknown';
    console.error('payment log failed', 'charge.refunded ' + id + ' had no refund id.');
  }
  return enrich(rows, event, stripe);
}

module.exports = {
  PAYMENT_EVENTS,
  draftRows,
  paymentRows,
};
