const assert = require('assert');
const { Readable } = require('stream');
const Module = require('module');

const queries = [];
let failPayments = false;
let failSubscribers = false;

const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === '@neondatabase/serverless') {
    return {
      neon() {
        const sql = function () {
          throw new Error('unexpected tagged query');
        };
        sql.query = async function (text, params) {
          const statement = String(text);
          queries.push({ text: statement, params: params || [] });
          if (failPayments && statement.includes('INSERT INTO payments')) {
            throw new Error('db down');
          }
          if (failSubscribers && statement.includes('INSERT INTO subscribers')) {
            throw new Error('subscriber down');
          }
          return [];
        };
        return sql;
      },
    };
  }
  return originalLoad.apply(this, arguments);
};

process.env.STRIPE_SECRET_KEY = 'sk_test_signature_check';
process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test_secret';
process.env.DATABASE_URL = 'postgres://example.test/llama';

const Stripe = require('stripe');
const webhook = require('../api/webhook');
const { draftRows, paymentRows } = require('../lib/payment-events');

const loggedErrors = [];
const originalError = console.error;
console.error = function () {
  loggedErrors.push(Array.prototype.join.call(arguments, ' '));
  originalError.apply(console, arguments);
};

function request(body, signature) {
  const req = Readable.from([Buffer.from(body)]);
  req.method = 'POST';
  req.headers = signature ? { 'stripe-signature': signature } : {};
  return req;
}

function response() {
  return {
    statusCode: 0,
    headers: {},
    body: '',
    setHeader(name, value) {
      this.headers[name.toLowerCase()] = value;
    },
    end(body) {
      this.body = body == null ? '' : String(body);
    },
  };
}

function signed(event) {
  const payload = JSON.stringify(event);
  const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
  const header = stripe.webhooks.generateTestHeaderString({
    payload,
    secret: process.env.STRIPE_WEBHOOK_SECRET,
  });
  return { payload, header };
}

async function post(event, header) {
  const body = typeof event === 'string' ? event : signed(event);
  const payload = body.payload || event;
  const signature = body.header || header;
  const res = response();
  await webhook(request(payload, signature), res);
  return res;
}

function paymentInserts() {
  return queries.filter((query) => query.text.includes('INSERT INTO payments'));
}

function eventEnvelope(type, object, extra) {
  return Object.assign(
    {
      id: 'evt_' + type.replace(/\W/g, '_') + '_' + (object.id || 'x'),
      type,
      created: 1_700_000_000,
      livemode: false,
      data: { object },
    },
    extra || {}
  );
}

async function main() {
  const schema = queries.splice(0, queries.length);
  const created = await post(
    eventEnvelope('invoice.paid', {
      id: 'in_paid',
      object: 'invoice',
      customer: 'cus_paid',
      subscription: 'sub_paid',
      payment_intent: 'pi_paid',
      charge: 'ch_paid',
      amount_paid: 0,
      currency: 'USD',
      livemode: false,
      status: 'paid',
    })
  );
  assert.strictEqual(created.statusCode, 200, created.body);

  const createTable = schema.concat(queries).find((query) => query.text.includes('CREATE TABLE IF NOT EXISTS payments'));
  assert.ok(createTable, 'payments table is created with the rest of the schema');
  assert.match(createTable.text, /stripe_object_id text NOT NULL UNIQUE/);
  assert.match(createTable.text, /bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY/);
  assert.match(createTable.text, /amount bigint CHECK \(amount IS NULL OR amount >= 0\)/);
  assert.ok(
    schema.concat(queries).some((query) => query.text.includes('payments_stripe_customer_id_idx')),
    'customer lookups are indexed'
  );
  assert.ok(
    schema.concat(queries).every((query) => !query.text.includes('--')),
    'schema comments stay out of executed SQL'
  );

  const paid = paymentInserts();
  assert.strictEqual(paid.length, 1);
  assert.strictEqual(paid[0].params[0], 'in_paid');
  assert.strictEqual(paid[0].params[1], 'invoice.paid');
  assert.strictEqual(paid[0].params[2], 'paid');
  assert.strictEqual(paid[0].params[3], 0);
  assert.strictEqual(paid[0].params[4], 'usd');
  assert.strictEqual(paid[0].params[5], 'cus_paid');
  assert.strictEqual(paid[0].params[6], 'sub_paid');
  assert.strictEqual(paid[0].params[7], 'in_paid');
  assert.strictEqual(paid[0].params[16], false);
  assert.match(paid[0].text, /ON CONFLICT \(stripe_object_id\) DO UPDATE/);
  assert.match(paid[0].text, /EXCLUDED\.stripe_event_created >= payments\.stripe_event_created/);

  const webhookLog = queries.find((query) => query.text.includes('INSERT INTO webhook_events'));
  assert.ok(webhookLog);
  assert.strictEqual(webhookLog.params[2], 'processed');

  queries.length = 0;
  const again = await post(
    eventEnvelope('invoice.paid', {
      id: 'in_paid',
      object: 'invoice',
      customer: 'cus_paid',
      amount_paid: 8900,
      currency: 'usd',
      livemode: false,
    })
  );
  assert.strictEqual(again.statusCode, 200, again.body);
  const replay = paymentInserts();
  assert.strictEqual(replay.length, 1);
  assert.strictEqual(replay[0].params[0], 'in_paid');
  assert.strictEqual(replay[0].params[3], 8900);

  queries.length = 0;
  const ignored = await post(
    eventEnvelope('payment_intent.succeeded', {
      id: 'pi_paid',
      object: 'payment_intent',
      amount: 8900,
      currency: 'usd',
      customer: 'cus_paid',
    })
  );
  assert.strictEqual(ignored.statusCode, 200, ignored.body);
  assert.strictEqual(paymentInserts().length, 0, 'succeeded payment intents are not a second payment');
  const ignoredLog = queries.find((query) => query.text.includes('INSERT INTO webhook_events'));
  assert.strictEqual(ignoredLog.params[2], 'ignored');
  assert.deepStrictEqual(draftRows(eventEnvelope('checkout.session.completed', { id: 'cs_1' })), []);

  const basilPaid = draftRows(
    eventEnvelope('invoice.paid', {
      id: 'in_basil',
      object: 'invoice',
      customer: { id: 'cus_basil' },
      amount_paid: 80000,
      currency: 'eur',
      livemode: true,
      parent: { subscription_details: { subscription: 'sub_basil' } },
      payments: { data: [{ payment: { type: 'payment_intent', payment_intent: 'pi_basil' } }] },
    })
  );
  assert.strictEqual(basilPaid.length, 1);
  assert.strictEqual(basilPaid[0].stripeObjectId, 'in_basil');
  assert.strictEqual(basilPaid[0].subscriptionId, 'sub_basil');
  assert.strictEqual(basilPaid[0].stripeCustomerId, 'cus_basil');
  assert.strictEqual(basilPaid[0].paymentIntentId, 'pi_basil');
  assert.strictEqual(basilPaid[0].currency, 'eur');
  assert.strictEqual(basilPaid[0].livemode, true);
  assert.strictEqual(basilPaid[0].amount, 80000);

  queries.length = 0;
  const failedInvoice = await post(
    eventEnvelope('invoice.payment_failed', {
      id: 'in_fail',
      object: 'invoice',
      customer: 'cus_fail',
      subscription: 'sub_fail',
      payment_intent: 'pi_fail',
      amount_due: 8900,
      currency: 'usd',
      livemode: false,
      last_finalization_error: null,
    })
  );
  assert.strictEqual(failedInvoice.statusCode, 200, failedInvoice.body);
  assert.ok(queries.some((query) => query.text.includes('INSERT INTO subscribers')));

  const failedIntent = await post(
    eventEnvelope(
      'payment_intent.payment_failed',
      {
        id: 'pi_fail',
        object: 'payment_intent',
        amount: 8900,
        currency: 'usd',
        customer: 'cus_fail',
        invoice: 'in_fail',
        latest_charge: 'ch_fail',
        livemode: false,
        last_payment_error: {
          code: 'card_declined',
          decline_code: 'generic_decline',
          message: 'Your card was declined. Contact a@example.com about sk_test_secretvalue.',
          charge: 'ch_fail',
        },
      },
      { id: 'evt_pi_fail', created: 1_700_000_100 }
    )
  );
  assert.strictEqual(failedIntent.statusCode, 200, failedIntent.body);
  const failures = paymentInserts();
  assert.strictEqual(failures.length, 2);
  assert.strictEqual(failures[0].params[0], 'pi_fail');
  assert.strictEqual(failures[1].params[0], 'pi_fail');
  assert.strictEqual(failures[1].params[2], 'failed');
  assert.strictEqual(failures[1].params[7], 'in_fail');
  assert.strictEqual(failures[1].params[10], 'generic_decline');
  assert.match(failures[1].params[11], /a\*\*\*@example\.com/);
  assert.match(failures[1].params[11], /sk_\[redacted\]/);
  assert.doesNotMatch(failures[1].params[11], /sk_test_secretvalue/);

  const lookedUp = await paymentRows(
    eventEnvelope('invoice.payment_failed', {
      id: 'in_lookup',
      object: 'invoice',
      customer: 'cus_lookup',
      amount_due: 8900,
      currency: 'usd',
      parent: { type: 'subscription_details', subscription_details: { subscription: 'sub_lookup' } },
    }),
    {
      invoicePayments: {
        async list(params) {
          assert.strictEqual(params.invoice, 'in_lookup');
          return {
            data: [
              {
                created: 20,
                payment: {
                  payment_intent: {
                    id: 'pi_lookup',
                    latest_charge: 'ch_lookup',
                    last_payment_error: {
                      decline_code: 'insufficient_funds',
                      message: 'Insufficient funds.',
                    },
                  },
                },
              },
            ],
          };
        },
      },
    }
  );
  assert.strictEqual(lookedUp[0].stripeObjectId, 'pi_lookup');
  assert.notStrictEqual(lookedUp[0].stripeObjectId, 'in_lookup');
  assert.strictEqual(lookedUp[0].invoiceId, 'in_lookup');
  assert.strictEqual(lookedUp[0].subscriptionId, 'sub_lookup');
  assert.strictEqual(lookedUp[0].failureCode, 'insufficient_funds');
  assert.strictEqual(lookedUp[0].chargeId, 'ch_lookup');

  const alreadyPaid = await paymentRows(
    eventEnvelope('invoice.payment_failed', {
      id: 'in_later_paid',
      object: 'invoice',
      amount_due: 8900,
      currency: 'usd',
    }),
    {
      invoicePayments: {
        async list() {
          return {
            data: [
              {
                status: 'paid',
                created: 50,
                payment: { payment_intent: 'pi_success' },
              },
            ],
          };
        },
      },
    }
  );
  assert.strictEqual(alreadyPaid[0].stripeObjectId, 'in_later_paid');
  assert.strictEqual(alreadyPaid[0].paymentIntentId, null);

  const lookupFailed = await paymentRows(
    eventEnvelope('invoice.payment_failed', {
      id: 'in_nolink',
      object: 'invoice',
      amount_due: 100,
      currency: 'usd',
    }),
    {
      invoicePayments: {
        async list() {
          throw new Error('stripe unavailable');
        },
      },
    }
  );
  assert.strictEqual(lookupFailed[0].stripeObjectId, 'in_nolink');
  assert.ok(loggedErrors.some((line) => line.includes('payment log failed') && line.includes('stripe unavailable')));

  const linkedIntent = await paymentRows(
    eventEnvelope('payment_intent.payment_failed', {
      id: 'pi_nolink',
      object: 'payment_intent',
      amount: 500,
      currency: 'usd',
      customer: 'cus_nolink',
      last_payment_error: { code: 'card_declined', message: 'Declined.' },
    }),
    {
      invoicePayments: {
        async list(params) {
          assert.strictEqual(params.payment.payment_intent, 'pi_nolink');
          return { data: [{ invoice: 'in_from_pi' }] };
        },
      },
    }
  );
  assert.strictEqual(linkedIntent[0].stripeObjectId, 'pi_nolink');
  assert.strictEqual(linkedIntent[0].invoiceId, 'in_from_pi');
  assert.notStrictEqual(linkedIntent[0].stripeObjectId, 'in_from_pi');

  queries.length = 0;
  loggedErrors.length = 0;
  failPayments = true;
  const survived = await post(
    eventEnvelope('invoice.paid', {
      id: 'in_db_down',
      object: 'invoice',
      amount_paid: 8900,
      currency: 'usd',
      customer: 'cus_db',
      subscription: 'sub_db',
    })
  );
  failPayments = false;
  assert.strictEqual(survived.statusCode, 200, survived.body);
  assert.deepStrictEqual(JSON.parse(survived.body), { received: true });
  assert.ok(loggedErrors.some((line) => line.includes('payment log failed') && line.includes('db down')));
  assert.ok(queries.some((query) => query.text.includes('INSERT INTO webhook_events')));

  queries.length = 0;
  failSubscribers = true;
  const subscriberDown = await post(
    eventEnvelope('invoice.payment_failed', {
      id: 'in_sub_down',
      object: 'invoice',
      customer: 'cus_sub',
      subscription: 'sub_down',
      payment_intent: 'pi_sub_down',
      amount_due: 8900,
      currency: 'usd',
    })
  );
  failSubscribers = false;
  assert.strictEqual(subscriberDown.statusCode, 500, subscriberDown.body);
  assert.ok(paymentInserts().some((query) => query.params[0] === 'pi_sub_down'));

  const bad = signed(eventEnvelope('invoice.paid', { id: 'in_bad', amount_paid: 1, currency: 'usd' }));
  queries.length = 0;
  const rejected = await post(bad.payload, bad.header.split(',')[0].trim());
  assert.strictEqual(rejected.statusCode, 400, rejected.body);
  assert.strictEqual(paymentInserts().length, 0);

  queries.length = 0;
  const refunded = await post(
    eventEnvelope('charge.refunded', {
      id: 'ch_ref',
      object: 'charge',
      amount: 8900,
      amount_refunded: 8900,
      currency: 'usd',
      customer: 'cus_ref',
      invoice: 'in_ref',
      payment_intent: 'pi_ref',
      refunded: true,
      refunds: {
        data: [
          {
            id: 're_ref',
            object: 'refund',
            amount: 8900,
            currency: 'usd',
            status: 'succeeded',
            charge: 'ch_ref',
            payment_intent: 'pi_ref',
          },
        ],
      },
    })
  );
  assert.strictEqual(refunded.statusCode, 200, refunded.body);
  const updatedRefund = await post(
    eventEnvelope(
      'refund.updated',
      {
        id: 're_ref',
        object: 'refund',
        amount: 8900,
        currency: 'usd',
        status: 'succeeded',
        charge: 'ch_ref',
        payment_intent: 'pi_ref',
      },
      { created: 1_700_000_200 }
    )
  );
  assert.strictEqual(updatedRefund.statusCode, 200, updatedRefund.body);
  const refundRows = paymentInserts();
  assert.strictEqual(refundRows.length, 2);
  assert.strictEqual(refundRows[0].params[0], 're_ref');
  assert.strictEqual(refundRows[0].params[5], 'cus_ref');
  assert.strictEqual(refundRows[0].params[7], 'in_ref');
  assert.strictEqual(refundRows[1].params[0], 're_ref');
  assert.strictEqual(refundRows[1].params[1], 'refund.updated');

  const missingRefund = await paymentRows(
    eventEnvelope('charge.refunded', {
      id: 'ch_empty',
      object: 'charge',
      amount_refunded: 100,
      currency: 'usd',
      refunds: { data: [] },
    })
  );
  assert.deepStrictEqual(missingRefund, []);
  assert.ok(loggedErrors.some((line) => line.includes('ch_empty had no refund id')));

  const failedRefund = draftRows(
    eventEnvelope('refund.failed', {
      id: 're_fail',
      object: 'refund',
      amount: 400,
      currency: 'usd',
      status: 'failed',
      failure_reason: 'expired_or_canceled_card',
      charge: 'ch_fail_ref',
      payment_intent: 'pi_fail_ref',
    })
  );
  assert.strictEqual(failedRefund[0].stripeObjectId, 're_fail');
  assert.strictEqual(failedRefund[0].status, 'failed');
  assert.strictEqual(failedRefund[0].failureCode, 'expired_or_canceled_card');

  queries.length = 0;
  const opened = await post(
    eventEnvelope('charge.dispute.created', {
      id: 'dp_1',
      object: 'dispute',
      amount: 8900,
      currency: 'usd',
      reason: 'fraudulent',
      status: 'needs_response',
      charge: 'ch_disp',
      payment_intent: 'pi_disp',
      livemode: false,
    })
  );
  assert.strictEqual(opened.statusCode, 200, opened.body);
  const closed = await post(
    eventEnvelope(
      'charge.dispute.closed',
      {
        id: 'dp_1',
        object: 'dispute',
        amount: 8900,
        currency: 'usd',
        reason: 'fraudulent',
        status: 'lost',
        charge: { id: 'ch_disp', customer: 'cus_disp', invoice: 'in_disp' },
        payment_intent: 'pi_disp',
        livemode: false,
      },
      { id: 'evt_dp_closed', created: 1_700_000_300 }
    )
  );
  assert.strictEqual(closed.statusCode, 200, closed.body);
  const disputes = paymentInserts();
  assert.strictEqual(disputes.length, 2);
  assert.strictEqual(disputes[0].params[0], 'dp_1');
  assert.strictEqual(disputes[0].params[2], 'needs_response');
  assert.strictEqual(disputes[0].params[12], 'fraudulent');
  assert.strictEqual(disputes[0].params[13], 'needs_response');
  assert.strictEqual(disputes[1].params[0], 'dp_1');
  assert.strictEqual(disputes[1].params[1], 'charge.dispute.closed');
  assert.strictEqual(disputes[1].params[2], 'lost');
  assert.strictEqual(disputes[1].params[13], 'lost');
  assert.strictEqual(disputes[1].params[5], 'cus_disp');
  assert.strictEqual(disputes[1].params[7], 'in_disp');

  const updatedDispute = draftRows(
    eventEnvelope('charge.dispute.updated', {
      id: 'dp_1',
      object: 'dispute',
      amount: 8900,
      currency: 'usd',
      reason: 'fraudulent',
      status: 'under_review',
      charge: 'ch_disp',
      payment_intent: 'pi_disp',
    })
  );
  assert.strictEqual(updatedDispute[0].stripeObjectId, 'dp_1');
  assert.strictEqual(updatedDispute[0].disputeStatus, 'under_review');

  console.error = originalError;
  console.log('payment webhook rows');
}

main().catch((err) => {
  console.error = originalError;
  console.error(err);
  process.exit(1);
});
