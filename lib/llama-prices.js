'use strict';

// Monthly Llama Plus. $89 USD, recurring every month, on product prod_Vm0HnUUH3g0t49.
const MONTHLY_PRICE_ID = 'price_1UkSHBBuLl8i1vUwA0AnMbgF';

// Plus Yearly product. Its current sandbox price bills $800 every month and must not be used.
const YEARLY_PRODUCT_ID = 'prod_Vm5tQx9cE0Z88W';

// Advertised Plus Yearly amount, in dollars. Checkout only bills this on a Price that recurs yearly.
const YEARLY_USD_MAJOR = 800;

function isYearlyPrice(price) {
  if (!price || !price.id || !price.recurring) return false;
  const count = price.recurring.interval_count;
  return price.recurring.interval === 'year' && (count == null || count === 1);
}

function missingYearlyPriceError() {
  const err = new Error(
    'No active yearly price on ' +
      YEARLY_PRODUCT_ID +
      '. Plus Yearly must use a Price with recurring.interval "year". A monthly price cannot be used.'
  );
  err.code = 'missing_yearly_price';
  return err;
}

async function activeYearlyPrice(stripe, options) {
  const params = {
    product: YEARLY_PRODUCT_ID,
    active: true,
    limit: 100,
  };
  if (options && options.expand) params.expand = options.expand;
  const listed = await stripe.prices.list(params);
  const yearly = (listed.data || []).find(isYearlyPrice);
  if (!yearly) throw missingYearlyPriceError();
  return yearly;
}

async function priceIdForPlan(stripe, plan) {
  if (plan !== 'yearly') return MONTHLY_PRICE_ID;
  const price = await activeYearlyPrice(stripe);
  return price.id;
}

module.exports = {
  MONTHLY_PRICE_ID,
  YEARLY_PRODUCT_ID,
  YEARLY_USD_MAJOR,
  isYearlyPrice,
  activeYearlyPrice,
  priceIdForPlan,
};
