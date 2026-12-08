# Llama

Static demo landing page for Llama Inc., a fictional AI travel planner.

The **Subscribe** buttons go to `/api/checkout`. On Vercel that Node serverless function creates a Stripe Checkout Session in test mode (Llama Plus, $89/month) and redirects the visitor to Stripe-hosted Checkout. After payment, Stripe sends them to `success.html`.

In test mode, `/api/checkout?country=FR` previews Adaptive Pricing as a customer in France.

## Deploy on Vercel (Hobby)

1. Import this repository in [Vercel](https://vercel.com). The free Hobby plan is enough.
2. In the project settings, add an environment variable:
   - **Name:** `STRIPE_SECRET_KEY`
   - **Value:** your Stripe **test** secret key (`sk_test_...`)
3. Deploy.

Do not commit the secret key. The price id is `price_1UkSHBBuLl8i1vUwA0AnMbgF`. Opening the site as static files (or on GitHub Pages) will not run the function; use the Vercel deployment to try Checkout.
