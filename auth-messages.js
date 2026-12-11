(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.LlamaAuthMessages = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  var EXISTING_ACCOUNT = 'An account with that email already exists. Sign in instead.';
  var CHECK_EMAIL = 'Check your email for a confirmation link. It brings you back to this site and signs you in.';
  var MAGIC_LINK = 'Check your email for a sign-in link. It brings you back to this site and signs you in.';
  var WRONG_PASSWORD = 'That password is incorrect.';
  var WEAK_PASSWORD = 'Password should be at least 6 characters.';
  var CONFIRM_FIRST = 'Confirm your email before signing in. Check your inbox for the confirmation link.';
  var EMAIL_NOT_AUTHORIZED = 'Supabase can only email members of this project until custom SMTP is turned on. Use a team email, or ask the owner to set up SMTP.';
  var EMAIL_RATE_LIMIT = 'The confirmation email could not be sent. The built-in mailer allows only a couple of emails an hour. Wait and try again, or set up custom SMTP.';

  function confirmationRedirect(origin) {
    return String(origin || '').replace(/\/+$/, '') + '/';
  }

  function clientIssues(email, password) {
    var trimmed = String(email || '').trim();
    if (!trimmed) return 'Enter your email address.';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed) || trimmed.length > 254) {
      return 'Enter a valid email address.';
    }
    if (!password || String(password).length < 6) return WEAK_PASSWORD;
    return '';
  }

  function codeOf(error) {
    return String((error && (error.code || error.error_code)) || '').toLowerCase();
  }

  function textOf(error) {
    return String((error && (error.message || error.msg)) || '');
  }

  function isExistingAccountError(error) {
    var code = codeOf(error);
    var lower = textOf(error).toLowerCase();
    return code === 'user_already_exists' || code === 'email_exists' || lower.indexOf('already registered') !== -1;
  }

  // Confirmed accounts get an empty identities list back from sign-up, with no
  // error, so the response does not reveal whether the email is registered.
  function existingAccount(data) {
    var user = data && data.user;
    return !!(user && Array.isArray(user.identities) && user.identities.length === 0);
  }

  function messageFor(error) {
    var code = codeOf(error);
    var raw = textOf(error);
    var lower = raw.toLowerCase();

    if (code === 'weak_password' || lower.indexOf('weak password') !== -1 || lower.indexOf('password should be at least') !== -1) {
      if (/at least \d+ characters/i.test(raw)) {
        return raw.charAt(0).toUpperCase() + raw.slice(1);
      }
      return 'That password is too weak. Use at least 6 characters.';
    }
    if (isExistingAccountError(error)) return EXISTING_ACCOUNT;
    if (code === 'invalid_credentials' || lower.indexOf('invalid login credentials') !== -1) return WRONG_PASSWORD;
    if (code === 'email_not_confirmed' || lower.indexOf('email not confirmed') !== -1) return CONFIRM_FIRST;
    if (code === 'email_address_not_authorized' || lower.indexOf('email address not authorized') !== -1) return EMAIL_NOT_AUTHORIZED;
    if (code === 'over_email_send_rate_limit' || lower.indexOf('email rate limit') !== -1) return EMAIL_RATE_LIMIT;
    if (code === 'over_request_rate_limit' || lower.indexOf('too many requests') !== -1) {
      return 'Too many attempts. Wait a minute and try again.';
    }
    if (code === 'email_address_invalid' || (lower.indexOf('email address') !== -1 && lower.indexOf('invalid') !== -1)) {
      return 'Enter a valid email address.';
    }
    if (raw && raw.length < 180 && !/jwt|token|stack/i.test(raw)) return raw;
    return 'Something went wrong. Try again.';
  }

  function redirectError(params) {
    if (!params || !params.get) return '';
    var code = params.get('error_code') || '';
    var description = params.get('error_description') || '';
    var error = params.get('error') || '';
    if (!code && !description && !error) return '';
    if (code === 'otp_expired' || /expired|invalid or has expired/i.test(description)) {
      return 'That confirmation link has expired or was already used. Sign up again to get a new email.';
    }
    if (description) return description;
    return 'We could not confirm that email. Sign up again to get a new confirmation email.';
  }

  return {
    EXISTING_ACCOUNT: EXISTING_ACCOUNT,
    CHECK_EMAIL: CHECK_EMAIL,
    MAGIC_LINK: MAGIC_LINK,
    WRONG_PASSWORD: WRONG_PASSWORD,
    WEAK_PASSWORD: WEAK_PASSWORD,
    CONFIRM_FIRST: CONFIRM_FIRST,
    confirmationRedirect: confirmationRedirect,
    clientIssues: clientIssues,
    isExistingAccountError: isExistingAccountError,
    existingAccount: existingAccount,
    messageFor: messageFor,
    redirectError: redirectError,
  };
});
