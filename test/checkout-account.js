const assert = require('assert');
const {
  assertClaimable,
  claimAccount,
  customerEmailForCheckout,
} = require('../lib/checkout-account');
const { adminSupabaseConfig } = require('../lib/supabase-admin');
const { publicSupabaseConfig } = require('../lib/supabase-public');

const complete = {
  status: 'complete',
  metadata: { app: 'llama' },
  customer_details: { email: 'Ada@Example.com' },
  customer_email: 'other@example.com',
};

assert.strictEqual(assertClaimable(complete), 'ada@example.com');

assert.throws(() => assertClaimable({ status: 'open', metadata: { app: 'llama' }, customer_details: { email: 'ada@example.com' } }), /not complete/);
assert.throws(() => assertClaimable({ status: 'complete', metadata: { app: 'other' }, customer_details: { email: 'ada@example.com' } }), /not for Llama/);
assert.throws(() => assertClaimable({ status: 'complete', metadata: { app: 'llama' } }), /no email/);

(async () => {
  const signedIn = await claimAccount({
    session: complete,
    signedInUser: { id: 'user-1', email: 'Member@Example.com' },
    generateLink: async () => { throw new Error('should not create a link'); },
  });
  assert.deepStrictEqual(signedIn, { already_signed_in: true, email: 'member@example.com' });
  assert.strictEqual(signedIn.token_hash, undefined);

  const created = await claimAccount({
    session: complete,
    signedInUser: null,
    generateLink: async (email) => {
      assert.strictEqual(email, 'ada@example.com');
      return { token_hash: 'hash-1', type: 'magiclink' };
    },
  });
  assert.deepStrictEqual(created, {
    token_hash: 'hash-1',
    type: 'magiclink',
    email: 'ada@example.com',
  });

  assert.strictEqual(customerEmailForCheckout({
    secretKey: 'sk_test_x',
    country: 'fr',
    signedInEmail: 'Member@Example.com',
  }), 'member@example.com');
  assert.strictEqual(customerEmailForCheckout({
    secretKey: 'sk_test_x',
    country: 'FR',
    signedInEmail: '',
  }), 'test+location_FR@example.com');
  assert.strictEqual(customerEmailForCheckout({
    secretKey: 'sk_live_x',
    country: 'FR',
    signedInEmail: '',
  }), '');

  const pub = publicSupabaseConfig({ SUPABASE_SECRET_KEY: 'sb_secret_should_not_leak' });
  assert.ok(!JSON.stringify(pub).includes('sb_secret'));

  assert.throws(() => adminSupabaseConfig({}), /SUPABASE_SECRET_KEY/);
  assert.throws(() => adminSupabaseConfig({ SUPABASE_SECRET_KEY: 'sb_publishable_public' }), /SUPABASE_SECRET_KEY/);
  const admin = adminSupabaseConfig({ SUPABASE_SECRET_KEY: 'sb_secret_test_only' });
  assert.strictEqual(admin.secretKey, 'sb_secret_test_only');

  console.log('checkout-account ok');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
