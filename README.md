# Llama

Demo landing page for Llama Inc., a fictional AI travel planner. The Subscribe buttons start a Stripe-hosted Checkout in test mode when this site is deployed on Vercel.

## Deploy on Vercel

1. Import this repository into Vercel. The free Hobby plan is enough. If Vercel asks for a framework, choose Other (no build command).
2. In the project settings, add an environment variable named `STRIPE_SECRET_KEY` and set it to your Stripe test secret key (`sk_test_...`). Do not commit the key; this repository is public.
3. Deploy.

`/api/checkout` creates a monthly subscription Checkout Session for Llama Plus ($89/month) and redirects the visitor to Stripe. After payment, Stripe sends them to `/success.html`. Canceling returns them to the pricing section.
