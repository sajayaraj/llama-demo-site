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
