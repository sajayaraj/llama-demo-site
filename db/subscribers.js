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

module.exports = {
  upsertSubscriber,
  findByCheckoutSessionId,
};
