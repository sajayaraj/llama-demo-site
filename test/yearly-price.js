const assert = require('assert');
const { MONTHLY_PRICE_ID, YEARLY_PRODUCT_ID, priceIdForPlan } = require('../lib/llama-prices');

const MONTHLY_800 = {
  id: 'price_1UkXi6BuLl8i1vUw6W5ZHwoG',
  recurring: { interval: 'month', interval_count: 1 },
  unit_amount: 80000,
};

const YEARLY_800 = {
  id: 'price_yearly_800',
  recurring: { interval: 'year', interval_count: 1 },
  unit_amount: 80000,
};

function stripeWith(prices) {
  const calls = [];
  return {
    calls,
    prices: {
      async list(params) {
        calls.push(params);
        return { data: prices };
      },
      async retrieve() {
        throw new Error('prices.retrieve should not run');
      },
    },
    products: {
      async retrieve() {
        throw new Error('products.retrieve should not supply a monthly default');
      },
    },
  };
}

(async () => {
  const monthlyOnly = stripeWith([MONTHLY_800]);
  await assert.rejects(
    () => priceIdForPlan(monthlyOnly, 'yearly'),
    (err) => err && err.code === 'missing_yearly_price' && /recurring\.interval "year"/.test(err.message)
  );
  assert.strictEqual(monthlyOnly.calls.length, 1);
  assert.strictEqual(monthlyOnly.calls[0].product, YEARLY_PRODUCT_ID);
  assert.strictEqual(monthlyOnly.calls[0].active, true);

  const everyTwelveMonths = stripeWith([
    { id: 'price_every_12', recurring: { interval: 'month', interval_count: 12 }, unit_amount: 80000 },
  ]);
  await assert.rejects(
    () => priceIdForPlan(everyTwelveMonths, 'yearly'),
    (err) => err && err.code === 'missing_yearly_price'
  );

  const mixed = stripeWith([MONTHLY_800, YEARLY_800]);
  assert.strictEqual(await priceIdForPlan(mixed, 'yearly'), YEARLY_800.id);

  const untouched = stripeWith([MONTHLY_800]);
  assert.strictEqual(await priceIdForPlan(untouched, 'monthly'), MONTHLY_PRICE_ID);
  assert.strictEqual(await priceIdForPlan(untouched, ''), MONTHLY_PRICE_ID);
  assert.deepStrictEqual(untouched.calls, []);

  console.log('yearly-price ok');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
