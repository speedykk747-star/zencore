import crypto from 'node:crypto';
import {
  getClaimedPasscodeHash,
  loadClaimedPasscodeHash,
  saveClaimedPasscodeHash,
  setClaimedPasscodeHash,
} from './storageService.js';

/**
 * ZEN Core — Self-Contained PIN / Passcode Auth Service
 *
 * Independent of any third-party OAuth provider.
 * Validates passcodes against process.env.APP_SECRET (with an optional one-time
 * first-run claim fallback when APP_SECRET is unset in preview/local dev).
 */

const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 30; // 30 days
const revokedTokens = new Set();
const failedAttempts = new Map();

function getEnvSecret() {
  const val = process.env.APP_SECRET;
  return typeof val === 'string' && val.trim().length > 0 ? val.trim() : null;
}

function getSigningKey(claimedRecord = getClaimedPasscodeHash()) {
  const envSecret = getEnvSecret();
  if (envSecret) {
    return crypto.createHash('sha256').update(`zen-session-key:${envSecret}`).digest();
  }
  if (claimedRecord?.derived) {
    return crypto.createHash('sha256').update(`zen-session-key:${claimedRecord.derived}`).digest();
  }
  const fallbackSeed =
    process.env.DB_SERVICE_KEY?.trim() ||
    process.env.VERCEL_PROJECT_PRODUCTION_URL ||
    process.env.VERCEL_URL ||
    'zen-local-fallback-key';
  return crypto.createHash('sha256').update(`zen-session-key:${fallbackSeed}`).digest();
}

function sha256Buffer(value) {
  return crypto.createHash('sha256').update(String(value)).digest();
}

function hashPasscodeWithSalt(passcode) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(passcode, salt, 32).toString('hex');
  return { salt, derived };
}

function verifyClaimedPasscode(passcode, hashRecord) {
  if (!hashRecord || !hashRecord.salt || !hashRecord.derived) {
    return false;
  }
  const candidate = crypto.scryptSync(passcode, hashRecord.salt, 32);
  const expected = Buffer.from(hashRecord.derived, 'hex');
  if (candidate.length !== expected.length) {
    return false;
  }
  return crypto.timingSafeEqual(candidate, expected);
}

export function getAuthConfiguration() {
  const envSecret = getEnvSecret();
  const claimed = getClaimedPasscodeHash();
  return {
    envSecretConfigured: Boolean(envSecret),
    claimedFallbackActive: !envSecret && Boolean(claimed),
    requiresSetup: !envSecret && !claimed,
  };
}

export async function getAuthConfigurationAsync() {
  const envSecret = getEnvSecret();
  const claimed = envSecret ? null : await loadClaimedPasscodeHash();
  return {
    envSecretConfigured: Boolean(envSecret),
    claimedFallbackActive: !envSecret && Boolean(claimed),
    requiresSetup: !envSecret && !claimed,
  };
}

export function checkRateLimit(clientKey) {
  const now = Date.now();
  const record = failedAttempts.get(clientKey);
  if (!record || now > record.resetAt) {
    return { allowed: true };
  }
  if (record.count >= 8) {
    return {
      allowed: false,
      retryAfterSec: Math.max(1, Math.ceil((record.resetAt - now) / 1000)),
    };
  }
  return { allowed: true };
}

export function recordFailedAttempt(clientKey) {
  const now = Date.now();
  const record = failedAttempts.get(clientKey);
  if (!record || now > record.resetAt) {
    failedAttempts.set(clientKey, { count: 1, resetAt: now + 60_000 });
  } else {
    record.count += 1;
  }
}

export function clearFailedAttempts(clientKey) {
  failedAttempts.delete(clientKey);
}

export function claimInitialPasscode(passcode) {
  const config = getAuthConfiguration();
  if (!config.requiresSetup) {
    return { ok: false, error: 'Passcode is already configured.' };
  }
  const clean = String(passcode ?? '').trim();
  if (clean.length < 4 || clean.length > 64) {
    return { ok: false, error: 'Passcode must be between 4 and 64 characters.' };
  }
  const hashRecord = hashPasscodeWithSalt(clean);
  const saved = setClaimedPasscodeHash(hashRecord);
  if (!saved) {
    return { ok: false, error: 'Passcode has already been claimed.' };
  }
  return { ok: true };
}

export async function claimInitialPasscodeAsync(passcode) {
  const config = await getAuthConfigurationAsync();
  if (!config.requiresSetup) {
    return { ok: false, error: 'Passcode is already configured.' };
  }
  const clean = String(passcode ?? '').trim();
  if (clean.length < 4 || clean.length > 64) {
    return { ok: false, error: 'Passcode must be between 4 and 64 characters.' };
  }
  const hashRecord = hashPasscodeWithSalt(clean);
  const saved = await saveClaimedPasscodeHash(hashRecord);
  if (!saved) {
    return { ok: false, error: 'Passcode has already been claimed.' };
  }
  return { ok: true };
}

export function verifyPasscode(candidate) {
  const clean = String(candidate ?? '').trim();
  if (!clean) {
    return false;
  }

  // Configured process.env.APP_SECRET always takes precedence over any claimed fallback
  const envSecret = getEnvSecret();
  if (envSecret) {
    return crypto.timingSafeEqual(sha256Buffer(clean), sha256Buffer(envSecret));
  }

  const claimed = getClaimedPasscodeHash();
  if (claimed) {
    return verifyClaimedPasscode(clean, claimed);
  }

  return false;
}

export async function verifyPasscodeAsync(candidate) {
  const clean = String(candidate ?? '').trim();
  if (!clean) {
    return false;
  }

  const envSecret = getEnvSecret();
  if (envSecret) {
    return crypto.timingSafeEqual(sha256Buffer(clean), sha256Buffer(envSecret));
  }

  const claimed = await loadClaimedPasscodeHash();
  if (claimed) {
    return verifyClaimedPasscode(clean, claimed);
  }

  return false;
}

export function issueSessionToken() {
  const issuedAt = Date.now();
  const expiresAt = issuedAt + SESSION_TTL_MS;
  const payloadObj = {
    sub: 'zen-operator',
    iat: issuedAt,
    exp: expiresAt,
    jti: crypto.randomBytes(12).toString('hex'),
  };
  const payloadB64 = Buffer.from(JSON.stringify(payloadObj)).toString('base64url');
  const signature = crypto
    .createHmac('sha256', getSigningKey())
    .update(payloadB64)
    .digest('base64url');

  return {
    token: `${payloadB64}.${signature}`,
    expiresAt: new Date(expiresAt).toISOString(),
  };
}

export async function verifySessionTokenAsync(token) {
  if (typeof token !== 'string' || !token.includes('.')) {
    return null;
  }
  if (revokedTokens.has(token)) {
    return null;
  }

  const parts = token.split('.');
  if (parts.length !== 2) {
    return null;
  }
  const [payloadB64, signature] = parts;
  const claimed = getEnvSecret() ? null : await loadClaimedPasscodeHash();
  const expectedSig = crypto
    .createHmac('sha256', getSigningKey(claimed))
    .update(payloadB64)
    .digest('base64url');

  const sigBuf = Buffer.from(signature);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    if (!payload.exp || Date.now() > payload.exp) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

export function verifySessionToken(token) {
  if (typeof token !== 'string' || !token.includes('.')) {
    return null;
  }
  if (revokedTokens.has(token)) {
    return null;
  }

  const parts = token.split('.');
  if (parts.length !== 2) {
    return null;
  }
  const [payloadB64, signature] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getSigningKey())
    .update(payloadB64)
    .digest('base64url');

  const sigBuf = Buffer.from(signature);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    if (!payload.exp || Date.now() > payload.exp) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

export function revokeSessionToken(token) {
  if (typeof token === 'string' && token.length > 0) {
    revokedTokens.add(token);
  }
}

export function extractBearerToken(req) {
  const header = req.headers.authorization;
  if (typeof header !== 'string' || !header.startsWith('Bearer ')) {
    return null;
  }
  return header.slice('Bearer '.length).trim();
}
