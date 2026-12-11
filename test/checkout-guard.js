const assert = require('assert');
const { Readable } = require('stream');
const Module = require('module');
const {
  entitledSubscription,
  portalPath,
  planFromSubscription,
} = require('../lib/subscription-guard');

function stripeSubscription(status, interval) {
  return {
    id: 'sub_' + status,
    status: status,
    customer: 'cus_ada',
    items: {
      data: [{ price: { recurring: { interval: interval } } }],
    },
  };
}

(async () => {
  assert.strictEqual(planFromSubscription(stripeSubscription('active', 'year')), 'yearly');
  assert.strictEqual(planFromSubscription(stripeSubscription('active', 'month')), 'monthly');
  assert.strictEqual(
    portalPath('Ada@Example.com', 'cs_test_abc'),
    '/api/portal?session_id=cs_test_abc'
  );
  assert.strictEqual(
    portalPath('Ada@Example.com', ''),
    '/api/portal?email=ada%40example.com'
  );

  const dbActive = {
    status: 'active',
    plan: 'monthly',
    stripe_customer_id: 'cus_db',
    stripe_subscription_id: 'sub_db',
    checkout_session_id: 'cs_test_db',
  };
  let stripeLists = 0;
  const fromDb = await entitledSubscription({
    email: 'Ada@Example.com',
    stripe: {
      customers: { list: async () => { stripeLists += 1; return { data: [] }; } },
      subscriptions: { list: async () => { stripeLists += 1; return { data: [] }; } },
    },
    findEntitledByEmail: async () => dbActive,
    upsertSubscriber: async () => { throw new Error('should not save'); },
  });
  assert.strictEqual(fromDb.source, 'database');
  assert.strictEqual(fromDb.status, 'active');
  assert.strictEqual(fromDb.plan, 'monthly');
  assert.strictEqual(fromDb.checkoutSessionId, 'cs_test_db');
  assert.strictEqual(stripeLists, 0);

  let saved = null;
  const fromStripe = await entitledSubscription({
    email: 'ada@example.com',
    stripe: {
      customers: {
        async list(params) {
          assert.strictEqual(params.email, 'ada@example.com');
          return { data: [{ id: 'cus_ada' }] };
        },
      },
      subscriptions: {
        async list(params) {
          assert.strictEqual(params.customer, 'cus_ada');
          if (params.status === 'trialing') return { data: [stripeSubscription('trialing', 'year')] };
          return { data: [] };
        },
      },
    },
    findEntitledByEmail: async () => null,
    upsertSubscriber: async (row) => { saved = row; },
  });
  assert.strictEqual(fromStripe.source, 'stripe');
  assert.strictEqual(fromStripe.status, 'trialing');
  assert.strictEqual(fromStripe.plan, 'yearly');
  assert.strictEqual(saved.stripeSubscriptionId, 'sub_trialing');
  assert.strictEqual(saved.isPremium, true);
  assert.strictEqual(saved.email, 'ada@example.com');

  const pastDueOnly = await entitledSubscription({
    email: 'ada@example.com',
    stripe: {
      customers: { list: async () => ({ data: [{ id: 'cus_ada' }] }) },
      subscriptions: { list: async () => ({ data: [] }) },
    },
    findEntitledByEmail: async () => null,
  });
  assert.strictEqual(pastDueOnly, null);

  await assert.rejects(
    () => entitledSubscription({
      email: 'ada@example.com',
      stripe: {
        customers: { list: async () => ({ data: [] }) },
        subscriptions: { list: async () => ({ data: [] }) },
      },
      findEntitledByEmail: async () => { throw new Error('db down'); },
    }),
    /db down/
  );

  const recovered = await entitledSubscription({
    email: 'ada@example.com',
    stripe: {
      customers: { list: async () => ({ data: [{ id: 'cus_ada' }] }) },
      subscriptions: {
        list: async (params) => (
          params.status === 'active' ? { data: [stripeSubscription('active', 'month')] } : { data: [] }
        ),
      },
    },
    findEntitledByEmail: async () => { throw new Error('db down'); },
    upsertSubscriber: async () => { throw new Error('save failed'); },
  });
  assert.strictEqual(recovered.status, 'active');
  assert.strictEqual(recovered.source, 'stripe');

  console.log('subscription-guard ok');
})().then(() => runHandler()).catch((err) => {
  console.error(err);
  process.exit(1);
});

function runHandler() {
  const queries = [];
  let entitledRows = [];
  let customers = [];
  let subscriptions = [];
  let createCount = 0;
  let createdParams = [];
  const users = {
    'token-ada': { id: 'user_ada', email: 'Ada@Example.com' },
  };

  const originalLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    if (request === '@neondatabase/serverless') {
      return {
        neon() {
          const sql = function () {
            throw new Error('unexpected tagged query');
          };
          sql.query = async function (text, params) {
            queries.push({ text: String(text), params: params || [] });
            if (String(text).includes("IN ('active', 'trialing')")) return entitledRows.slice();
            return [];
          };
          return sql;
        },
      };
    }
    if (request === '@supabase/supabase-js') {
      return {
        createClient() {
          return {
            auth: {
              getUser: async (token) => {
                const user = users[token];
                if (!user) return { data: { user: null }, error: { message: 'bad' } };
                return { data: { user: user }, error: null };
              },
            },
          };
        },
      };
    }
    if (request === 'stripe') {
      return function Stripe() {
        return {
          checkout: {
            sessions: {
              create: async (params) => {
                createCount += 1;
                createdParams.push(params);
                return { id: 'cs_test_new', url: 'https://checkout.stripe.test/c/pay/cs_test_new' };
              },
            },
          },
          customers: {
            list: async (params) => ({
              data: customers.filter((customer) => customer.email === params.email),
            }),
          },
          subscriptions: {
            list: async (params) => ({
              data: subscriptions.filter((sub) => (
                sub.customer === params.customer && sub.status === params.status
              )).slice(0, params.limit || 1),
            }),
          },
        };
      };
    }
    return originalLoad.apply(this, arguments);
  };

  process.env.STRIPE_SECRET_KEY = 'sk_test_guard';
  process.env.DATABASE_URL = 'postgres://example.test/llama';
  delete require.cache[require.resolve('../db/subscribers')];

  const checkout = require('../api/checkout');
  const subscription = require('../api/subscription');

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

  function request(method, url, token) {
    const req = Readable.from([]);
    req.method = method;
    req.url = url;
    req.headers = { host: 'llama.test', 'x-forwarded-proto': 'https' };
    if (token) req.headers.authorization = 'Bearer ' + token;
    return req;
  }

  async function call(handler, method, url, token) {
    const res = response();
    await handler(request(method, url, token), res);
    let json = null;
    try { json = res.body ? JSON.parse(res.body) : null; } catch (err) { json = null; }
    return { status: res.statusCode, headers: res.headers, body: res.body, json: json };
  }

  function reset() {
    queries.length = 0;
    entitledRows = [];
    customers = [];
    subscriptions = [];
    createCount = 0;
    createdParams = [];
  }

  return (async () => {
    reset();
    entitledRows = [{
      plan: 'monthly',
      status: 'active',
      is_premium: true,
      checkout_session_id: 'cs_test_existing',
      stripe_customer_id: 'cus_db',
      stripe_subscription_id: 'sub_db',
    }];
    const blockedPost = await call(checkout, 'POST', '/api/checkout?plan=yearly', 'token-ada');
    assert.strictEqual(blockedPost.status, 409);
    assert.strictEqual(blockedPost.json.already_subscribed, true);
    assert.strictEqual(blockedPost.json.status, 'active');
    assert.strictEqual(blockedPost.json.plan, 'monthly');
    assert.strictEqual(blockedPost.json.portal_url, '/api/portal?session_id=cs_test_existing');
    assert.strictEqual(createCount, 0, 'active subscriber must not open Checkout');
    assert.ok(queries.some((query) => query.text.includes("IN ('active', 'trialing')")));
    assert.ok(queries.some((query) => query.params[0] === 'ada@example.com'));

    reset();
    entitledRows = [{
      plan: 'yearly',
      status: 'trialing',
      is_premium: true,
      checkout_session_id: null,
      stripe_customer_id: 'cus_db',
      stripe_subscription_id: 'sub_trial',
    }];
    const blockedGet = await call(checkout, 'GET', '/api/checkout?plan=monthly', 'token-ada');
    assert.strictEqual(blockedGet.status, 303);
    assert.strictEqual(blockedGet.headers.location, '/api/portal?email=ada%40example.com');
    assert.strictEqual(createCount, 0, 'trialing GET must not open Checkout');

    reset();
    customers = [{ id: 'cus_ada', email: 'ada@example.com' }];
    subscriptions = [stripeSubscription('trialing', 'year')];
    const stripeBlock = await call(checkout, 'POST', '/api/checkout?plan=monthly', 'token-ada');
    assert.strictEqual(stripeBlock.status, 409);
    assert.strictEqual(stripeBlock.json.status, 'trialing');
    assert.strictEqual(stripeBlock.json.plan, 'yearly');
    assert.strictEqual(stripeBlock.json.already_subscribed, true);
    assert.strictEqual(createCount, 0, 'Stripe trialing subscriber must not open Checkout');
    assert.ok(queries.some((query) => query.text.includes('INSERT INTO subscribers')));

    reset();
    const fresh = await call(checkout, 'POST', '/api/checkout?plan=monthly', 'token-ada');
    assert.strictEqual(fresh.status, 200);
    assert.strictEqual(fresh.json.url, 'https://checkout.stripe.test/c/pay/cs_test_new');
    assert.strictEqual(createCount, 1);
    assert.strictEqual(createdParams[0].customer_email, 'ada@example.com');
    assert.strictEqual(createdParams[0].mode, 'subscription');
    assert.strictEqual(createdParams[0].metadata.supabase_user_id, 'user_ada');

    reset();
    const anonymous = await call(checkout, 'GET', '/api/checkout?plan=monthly');
    assert.strictEqual(anonymous.status, 303);
    assert.strictEqual(anonymous.headers.location, 'https://checkout.stripe.test/c/pay/cs_test_new');
    assert.strictEqual(createCount, 1);
    assert.strictEqual(createdParams[0].client_reference_id, 'demo-user');

    reset();
    const badToken = await call(checkout, 'POST', '/api/checkout?plan=monthly', 'nope');
    assert.strictEqual(badToken.status, 401);
    assert.strictEqual(createCount, 0);

    reset();
    entitledRows = [{
      plan: 'monthly',
      status: 'active',
      is_premium: true,
      checkout_session_id: 'cs_test_existing',
      stripe_customer_id: 'cus_db',
      stripe_subscription_id: 'sub_db',
    }];
    const me = await call(subscription, 'GET', '/api/subscription', 'token-ada');
    assert.strictEqual(me.status, 200);
    assert.strictEqual(me.json.is_premium, true);
    assert.strictEqual(me.json.status, 'active');
    assert.strictEqual(me.json.plan, 'monthly');
    assert.strictEqual(me.json.portal_url, '/api/portal?session_id=cs_test_existing');
    assert.strictEqual(createCount, 0);

    reset();
    const unpaid = await call(subscription, 'GET', '/api/subscription', 'token-ada');
    assert.strictEqual(unpaid.status, 200);
    assert.strictEqual(unpaid.json.found, false);
    assert.strictEqual(unpaid.json.is_premium, false);
    assert.strictEqual(createCount, 0);

    const loggedOut = await call(subscription, 'GET', '/api/subscription');
    assert.strictEqual(loggedOut.status, 401);

    console.log('checkout-guard ok');
  })();
}
