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

function isPremiumAccount(row) {
  if (!row) return false;
  const status = row.status || '';
  if (status !== 'trialing' && status !== 'active') return false;
  if (row.current_period_end) {
    const end = new Date(row.current_period_end).getTime();
    if (!Number.isNaN(end) && end <= Date.now()) return false;
  }
  return true;
}

async function findUserByEmail(email) {
  const sql = getSql();
  await ensureSchema(sql);
  const rows = await sql.query(
    'SELECT email, password_hash FROM users WHERE lower(email) = lower($1) LIMIT 1',
    [email]
  );
  return rows[0] || null;
}

async function createUser(email, passwordHash) {
  const sql = getSql();
  await ensureSchema(sql);
  await sql.query(
    'INSERT INTO users (email, password_hash) VALUES ($1, $2)',
    [email, passwordHash]
  );
}

async function findLatestByEmail(email) {
  const sql = getSql();
  await ensureSchema(sql);
  const rows = await sql.query(
    `
    SELECT plan, status, is_premium, current_period_end, checkout_session_id, stripe_customer_id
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

module.exports = {
  upsertSubscriber,
  findByCheckoutSessionId,
  findLatestByEmail,
  findUserByEmail,
  createUser,
  isPremiumAccount,
  logWebhookEvent,
  logStatusCheck,
  listRecentLogs,
};
