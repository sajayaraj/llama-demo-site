// Public Supabase project settings. The URL and publishable key are safe to
// send to the browser. Never put a service-role or sb_secret key here.
const FALLBACK_URL = 'https://bxtogiimkoalqgrlxuwu.supabase.co';
const FALLBACK_PUBLISHABLE_KEY = 'sb_publishable_qMlBYQQ4yG5bv-QfT7cmcw_uB1hSIIr';

function clean(value) {
  return String(value || '').trim();
}

function jwtRole(key) {
  const parts = String(key).split('.');
  if (parts.length < 2) return '';
  try {
    const padded = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const payload = JSON.parse(Buffer.from(padded, 'base64').toString('utf8'));
    return payload && payload.role ? String(payload.role) : '';
  } catch (err) {
    return '';
  }
}

function isSecretKey(key) {
  if (/^sb_secret_/i.test(key)) return true;
  if (jwtRole(key) === 'service_role') return true;
  return /service_role/i.test(key);
}

function publicSupabaseConfig(env) {
  const source = env || process.env;
  const url = (clean(source.SUPABASE_URL) || FALLBACK_URL).replace(/\/+$/, '');
  let publishableKey = clean(source.SUPABASE_PUBLISHABLE_KEY) || FALLBACK_PUBLISHABLE_KEY;
  if (isSecretKey(publishableKey)) publishableKey = FALLBACK_PUBLISHABLE_KEY;
  return { url: url, publishableKey: publishableKey };
}

module.exports = {
  FALLBACK_URL: FALLBACK_URL,
  FALLBACK_PUBLISHABLE_KEY: FALLBACK_PUBLISHABLE_KEY,
  isSecretKey: isSecretKey,
  publicSupabaseConfig: publicSupabaseConfig,
};
