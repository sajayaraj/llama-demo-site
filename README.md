# Llama

Static demo landing page for Llama Inc., a fictional AI travel planner.

The **Subscribe** buttons go to `/api/checkout?plan=monthly` (Llama Plus at $89/month) or `/api/checkout?plan=yearly` ($800/year). Both plans include a 2-day free trial. Monthly uses price `price_1UkSHBBuLl8i1vUwA0AnMbgF`. Yearly lists the active prices on product `prod_Vm5tQx9cE0Z88W` and uses the one that recurs yearly, or that product's default price if none do. After payment, Stripe sends the visitor to `success.html`.

In test mode, add `country=FR` to preview Adaptive Pricing, for example `/api/checkout?plan=yearly&country=FR`.

## Deploy on Vercel (Hobby)

1. Import this repository in [Vercel](https://vercel.com). The free Hobby plan is enough.
2. In the project settings, add an environment variable:
   - **Name:** `STRIPE_SECRET_KEY`
   - **Value:** your Stripe **test** secret key (`sk_test_...`)
3. Deploy.

Do not commit the secret key. Opening the site as static files (or on GitHub Pages) will not run the function; use the Vercel deployment to try Checkout.
