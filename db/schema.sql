-- Subscribers recorded from Stripe webhooks.
-- db/subscribers.js runs this on first use. Keep the two in sync.

CREATE TABLE IF NOT EXISTS subscribers (
  id serial PRIMARY KEY,
  email text,
  stripe_customer_id text UNIQUE,
  stripe_subscription_id text UNIQUE,
  plan text,
  status text,
  is_premium boolean,
  current_period_end timestamptz,
  checkout_session_id text,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

CREATE INDEX IF NOT EXISTS subscribers_checkout_session_id_idx
  ON subscribers (checkout_session_id);

-- Every /api/webhook request. Created on first use with the table above.
CREATE TABLE IF NOT EXISTS webhook_events (
  id serial PRIMARY KEY,
  stripe_event_id text UNIQUE,
  type text,
  received_at timestamptz DEFAULT now(),
  status text,
  error text,
  object_id text,
  http_status integer
);

-- Accounts. A subscriber row can exist before a password; signup with that email sets one.
CREATE TABLE IF NOT EXISTS users (
  id serial PRIMARY KEY,
  email text UNIQUE NOT NULL,
  password_hash text NOT NULL,
  created_at timestamptz DEFAULT now()
);

-- Every /api/status check. Emails stored here are masked.
CREATE TABLE IF NOT EXISTS api_logs (
  id serial PRIMARY KEY,
  created_at timestamptz DEFAULT now(),
  route text,
  session_id text,
  result text,
  error text,
  http_status integer
);
