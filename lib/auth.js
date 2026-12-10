const crypto = require('crypto');
const { promisify } = require('util');

const scrypt = promisify(crypto.scrypt);
const COOKIE = 'llama_session';
const MAX_AGE = 30 * 24 * 60 * 60;

function sessionSecret() {
  const secret = process.env.SESSION_SECRET || '';
  if (secret.length < 16) {
    throw new Error('Set SESSION_SECRET to a random string of at least 16 characters.');
  }
  return secret;
}

async function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = await scrypt(password, salt, 64);
  return salt + ':' + hash.toString('hex');
}

async function verifyPassword(password, stored) {
  if (!stored || stored.indexOf(':') === -1) return false;
  const salt = stored.slice(0, stored.indexOf(':'));
  const key = stored.slice(salt.length + 1);
  const hash = await scrypt(password, salt, 64);
  const keyBuf = Buffer.from(key, 'hex');
  if (keyBuf.length !== hash.length) return false;
  return crypto.timingSafeEqual(hash, keyBuf);
}

function signSession(email) {
  const body = Buffer.from(JSON.stringify({
    email,
    exp: Date.now() + MAX_AGE * 1000
  })).toString('base64url');
  const sig = crypto.createHmac('sha256', sessionSecret()).update(body).digest('base64url');
  return body + '.' + sig;
}

function readSession(req) {
  const header = req.headers && (req.headers.cookie || '');
  const parts = String(header).split(';');
  let raw = '';
  for (let i = 0; i < parts.length; i++) {
    const piece = parts[i].trim();
    if (piece.indexOf(COOKIE + '=') === 0) raw = decodeURIComponent(piece.slice(COOKIE.length + 1));
  }
  if (!raw || raw.indexOf('.') === -1) return '';
  const dot = raw.indexOf('.');
  const body = raw.slice(0, dot);
  const sig = raw.slice(dot + 1);
  const expected = crypto.createHmac('sha256', sessionSecret()).update(body).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expected);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) return '';
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (!payload || !payload.email || !payload.exp || payload.exp < Date.now()) return '';
    return String(payload.email).toLowerCase();
  } catch (err) {
    return '';
  }
}

function secureCookie(req) {
  const proto = req.headers && (req.headers['x-forwarded-proto'] || '');
  const first = String(Array.isArray(proto) ? proto[0] : proto).split(',')[0].trim();
  return first === 'https';
}

function setSessionCookie(req, res, email) {
  const value = signSession(email);
  const parts = [
    COOKIE + '=' + encodeURIComponent(value),
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=' + MAX_AGE
  ];
  if (secureCookie(req)) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(req, res) {
  const parts = [COOKIE + '=', 'Path=/', 'HttpOnly', 'SameSite=Lax', 'Max-Age=0'];
  if (secureCookie(req)) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

module.exports = {
  hashPassword,
  verifyPassword,
  readSession,
  setSessionCookie,
  clearSessionCookie
};
