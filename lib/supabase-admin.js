const { isSecretKey, publicSupabaseConfig } = require('./supabase-public');

function clean(value) {
  return String(value || '').trim();
}

// Server-only. SUPABASE_SECRET_KEY is the sb_secret_ key or the legacy
// service_role JWT. It is never returned to the browser.
function adminSupabaseConfig(env) {
  const source = env || process.env;
  const publicConfig = publicSupabaseConfig(source);
  const secretKey = clean(source.SUPABASE_SECRET_KEY);
  if (!secretKey || !isSecretKey(secretKey)) {
    const err = new Error('SUPABASE_SECRET_KEY is not set to a secret key.');
    err.status = 500;
    throw err;
  }
  return { url: publicConfig.url, secretKey: secretKey };
}

module.exports = {
  adminSupabaseConfig: adminSupabaseConfig,
};
