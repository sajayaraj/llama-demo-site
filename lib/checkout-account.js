const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function checkoutEmail(session) {
  const details = session && session.customer_details;
  const raw = (details && details.email) || (session && session.customer_email) || '';
  return String(raw).trim().toLowerCase();
}

function reject(message, status) {
  const err = new Error(message);
  err.status = status;
  return err;
}

// The Stripe session is the only proof of which email may be signed in.
// A caller-supplied email is ignored.
function assertClaimable(session) {
  if (!session || session.status !== 'complete') {
    throw reject('That checkout is not complete.', 400);
  }
  const app = session.metadata && session.metadata.app;
  if (app !== 'llama') {
    throw reject('That checkout is not for Llama.', 400);
  }
  const email = checkoutEmail(session);
  if (!EMAIL.test(email) || email.length > 254) {
    throw reject('That checkout has no email address.', 400);
  }
  return email;
}

// Signed-in visitors keep their account. Everyone else gets a one-time
// magic-link token for the email Stripe recorded.
async function claimAccount({ session, signedInUser, generateLink }) {
  const checkoutAddress = assertClaimable(session);
  const signedInEmail = signedInUser && signedInUser.email
    ? String(signedInUser.email).trim().toLowerCase()
    : '';
  if (signedInEmail) {
    return { already_signed_in: true, email: signedInEmail };
  }
  if (typeof generateLink !== 'function') {
    throw reject('Sign-in is not configured.', 500);
  }
  const link = await generateLink(checkoutAddress);
  const tokenHash = link && link.token_hash;
  if (!tokenHash) throw reject('Could not sign in from that checkout.', 500);
  return {
    token_hash: tokenHash,
    type: (link && link.type) || 'magiclink',
    email: checkoutAddress,
  };
}

// Prefer the verified account email so the webhook stores that address.
// Country preview links stay anonymous and keep the test-location email.
function customerEmailForCheckout({ secretKey, country, signedInEmail }) {
  const account = String(signedInEmail || '').trim().toLowerCase();
  if (EMAIL.test(account)) return account;
  if (!String(secretKey || '').startsWith('sk_test_')) return '';
  const code = String(country || '').trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(code)) return '';
  return 'test+location_' + code + '@example.com';
}

module.exports = {
  checkoutEmail: checkoutEmail,
  assertClaimable: assertClaimable,
  claimAccount: claimAccount,
  customerEmailForCheckout: customerEmailForCheckout,
};
