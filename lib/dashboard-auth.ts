/**
 * Dashboard authentication without external dependencies.
 *
 * Password modes:
 *  - `env`:    DASHBOARD_PASSWORD is set on the server (takes precedence).
 *  - `stored`: first-run password created from the dashboard UI and stored as
 *              a scrypt hash + random session secret in `cache/dashboard-auth.json`.
 *  - `setup`:  no password configured yet - the dashboard asks to create one.
 *
 * Sessions are signed HMAC tokens in an HttpOnly, SameSite=Lax cookie.
 */

import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { loadCache, saveCache } from './cache';

const AUTH_CACHE = 'dashboard-auth';
const COOKIE_NAME = 'catalogai_dashboard';
const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;

interface StoredAuth {
  salt: string;
  hash: string;
  secret: string;
  createdAt: number;
}

export type AuthMode = 'env' | 'stored' | 'setup';

function readStored(): StoredAuth | null {
  const raw = loadCache<Partial<StoredAuth>>(AUTH_CACHE);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  if (typeof raw.salt !== 'string' || typeof raw.hash !== 'string' || typeof raw.secret !== 'string') {
    return null;
  }
  return {
    salt: raw.salt,
    hash: raw.hash,
    secret: raw.secret,
    createdAt: typeof raw.createdAt === 'number' ? raw.createdAt : 0,
  };
}

export function authMode(): AuthMode {
  if (process.env.DASHBOARD_PASSWORD) return 'env';
  return readStored() ? 'stored' : 'setup';
}

function envPassword(): string {
  return process.env.DASHBOARD_PASSWORD ?? '';
}

function sessionSecret(): string {
  if (authMode() === 'env') {
    return createHmac('sha256', 'catalogai-dashboard-session').update(envPassword()).digest('hex');
  }
  return readStored()?.secret ?? '';
}

function hashPassword(password: string, salt: string): string {
  return scryptSync(password, salt, 64).toString('hex');
}

export function createStoredAuth(password: string): void {
  const mode = authMode();
  if (mode === 'env') throw new Error('Dashboard password is managed by DASHBOARD_PASSWORD.');
  if (mode === 'stored') throw new Error('Dashboard password is already set. Sign in instead.');
  const salt = randomBytes(16).toString('hex');
  const secret = randomBytes(32).toString('hex');
  saveCache(AUTH_CACHE, {
    salt,
    hash: hashPassword(password, salt),
    secret,
    createdAt: Date.now(),
  } satisfies StoredAuth);
}

export function verifyPassword(password: string): boolean {
  if (typeof password !== 'string' || !password) return false;
  const mode = authMode();
  if (mode === 'env') {
    const expected = Buffer.from(envPassword());
    const given = Buffer.from(password);
    return expected.length === given.length && timingSafeEqual(expected, given);
  }
  if (mode === 'stored') {
    const stored = readStored();
    if (!stored) return false;
    const expected = Buffer.from(stored.hash, 'hex');
    const given = Buffer.from(hashPassword(password, stored.salt), 'hex');
    return expected.length === given.length && timingSafeEqual(expected, given);
  }
  return false;
}

function sign(payload: string): string {
  return createHmac('sha256', sessionSecret()).update(payload).digest('base64url');
}

export function createSessionToken(now = Date.now()): string {
  const payload = `v1.${now + SESSION_TTL_SECONDS * 1000}`;
  return `${payload}.${sign(payload)}`;
}

export function verifySessionToken(token: string | undefined | null, now = Date.now()): boolean {
  if (!token || authMode() === 'setup') return false;
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 'v1') return false;
  const payload = `${parts[0]}.${parts[1]}`;
  const expected = Buffer.from(sign(payload));
  const given = Buffer.from(parts[2]);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return false;
  const exp = Number(parts[1]);
  return Number.isFinite(exp) && exp > now;
}

export function parseSessionCookie(req: Request): string | undefined {
  const cookie = req.headers.get('cookie');
  if (!cookie) return undefined;
  for (const part of cookie.split(';')) {
    const trimmed = part.trim();
    const index = trimmed.indexOf('=');
    if (index === -1) continue;
    if (trimmed.slice(0, index).trim() === COOKIE_NAME) {
      try {
        return decodeURIComponent(trimmed.slice(index + 1).trim());
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

export function isAuthenticated(req: Request): boolean {
  return verifySessionToken(parseSessionCookie(req));
}

function isSecureRequest(req: Request): boolean {
  if (req.headers.get('x-forwarded-proto') === 'https') return true;
  try {
    return new URL(req.url).protocol === 'https:';
  } catch {
    return false;
  }
}

export function sessionCookie(req: Request, token: string, maxAge = SESSION_TTL_SECONDS): string {
  const parts = [
    `${COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAge}`,
  ];
  if (isSecureRequest(req)) parts.push('Secure');
  return parts.join('; ');
}

export function clearSessionCookie(req: Request): string {
  return sessionCookie(req, '', 0);
}
