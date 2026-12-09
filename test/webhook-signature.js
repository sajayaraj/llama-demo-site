const assert = require('assert');
const { Readable } = require('stream');
const Module = require('module');

const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === '@neondatabase/serverless') {
    return {
      neon() {
        const sql = function () {
          throw new Error('unexpected tagged query');
        };
        sql.query = async function () {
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

function request(body, signature) {
  const req = Readable.from([Buffer.from(body)]);
  req.method = 'POST';
  req.headers = { 'stripe-signature': signature };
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

async function main() {
  const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
  const payload = JSON.stringify({
    id: 'evt_test_signature',
    type: 'customer.created',
    data: { object: { id: 'cus_test' } },
  });
  const header = stripe.webhooks.generateTestHeaderString({
    payload,
    secret: process.env.STRIPE_WEBHOOK_SECRET,
  });

  assert.ok(header.includes(','), 'generated signature header should include a comma');
  assert.notStrictEqual(header.split(',')[0].trim(), header);

  const accepted = response();
  await webhook(request(payload, header), accepted);
  assert.strictEqual(accepted.statusCode, 200, accepted.body);
  assert.deepStrictEqual(JSON.parse(accepted.body), { received: true });

  const truncated = response();
  await webhook(request(payload, header.split(',')[0].trim()), truncated);
  assert.strictEqual(truncated.statusCode, 400, truncated.body);
  assert.match(truncated.body, /Invalid signature/);

  console.log('signed webhook accepted');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
