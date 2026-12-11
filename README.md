# Llama

Static demo landing page for Llama Inc., a fictional AI travel planner.

The **Subscribe** buttons go to `/api/checkout?plan=monthly` (Llama Plus at $89/month) or `/api/checkout?plan=yearly` ($800/year). Both plans include a 2-day free trial. Monthly uses price `price_1UkSHBBuLl8i1vUwA0AnMbgF` ($89, every month) on product `prod_Vm0HnUUH3g0t49`. Yearly lists the active prices on product `prod_Vm5tQx9cE0Z88W` (Plus Yearly) and uses the one whose `recurring.interval` is `year`. It does not use that product's default price when the default bills monthly. After payment, Stripe sends the visitor to `success.html`.

Plus Yearly in the Stripe sandbox is price `price_1UkXi6BuLl8i1vUw6W5ZHwoG`: $800.00 USD, `recurring.interval` `month`. That interval cannot be edited. Checkout will not use it. Create a new Price on `prod_Vm5tQx9cE0Z88W` for $800.00 USD recurring yearly, then deactivate `price_1UkXi6BuLl8i1vUw6W5ZHwoG`. No Vercel environment variable selects the yearly price. Until that yearly Price exists, `/api/checkout?plan=yearly` returns an error instead of billing $800 a month.

In test mode, a two-letter `country` code previews Adaptive Pricing in that currency. France:

- Landing page: https://llama-demo-site.vercel.app/?country=FR
- Monthly checkout: https://llama-demo-site.vercel.app/api/checkout?plan=monthly&country=FR
- Yearly checkout: https://llama-demo-site.vercel.app/api/checkout?plan=yearly&country=FR

The landing page reads `/api/price` and shows the EUR amounts stored on the Stripe prices. To set those test-mode amounts from today's USD→EUR rate:

```
STRIPE_SECRET_KEY=sk_test_... node scripts/add-eur-prices.mjs
```

Use the same `sk_test_` key as the site. Live keys ignore `country`.

## Deploy on Vercel (Hobby)

1. Import this repository in [Vercel](https://vercel.com). The free Hobby plan is enough.
2. In the project settings, add an environment variable:
   - **Name:** `STRIPE_SECRET_KEY`
   - **Value:** your Stripe **test** secret key (`sk_test_...`)
3. Deploy.

Do not commit the secret key. Opening the site as static files (or on GitHub Pages) will not run the function; use the Vercel deployment to try Checkout.

## Subscribers and premium

After payment, Stripe calls `/api/webhook`, which records the subscriber in Postgres and sets `is_premium` when the subscription is `trialing` or `active`. `success.html` shows “Setting up Llama Plus…”, then unlocks the premium tools or tells the visitor a confirmation email is on the way. That email is copy only; nothing is sent. The checkout session id is saved in the browser so the home page can show Llama Plus as active, or as a locked preview. Premium visitors can open Stripe's Customer portal from **Manage subscription** in the header (`/api/portal`). Save the Customer portal in the Stripe Dashboard (test mode) and allow cancellation and payment-method updates before that link will work. The portal's link back to the site returns to `/?from=portal`, which shows a short welcome banner and scrolls to the Llama Plus section. Stripe keeps that query string on `return_url`; a `#` fragment is not a reliable return target.

Checkout does not require an account. A direct link such as `/api/checkout?plan=monthly&country=FR` is still a GET and still starts Stripe Checkout for someone who is not signed in. If the visitor is already signed in and does not have Llama Plus, **Subscribe** sends their access token and Checkout uses that account's email, so the webhook records the subscription on that email.

A signed-in visitor whose subscription is `active` or `trialing` does not see the Subscribe buttons. The pricing section shows that Llama Plus is active or trialing, the current plan, and **Manage subscription**, which opens the Customer portal. `POST /api/checkout` with that visitor's access token — and `GET /api/checkout` when the same token is sent — checks `subscribers` and, if the database has no active or trialing row, Stripe. Either match returns the portal link and does not create a Checkout session.

After Checkout is complete, the success page verifies the Stripe session on the server. If the visitor was not signed in, the server creates or reuses the Supabase user for the email on that session and the page signs them in. They can log out. Checkout does not ask for a password, so they come back from **Log in** with **Email me a sign-in link**.

**Get started free** did not collect an email. It now opens create-account. The confirmation link signs them in. If they are already signed in, the button reads **You're signed in**.

## Accounts (Supabase Auth)

**Log in** in the header opens email and password sign-in, and a switch to create an account. Supabase Auth stores the password and the session. The header shows the signed-in email. **Log out** ends that session.

Sign-up sends Supabase's confirmation email. The link returns to this site (`emailRedirectTo` is the current origin plus `/`) and the page signs the visitor in. A short password, a wrong password, and an email that already has an account each get their own message.

The browser reads `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` from `GET /api/auth-config`. Those values are public. If they are unset, the site uses the Llama demo project (`https://bxtogiimkoalqgrlxuwu.supabase.co`). A key that looks like a secret is ignored in that response.

Signing someone in from a verified Checkout session uses `SUPABASE_SECRET_KEY` on the server only. The repo does not contain that key, and `/api/auth-config` does not return it.

In the Vercel project settings, add:

- **Name:** `SUPABASE_URL`  
  **Value:** `https://bxtogiimkoalqgrlxuwu.supabase.co`
- **Name:** `SUPABASE_PUBLISHABLE_KEY`  
  **Value:** the publishable key (`sb_publishable_...`)
- **Name:** `SUPABASE_SECRET_KEY`  
  **Value:** the secret key (`sb_secret_...`), or the legacy service-role key

In the Supabase dashboard, open **Project Settings → API Keys** and copy the **secret** key. Do not put that key in a `NEXT_PUBLIC_` variable or in the browser.

In the Supabase dashboard, open **Authentication → URL Configuration** for project `bxtogiimkoalqgrlxuwu`:

- **Site URL:** `https://llama-demo-site.vercel.app`
- **Redirect URLs:**
  - `https://llama-demo-site.vercel.app/**`
  - `http://localhost:3000/**`
  - `http://127.0.0.1:3000/**`
  - `https://*-.vercel.app/**` (preview deployments)

Until those are saved, confirmation links fall back to the project Site URL, which starts as `http://localhost:3000`.

The built-in mailer only delivers to members of the Supabase organization, and only about two messages an hour. Other addresses fail as not authorized. For a real inbox, use a team member's email or set up custom SMTP under **Authentication → Emails**. Email confirmation stays on (`mailer_autoconfirm` is false).

`npm test` checks the webhook signature, payment rows, the sign-in messages, the public config, the checkout sign-in rules, that an active or trialing subscriber cannot start another Checkout session, that the Customer portal returns to `/?from=portal`, that the payment support line appears once on the success page, and that yearly Checkout refuses a monthly price. `npm run bundle-auth` rebuilds `vendor/supabase.js` from `@supabase/supabase-js` after a version bump.

1. In the Vercel project, open **Storage**, create a **Neon Postgres** database, and connect it to this project. A default connection sets `DATABASE_URL`. This project's Neon integration uses the `STORAGE` prefix, so the connection string is `STORAGE_URL`. The app reads `DATABASE_URL`, then `STORAGE_URL`. `subscribers`, `webhook_events`, `api_logs`, and `payments` are created on first use (`db/schema.sql`). You do not need to run that file by hand. To create `payments` yourself in the Neon SQL editor, run the `payments` statements from `db/schema.sql`.
2. In the Stripe Dashboard, open **Developers → Webhooks → Add endpoint**. Set the endpoint URL to `https://llama-demo-site.vercel.app/api/webhook` and select these events:
   - `checkout.session.completed`
   - `customer.subscription.created`
   - `customer.subscription.updated`
   - `customer.subscription.deleted`
   - `invoice.payment_failed`
   - `invoice.paid`
   - `payment_intent.payment_failed`
   - `charge.refunded`
   - `refund.created`
   - `refund.updated`
   - `refund.failed`
   - `charge.dispute.created`
   - `charge.dispute.updated`
   - `charge.dispute.closed`
3. Copy the endpoint signing secret into the Vercel environment variable `STRIPE_WEBHOOK_SECRET`, then redeploy.

To test locally, forward events at the Stripe CLI (use the `whsec_...` secret it prints as `STRIPE_WEBHOOK_SECRET`):

```
stripe listen --forward-to localhost:3000/api/webhook
```

## Payments

`/api/webhook` upserts one `payments` row per outcome. A paid subscription invoice is stored from `invoice.paid` (the Checkout session and `payment_intent.succeeded` are the same payment, so they are not stored again). A failed attempt is one row keyed by the PaymentIntent: `invoice.payment_failed` and `payment_intent.payment_failed` update that row, including the failure code and message. Refunds are one row per refund id (`refund.created`, `refund.updated`, `refund.failed`, and `charge.refunded` when the charge includes the refund). Dispute created, updated, and closed update the same dispute row, including the reason and status. Delivering an event again updates that row. Amounts are minor units. If the insert fails, the error is logged and the webhook response is unchanged. Signature verification is unchanged.

Checkout includes a 2-day trial, so the first invoice is often $0 and does not charge the card. In the Stripe Dashboard, open the subscription and end the trial (or advance a test clock) before expecting a charge, a decline, or a dispute. Use any future expiry and any CVC.

- `4242 4242 4242 4242` — the renewal charge succeeds. `invoice.paid` upserts a row with status `paid`.
- `4000 0000 0000 0341` — the card attaches, and the renewal charge fails. The two failure events upsert one row with status `failed` and a failure code.
- `4000 0000 0000 0259` — the charge succeeds and Stripe opens a fraudulent dispute during the payment. `charge.dispute.created` upserts a row with reason `fraudulent`. In the dispute's evidence, submit `winning_evidence` or `losing_evidence` to close it; `charge.dispute.closed` updates that same row.

Refund a successful charge from the Dashboard. `refund.created` and `charge.refunded` upsert one row for that refund id. `refund.updated` and `refund.failed` change its status.

```sql
SELECT stripe_object_id, event_type, status, amount, currency,
       failure_code, dispute_reason, dispute_status, stripe_event_id
FROM payments
ORDER BY id DESC
LIMIT 20;
```

## Request logs

Every `/api/webhook` request is stored in `webhook_events` (`processed`, `ignored`, `failed`, or `bad_signature`). Every `/api/status` check is stored in `api_logs` with the session id, result, and error. Open `/logs.html` or `GET /api/logs` for the latest 50 of each, newest first. Emails are masked (`s***@example.com`). Secrets are not stored. A logging failure does not change the webhook's signature response.
