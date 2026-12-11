const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SESSION_ID = /^cs_(test|live)_[A-Za-z0-9]+$/;
const PREMIUM_STATUSES = new Set(['active', 'trialing']);

function isPremiumStatus(status) {
  return PREMIUM_STATUSES.has(String(status || '').toLowerCase());
}

function planFromSubscription(subscription) {
  const items = subscription && subscription.items && subscription.items.data;
  const price = items && items[0] && items[0].price;
  const recurring = price && typeof price === 'object' ? price.recurring : null;
  const interval = recurring && recurring.interval;
  if (interval === 'year') return 'yearly';
  if (interval === 'month') return 'monthly';
  return null;
}

function portalPath(email, checkoutSessionId) {
  const sessionId = String(checkoutSessionId || '');
  if (SESSION_ID.test(sessionId)) {
    return '/api/portal?session_id=' + encodeURIComponent(sessionId);
  }
  return '/api/portal?email=' + encodeURIComponent(String(email || '').trim().toLowerCase());
}

async function entitledFromStripe(stripe, email) {
  const listed = await stripe.customers.list({ email: email, limit: 10 });
  const customers = (listed && listed.data) || [];
  const statuses = ['active', 'trialing'];
  for (let i = 0; i < customers.length; i++) {
    const customer = customers[i];
    if (!customer || !customer.id) continue;
    for (let s = 0; s < statuses.length; s++) {
      const status = statuses[s];
      const subs = await stripe.subscriptions.list({
        customer: customer.id,
        status: status,
        limit: 1,
      });
      const sub = subs && subs.data && subs.data[0];
      if (!sub || !sub.id) continue;
      const subStatus = String(sub.status || status).toLowerCase();
      if (!isPremiumStatus(subStatus)) continue;
      return {
        status: subStatus,
        plan: planFromSubscription(sub),
        stripeCustomerId: customer.id,
        stripeSubscriptionId: sub.id,
        checkoutSessionId: null,
        source: 'stripe',
      };
    }
  }
  return null;
}

// Database first. Stripe covers a missed webhook so an active or trialing
// subscriber cannot start a second Checkout session. A database error does
// not count as "not subscribed".
async function entitledSubscription({ email, stripe, findEntitledByEmail, upsertSubscriber }) {
  const normalized = String(email || '').trim().toLowerCase();
  if (!EMAIL.test(normalized) || normalized.length > 254) return null;
  if (typeof findEntitledByEmail !== 'function') {
    throw new Error('Subscription lookup is not configured.');
  }

  let dbError = null;
  try {
    const row = await findEntitledByEmail(normalized);
    if (row && isPremiumStatus(row.status)) {
      return {
        status: String(row.status).toLowerCase(),
        plan: row.plan || null,
        stripeCustomerId: row.stripe_customer_id || null,
        stripeSubscriptionId: row.stripe_subscription_id || null,
        checkoutSessionId: row.checkout_session_id || null,
        source: 'database',
      };
    }
  } catch (err) {
    dbError = err instanceof Error ? err : new Error(String(err));
  }

  const canAskStripe = stripe && stripe.customers && stripe.subscriptions;
  if (!canAskStripe) {
    if (dbError) throw dbError;
    return null;
  }

  let fromStripe = null;
  try {
    fromStripe = await entitledFromStripe(stripe, normalized);
  } catch (err) {
    if (dbError) throw dbError;
    throw err;
  }

  if (fromStripe && typeof upsertSubscriber === 'function') {
    try {
      await upsertSubscriber({
        email: normalized,
        stripeCustomerId: fromStripe.stripeCustomerId,
        stripeSubscriptionId: fromStripe.stripeSubscriptionId,
        plan: fromStripe.plan,
        status: fromStripe.status,
        isPremium: true,
      });
    } catch (err) {
      console.error(
        'could not save the Stripe subscription',
        err && err.message ? err.message : err
      );
    }
  }

  if (!fromStripe && dbError) throw dbError;
  return fromStripe;
}

module.exports = {
  isPremiumStatus: isPremiumStatus,
  planFromSubscription: planFromSubscription,
  portalPath: portalPath,
  entitledSubscription: entitledSubscription,
};
