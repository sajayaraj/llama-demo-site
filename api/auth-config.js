const { publicSupabaseConfig } = require('../lib/supabase-public');

// Browser-safe project URL and publishable key. Vercel serves this to the
// static pages, which have no build step that can inline environment variables.
module.exports = function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    res.statusCode = 405;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.end('Method not allowed.');
    return;
  }

  const config = publicSupabaseConfig();
  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  res.end(JSON.stringify({
    url: config.url,
    publishableKey: config.publishableKey,
  }));
};
