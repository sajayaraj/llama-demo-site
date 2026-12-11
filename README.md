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
2. In the project settings, add an environment variable:
   - **Name:** `STRIPE_SECRET_KEY`
   - **Value:** your Stripe **test** secret key (`sk_test_...`)
3. Deploy.

Do not commit the secret key. Opening the site as static files (or on GitHub Pages) will not run the function; use the Vercel deployment to try Checkout.

## Subscribers and premium

After payment, Stripe calls `/api/webhook`, which records the subscriber in Postgres and sets `is_premium` when the subscription is `trialing` or `active`. `success.html` shows “Setting up Llama Plus…”, then unlocks the premium tools or tells the visitor a confirmation email is on the way. That email is copy only; nothing is sent. The checkout session id is saved in the browser so the home page can show Llama Plus as active, or as a locked preview. Premium visitors can open Stripe's Customer portal from **Manage subscription** in the header (`/api/portal`). Save the Customer portal in the Stripe Dashboard (test mode) and allow cancellation and payment-method updates before that link will work.

Checkout does not require an account. A direct link such as `/api/checkout?plan=monthly&country=FR` is still a GET and still starts Stripe Checkout. A checkout in this browser still unlocks Llama Plus here. If the visitor is already signed in, **Subscribe** sends their access token and Checkout uses that account's email, so the webhook records the subscription on that email. After Checkout is complete, the success page verifies the Stripe session on the server. If the visitor was not signed in, the server creates or reuses the Supabase user for the email on that session and the page signs them in. They can log out. Checkout does not ask for a password, so they come back from **Log in** with **Email me a sign-in link**.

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

`npm test` checks the webhook signature, the sign-in messages, the public config, and the checkout sign-in rules. `npm run bundle-auth` rebuilds `vendor/supabase.js` from `@supabase/supabase-js` after a version bump.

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
