# Llama

Static demo landing page for Llama Inc., a fictional AI travel planner.

The **Subscribe** buttons go to `/api/checkout?plan=monthly` (Llama Plus at $89/month) or `/api/checkout?plan=yearly` ($800/year). Both plans include a 2-day free trial. Monthly uses price `price_1UkSHBBuLl8i1vUwA0AnMbgF`. Yearly lists the active prices on product `prod_Vm5tQx9cE0Z88W` and uses the one that recurs yearly, or that product's default price if none do. After payment, Stripe sends the visitor to `success.html`.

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
2. In the project settings, add environment variables:
   - **Name:** `STRIPE_SECRET_KEY` — your Stripe **test** secret key (`sk_test_...`)
   - **Name:** `SESSION_SECRET` — a random string of at least 16 characters, used to sign the login cookie
3. Deploy.

Do not commit the secret key. Opening the site as static files (or on GitHub Pages) will not run the function; use the Vercel deployment to try Checkout.

## Subscribers and premium

After payment, Stripe calls `/api/webhook`, which records the subscriber in Postgres and sets `is_premium` when the subscription is `trialing` or `active`. `success.html` shows “Setting up Llama Plus…”, then unlocks the premium tools or tells the visitor a confirmation email is on the way. That email is copy only; nothing is sent. Accounts live in the `users` table (`db/migrate-users.sql`, also created on first use). Sign up with email and a password of at least 8 characters. Passwords are hashed with Node `scrypt`. The session is an httpOnly, Secure, SameSite=Lax cookie signed with `SESSION_SECRET`. `GET /api/me` reads that cookie and the latest `subscribers` row for the email: `trialing` and `active` (and not past `current_period_end`) are premium. Checkout uses the logged-in email. **Manage subscription** calls `/api/portal`, which requires the session and looks up the Stripe customer on the server. Save the Customer portal in the Stripe Dashboard (test mode) and allow cancellation and payment-method updates before that link will work. An existing subscriber email with no password can set one by signing up with that same email.

1. In the Vercel project, open **Storage**, create a **Neon Postgres** database, and connect it to this project. A default connection sets `DATABASE_URL`. This project's Neon integration uses the `STORAGE` prefix, so the connection string is `STORAGE_URL`. The app reads `DATABASE_URL`, then `STORAGE_URL`. `subscribers`, `webhook_events`, and `api_logs` are created on first use (`db/schema.sql`). You do not need to run that file by hand.
2. In the Stripe Dashboard, open **Developers → Webhooks → Add endpoint**. Set the endpoint URL to `https://llama-demo-site.vercel.app/api/webhook` and select these events:
   - `checkout.session.completed`
   - `customer.subscription.created`
   - `customer.subscription.updated`
   - `customer.subscription.deleted`
   - `invoice.payment_failed`
3. Copy the endpoint signing secret into the Vercel environment variable `STRIPE_WEBHOOK_SECRET`, then redeploy.

To test locally, forward events at the Stripe CLI (use the `whsec_...` secret it prints as `STRIPE_WEBHOOK_SECRET`):

```
stripe listen --forward-to localhost:3000/api/webhook
```

## Request logs

Every `/api/webhook` request is stored in `webhook_events` (`processed`, `ignored`, `failed`, or `bad_signature`). Every `/api/status` check is stored in `api_logs` with the session id, result, and error. Open `/logs.html` or `GET /api/logs` for the latest 50 of each, newest first. Emails are masked (`s***@example.com`). Secrets are not stored. A logging failure does not change the webhook's signature response.
