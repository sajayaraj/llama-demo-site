/**
 * Vercel Node function: start Stripe Checkout for Llama Plus.
 * Subscribe links navigate here with GET. The secret key is read from
 * STRIPE_SECRET_KEY and is never stored in the repo.
 */

const Stripe = require("stripe");

const PRICE_ID = "price_1UkSHBBuLl8i1vUwA0AnMbgF";

function firstHeader(req, name) {
  const headers = req.headers || {};
  const raw = headers[name];
  if (raw == null || raw === "") return "";
  const value = Array.isArray(raw) ? raw[0] : String(raw);
  return value.split(",")[0].trim();
}

function siteOrigin(req) {
  const forwarded = firstHeader(req, "x-forwarded-proto").toLowerCase();
  const proto = forwarded === "http" ? "http" : "https";
  const host = firstHeader(req, "x-forwarded-host") || firstHeader(req, "host");
  if (!host || !/^[A-Za-z0-9.-]+(:\d+)?$/.test(host)) {
    throw new Error("Could not determine the site URL from the request host.");
  }
  return proto + "://" + host;
}

function publicError(err) {
  const raw = err && err.message ? String(err.message) : "Unknown error";
  return raw.replace(/\b(?:sk|rk)_(?:test|live)_[A-Za-z0-9_]+/g, "[redacted]");
}

module.exports = async function handler(req, res) {
  try {
    if (req.method !== "GET" && req.method !== "POST") {
      res.setHeader("Allow", "GET, POST");
      res.status(405).send("Method not allowed. Use GET or POST.");
      return;
    }

    const secretKey = process.env.STRIPE_SECRET_KEY;
    if (!secretKey) {
      res
        .status(500)
        .send(
          "Checkout is not configured. Set STRIPE_SECRET_KEY in the Vercel project environment."
        );
      return;
    }

    const origin = siteOrigin(req);
    const stripe = new Stripe(secretKey);
    const session = await stripe.checkout.sessions.create({
      mode: "subscription",
      line_items: [{ price: PRICE_ID, quantity: 1 }],
      success_url: origin + "/success.html?session_id={CHECKOUT_SESSION_ID}",
      cancel_url: origin + "/#pricing",
    });

    if (!session || typeof session.url !== "string" || !session.url) {
      res.status(500).send("Stripe did not return a checkout URL. Try again.");
      return;
    }

    res.setHeader("Cache-Control", "no-store");
    res.redirect(303, session.url);
  } catch (err) {
    if (res.headersSent) return;
    res.status(500).send("Could not start checkout. " + publicError(err));
  }
};
