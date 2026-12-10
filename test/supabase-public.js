const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { publicSupabaseConfig, FALLBACK_URL, FALLBACK_PUBLISHABLE_KEY } = require('../lib/supabase-public');

const fallback = publicSupabaseConfig({});
assert.strictEqual(fallback.url, FALLBACK_URL);
assert.strictEqual(fallback.publishableKey, FALLBACK_PUBLISHABLE_KEY);
assert.ok(!/service_role|sb_secret_/i.test(fallback.publishableKey));

const custom = publicSupabaseConfig({
  SUPABASE_URL: 'https://example.supabase.co/',
  SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test',
});
assert.strictEqual(custom.url, 'https://example.supabase.co');
assert.strictEqual(custom.publishableKey, 'sb_publishable_test');

const blank = publicSupabaseConfig({ SUPABASE_URL: '   ', SUPABASE_PUBLISHABLE_KEY: '' });
assert.strictEqual(blank.url, FALLBACK_URL);
assert.strictEqual(blank.publishableKey, FALLBACK_PUBLISHABLE_KEY);

const secret = publicSupabaseConfig({
  SUPABASE_URL: FALLBACK_URL,
  SUPABASE_PUBLISHABLE_KEY: 'sb_secret_do_not_ship',
});
assert.strictEqual(secret.publishableKey, FALLBACK_PUBLISHABLE_KEY);

const serviceRole = publicSupabaseConfig({
  SUPABASE_PUBLISHABLE_KEY: 'eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.x',
});
assert.strictEqual(serviceRole.publishableKey, FALLBACK_PUBLISHABLE_KEY);

const login = fs.readFileSync(path.join(__dirname, '../login.js'), 'utf8');
assert.ok(login.includes(FALLBACK_URL));
assert.ok(login.includes(FALLBACK_PUBLISHABLE_KEY));

const vendor = fs.readFileSync(path.join(__dirname, '../vendor/supabase.js'), 'utf8');
assert.ok(vendor.includes('createClient'));

process.env.SUPABASE_URL = 'https://from-env.supabase.co/';
process.env.SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_env';
const handler = require('../api/auth-config');

function response() {
  return {
    statusCode: 0,
    headers: {},
    body: '',
    setHeader(name, value) { this.headers[name.toLowerCase()] = value; },
    end(payload) { this.body = payload || ''; },
  };
}

const ok = response();
handler({ method: 'GET' }, ok);
assert.strictEqual(ok.statusCode, 200);
assert.deepStrictEqual(JSON.parse(ok.body), {
  url: 'https://from-env.supabase.co',
  publishableKey: 'sb_publishable_env',
});

const denied = response();
handler({ method: 'POST' }, denied);
assert.strictEqual(denied.statusCode, 405);

console.log('supabase-public ok');
