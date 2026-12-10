const assert = require('assert');
const messages = require('../auth-messages');

assert.strictEqual(messages.clientIssues('', 'long-enough'), 'Enter your email address.');
assert.strictEqual(messages.clientIssues('not-an-email', 'long-enough'), 'Enter a valid email address.');
assert.strictEqual(messages.clientIssues('ada@example.com', 'short'), messages.WEAK_PASSWORD);
assert.strictEqual(messages.clientIssues('ada@example.com', 'long-enough'), '');

assert.strictEqual(
  messages.messageFor({ code: 'weak_password', message: 'Password should be at least 6 characters.' }),
  'Password should be at least 6 characters.'
);
assert.strictEqual(
  messages.messageFor({ code: 'weak_password', message: 'Password is known to be weak.' }),
  'That password is too weak. Use at least 6 characters.'
);
assert.strictEqual(
  messages.messageFor({ code: 'invalid_credentials', message: 'Invalid login credentials' }),
  messages.WRONG_PASSWORD
);
assert.strictEqual(
  messages.messageFor({ code: 'user_already_exists', message: 'User already registered' }),
  messages.EXISTING_ACCOUNT
);
assert.strictEqual(messages.isExistingAccountError({ message: 'User already registered' }), true);
assert.strictEqual(
  messages.messageFor({ code: 'email_not_confirmed', message: 'Email not confirmed' }),
  messages.CONFIRM_FIRST
);
assert.strictEqual(
  messages.messageFor({ code: 'email_address_not_authorized', message: 'Email address not authorized' }),
  'Supabase can only email members of this project until custom SMTP is turned on. Use a team email, or ask the owner to set up SMTP.'
);
assert.strictEqual(
  messages.messageFor({ code: 'over_email_send_rate_limit', message: 'email rate limit exceeded' }),
  'The confirmation email could not be sent. The built-in mailer allows only a couple of emails an hour. Wait and try again, or set up custom SMTP.'
);

assert.strictEqual(messages.existingAccount({ user: { identities: [] }, session: null }), true);
assert.strictEqual(messages.existingAccount({ user: { identities: [{ id: '1' }] }, session: null }), false);
assert.strictEqual(messages.existingAccount({ user: null, session: null }), false);

assert.strictEqual(messages.confirmationRedirect('http://localhost:3000'), 'http://localhost:3000/');
assert.strictEqual(messages.confirmationRedirect('https://llama-demo-site.vercel.app/'), 'https://llama-demo-site.vercel.app/');

const expired = new URLSearchParams('error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired');
assert.strictEqual(
  messages.redirectError(expired),
  'That confirmation link has expired or was already used. Sign up again to get a new email.'
);
assert.strictEqual(messages.redirectError(new URLSearchParams('')), '');

console.log('auth-messages ok');
