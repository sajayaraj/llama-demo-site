-- Subscribers, webhook events, API logs, and payment outcomes.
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

CREATE INDEX IF NOT EXISTS subscribers_email_status_idx
  ON subscribers (lower(email), lower(status));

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

-- One row per payment outcome. stripe_object_id is the paid invoice id,
-- the failed PaymentIntent id, the refund id, or the dispute id.
-- amount is Stripe's minor unit (cents for USD).
CREATE TABLE IF NOT EXISTS payments (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  stripe_object_id text NOT NULL UNIQUE,
  event_type text NOT NULL,
  status text NOT NULL,
  amount bigint CHECK (amount IS NULL OR amount >= 0),
  currency text,
  stripe_customer_id text,
  subscription_id text,
  invoice_id text,
  payment_intent_id text,
  charge_id text,
  failure_code text,
  failure_message text,
  dispute_reason text,
  dispute_status text,
  stripe_event_id text,
  stripe_event_created timestamptz,
  livemode boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS payments_stripe_customer_id_idx
  ON payments (stripe_customer_id)
  WHERE stripe_customer_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS payments_subscription_id_idx
  ON payments (subscription_id)
  WHERE subscription_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS payments_invoice_id_idx
  ON payments (invoice_id)
  WHERE invoice_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS payments_stripe_event_id_idx
  ON payments (stripe_event_id)
  WHERE stripe_event_id IS NOT NULL;
