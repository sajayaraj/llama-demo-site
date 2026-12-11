const fs = require('fs');
const path = require('path');
const { neon } = require('@neondatabase/serverless');

const SCHEMA_SQL = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');

let sqlClient = null;
let schemaReady = null;

function connectionString() {
  return process.env.DATABASE_URL || process.env.STORAGE_URL || '';
}

function getSql() {
  const databaseUrl = connectionString();
  if (!databaseUrl) {
    throw new Error('DATABASE_URL or STORAGE_URL is not set.');
  }
  if (!sqlClient) sqlClient = neon(databaseUrl);
  return sqlClient;
}

function schemaStatements() {
  return SCHEMA_SQL
    .split('\n')
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n')
    .split(';')
    .map((statement) => statement.trim())
    .filter(Boolean);
}

function ensureSchema(sql) {
  if (!schemaReady) {
    schemaReady = (async () => {
      for (const statement of schemaStatements()) {
        await sql.query(statement);
      }
    })().catch((err) => {
      schemaReady = null;
      throw err;
    });
  }
  return schemaReady;
}

function isUniqueViolation(err) {
  const code = err && (err.code || (err.sourceError && err.sourceError.code));
  return code === '23505';
}

async function upsertSubscriber(row) {
  if (!row.stripeSubscriptionId) {
    throw new Error('Cannot record a subscriber without a subscription id.');
  }

  const sql = getSql();
  await ensureSchema(sql);

  const values = [
    row.email || null,
    row.stripeCustomerId || null,
    row.stripeSubscriptionId,
    row.plan || null,
    row.status || null,
    Boolean(row.isPremium),
    row.currentPeriodEnd || null,
    row.checkoutSessionId || null,
  ];

  const insert = `
    INSERT INTO subscribers (
      email,
      stripe_customer_id,
      stripe_subscription_id,
      plan,
      status,
      is_premium,
      current_period_end,
      checkout_session_id,
      updated_at
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now())
    ON CONFLICT (stripe_subscription_id) DO UPDATE SET
      email = COALESCE(EXCLUDED.email, subscribers.email),
      stripe_customer_id = COALESCE(EXCLUDED.stripe_customer_id, subscribers.stripe_customer_id),
      plan = COALESCE(EXCLUDED.plan, subscribers.plan),
      status = EXCLUDED.status,
      is_premium = EXCLUDED.is_premium,
      current_period_end = COALESCE(EXCLUDED.current_period_end, subscribers.current_period_end),
      checkout_session_id = COALESCE(EXCLUDED.checkout_session_id, subscribers.checkout_session_id),
      updated_at = now()
  `;

  try {
    await sql.query(insert, values);
  } catch (err) {
    if (!isUniqueViolation(err) || !row.stripeCustomerId) throw err;
    await sql.query(
      `
      UPDATE subscribers SET
        email = COALESCE($1, email),
        stripe_subscription_id = $2,
        plan = COALESCE($3, plan),
        status = $4,
        is_premium = $5,
        current_period_end = COALESCE($6, current_period_end),
        checkout_session_id = COALESCE($7, checkout_session_id),
        updated_at = now()
      WHERE stripe_customer_id = $8
      `,
      [
        values[0],
        values[2],
        values[3],
        values[4],
        values[5],
        values[6],
        values[7],
        values[1],
      ]
    );
  }
}

async function findEntitledByEmail(email) {
  const sql = getSql();
  await ensureSchema(sql);
  const rows = await sql.query(
    `
    SELECT plan, status, is_premium, checkout_session_id, stripe_customer_id, stripe_subscription_id
    FROM subscribers
    WHERE lower(email) = lower($1)
      AND lower(status) IN ('active', 'trialing')
    ORDER BY updated_at DESC, id DESC
    LIMIT 1
    `,
    [email]
  );
  return rows[0] || null;
}

async function findLatestByEmail(email) {
  const sql = getSql();
  await ensureSchema(sql);
  const rows = await sql.query(
    `
    SELECT plan, status, is_premium, checkout_session_id, stripe_customer_id
    FROM subscribers
    WHERE lower(email) = lower($1)
    ORDER BY id DESC
    LIMIT 1
    `,
    [email]
  );
  return rows[0] || null;
}

async function findByCheckoutSessionId(sessionId) {
  const sql = getSql();
  await ensureSchema(sql);
  const rows = await sql.query(
    `
    SELECT email, plan, status, is_premium
    FROM subscribers
    WHERE checkout_session_id = $1
    ORDER BY id DESC
    LIMIT 1
    `,
    [sessionId]
  );
  return rows[0] || null;
}

function scrub(value) {
  if (value == null || value === '') return null;
  return String(value)
    .replace(/postgres(?:ql)?:\/\/\S+/gi, '[redacted]')
    .replace(/sk_(?:test|live)_[A-Za-z0-9]+/g, 'sk_[redacted]')
    .replace(/whsec_[A-Za-z0-9]+/g, 'whsec_[redacted]')
    .replace(
      /([A-Za-z0-9._%+-])[A-Za-z0-9._%+-]*@([A-Za-z0-9.-]+\.[A-Za-z]{2,})/g,
      '$1***@$2'
    )
    .slice(0, 500);
}

function scrubRow(row) {
  const copy = Object.assign({}, row);
  ['error', 'result', 'type', 'object_id', 'session_id'].forEach((key) => {
    if (copy[key] != null) copy[key] = scrub(copy[key]);
  });
  return copy;
}

async function logWebhookEvent(entry) {
  const sql = getSql();
  await ensureSchema(sql);
  await sql.query(
    `
    INSERT INTO webhook_events (
      stripe_event_id, type, status, error, object_id, http_status
    ) VALUES ($1, $2, $3, $4, $5, $6)
    ON CONFLICT (stripe_event_id) DO UPDATE SET
      type = EXCLUDED.type,
      status = EXCLUDED.status,
      error = EXCLUDED.error,
      object_id = EXCLUDED.object_id,
      http_status = EXCLUDED.http_status,
      received_at = now()
    `,
    [
      entry.stripeEventId || null,
      entry.type || null,
      entry.status,
      scrub(entry.error),
      entry.objectId || null,
      entry.httpStatus,
    ]
  );
}

async function logStatusCheck(entry) {
  const sql = getSql();
  await ensureSchema(sql);
  await sql.query(
    `
    INSERT INTO api_logs (route, session_id, result, error, http_status)
    VALUES ($1, $2, $3, $4, $5)
    `,
    [
      entry.route || '/api/status',
      entry.sessionId || null,
      scrub(entry.result),
      scrub(entry.error),
      entry.httpStatus,
    ]
  );
}

async function listRecentLogs() {
  const sql = getSql();
  await ensureSchema(sql);
  const webhookEvents = await sql.query(
    `
    SELECT id, stripe_event_id, type, received_at, status, error, object_id, http_status
    FROM webhook_events
    ORDER BY received_at DESC, id DESC
    LIMIT 50
    `
  );
  const apiLogs = await sql.query(
    `
    SELECT id, created_at, route, session_id, result, error, http_status
    FROM api_logs
    ORDER BY created_at DESC, id DESC
    LIMIT 50
    `
  );
  return {
    webhook_events: webhookEvents.map(scrubRow),
    api_logs: apiLogs.map(scrubRow),
  };
}

async function upsertPayment(row) {
  if (!row || !row.stripeObjectId) {
    throw new Error('Cannot record a payment without a Stripe object id.');
  }

  const sql = getSql();
  await ensureSchema(sql);
  await sql.query(
    `
    INSERT INTO payments (
      stripe_object_id,
      event_type,
      status,
      amount,
      currency,
      stripe_customer_id,
      subscription_id,
      invoice_id,
      payment_intent_id,
      charge_id,
      failure_code,
      failure_message,
      dispute_reason,
      dispute_status,
      stripe_event_id,
      stripe_event_created,
      livemode,
      updated_at
    ) VALUES (
      $1, $2, $3, $4, $5, $6, $7, $8, $9, $10,
      $11, $12, $13, $14, $15, $16, $17, now()
    )
    ON CONFLICT (stripe_object_id) DO UPDATE SET
      event_type = EXCLUDED.event_type,
      status = EXCLUDED.status,
      amount = COALESCE(EXCLUDED.amount, payments.amount),
      currency = COALESCE(EXCLUDED.currency, payments.currency),
      stripe_customer_id = COALESCE(EXCLUDED.stripe_customer_id, payments.stripe_customer_id),
      subscription_id = COALESCE(EXCLUDED.subscription_id, payments.subscription_id),
      invoice_id = COALESCE(EXCLUDED.invoice_id, payments.invoice_id),
      payment_intent_id = COALESCE(EXCLUDED.payment_intent_id, payments.payment_intent_id),
      charge_id = COALESCE(EXCLUDED.charge_id, payments.charge_id),
      failure_code = COALESCE(EXCLUDED.failure_code, payments.failure_code),
      failure_message = COALESCE(EXCLUDED.failure_message, payments.failure_message),
      dispute_reason = COALESCE(EXCLUDED.dispute_reason, payments.dispute_reason),
      dispute_status = COALESCE(EXCLUDED.dispute_status, payments.dispute_status),
      stripe_event_id = EXCLUDED.stripe_event_id,
      stripe_event_created = COALESCE(EXCLUDED.stripe_event_created, payments.stripe_event_created),
      livemode = EXCLUDED.livemode,
      updated_at = now()
    WHERE payments.stripe_event_created IS NULL
       OR EXCLUDED.stripe_event_created IS NULL
       OR EXCLUDED.stripe_event_created >= payments.stripe_event_created
    `,
    [
      row.stripeObjectId,
      row.eventType,
      row.status,
      row.amount == null ? null : row.amount,
      row.currency || null,
      row.stripeCustomerId || null,
      row.subscriptionId || null,
      row.invoiceId || null,
      row.paymentIntentId || null,
      row.chargeId || null,
      scrub(row.failureCode),
      scrub(row.failureMessage),
      row.disputeReason || null,
      row.disputeStatus || null,
      row.stripeEventId || null,
      row.stripeEventCreated || null,
      Boolean(row.livemode),
    ]
  );
}

module.exports = {
  upsertSubscriber,
  upsertPayment,
  findByCheckoutSessionId,
  findEntitledByEmail,
  findLatestByEmail,
  logWebhookEvent,
  logStatusCheck,
  listRecentLogs,
};
