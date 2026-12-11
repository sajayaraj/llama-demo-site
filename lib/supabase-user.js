const { createClient } = require('@supabase/supabase-js');
const { publicSupabaseConfig } = require('./supabase-public');

function bearerToken(req) {
  const value = req && req.headers && (req.headers.authorization || req.headers.Authorization);
  const header = Array.isArray(value) ? value[0] : value;
  const match = String(header || '').match(/^Bearer\s+(\S+)$/i);
  return match ? match[1] : '';
}

// Confirms the access token with Supabase. A missing or invalid token is
// anonymous. The publishable key is enough for this check.
async function userFromRequest(req) {
  const token = bearerToken(req);
  if (!token) return null;
  const config = publicSupabaseConfig();
  const supabase = createClient(config.url, config.publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data || !data.user || !data.user.email) return null;
  return {
    id: data.user.id,
    email: String(data.user.email).trim().toLowerCase(),
  };
}

module.exports = {
  bearerToken: bearerToken,
  userFromRequest: userFromRequest,
};
