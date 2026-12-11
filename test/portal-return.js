const assert = require('assert');
const fs = require('fs');
const path = require('path');
const handler = require('../api/portal');

const SUPPORT =
  'Questions or issues with your payment? Call <a href="tel:+1-555-010-0123">(555) 010-0123</a> or email <a href="mailto:support@example.com">support@example.com</a>';

function read(name) {
  return fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
}

const hosted = handler.portalReturnUrl({
  headers: { host: 'llama-demo-site.vercel.app', 'x-forwarded-proto': 'https' },
});
const hostedUrl = new URL(hosted);
assert.strictEqual(hosted, 'https://llama-demo-site.vercel.app/?from=portal');
assert.strictEqual(hostedUrl.searchParams.get('from'), 'portal');
assert.strictEqual(hostedUrl.hash, '');
assert.strictEqual(hostedUrl.pathname, '/');

const local = new URL(handler.portalReturnUrl({ headers: { host: 'localhost:3000' } }));
assert.strictEqual(local.protocol, 'https:');
assert.strictEqual(local.host, 'localhost:3000');
assert.strictEqual(local.searchParams.get('from'), 'portal');
assert.strictEqual(local.hash, '');

const portalSrc = read('api/portal.js');
assert.strictEqual(portalSrc.split('return_url: portalReturnUrl(req)').length - 1, 2);
assert.ok(!portalSrc.includes('return_url: `${requestOrigin(req)}/`'));

const index = read('index.html');
const success = read('success.html');
assert.strictEqual(index.split(SUPPORT).length - 1, 1);
assert.strictEqual(success.split(SUPPORT).length - 1, 2);
assert.ok(index.includes('LlamaPlus.welcomeFromPortal(document.getElementById("llama-plus"))'));
assert.ok(success.includes('id="result-state"'));
assert.ok(success.indexOf(SUPPORT) > success.indexOf('id="result-state"'));
assert.ok(success.indexOf(SUPPORT) < success.indexOf('id="plus-reveal"'));

const premium = read('premium.js');
assert.ok(premium.includes('"(555) 010-0123"'));
assert.ok(premium.includes('"support@example.com"'));
assert.ok(premium.includes('"tel:+1-555-010-0123"'));
assert.ok(premium.includes('"mailto:support@example.com"'));
assert.ok(premium.includes('"Welcome back to Llama."'));
assert.ok(premium.includes('params.get("from") !== "portal"'));
assert.ok(premium.includes('if (opts.support !== false) head.appendChild(paymentSupport())'));
assert.ok(success.includes('support: false'));
assert.strictEqual(success.split('support: false').length - 1, 1);

console.log('portal return url and support line ok');
