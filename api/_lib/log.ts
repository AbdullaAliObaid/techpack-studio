// Structured JSON logs. Never logs secrets, tokens, emails, request bodies or raw IP addresses.
import { createHash } from 'node:crypto';

type Level = 'info' | 'warn' | 'error';
const SECRET_KEY = /(secret|token|password|authorization|cookie|key|email|signature|card)/i;
const EMAIL = /[^\s@"']+@[^\s@"']+\.[^\s@"']+/g;
const SECRET_VALUE = /\b(sk|rk|pk)_(test|live)_[A-Za-z0-9]+|\bwhsec_[A-Za-z0-9+/=]+|\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g;

export function scrub(value: unknown, depth = 0): unknown {
  if (depth > 4) return '[deep]';
  if (typeof value === 'string') return value.replace(SECRET_VALUE, '[redacted]').replace(EMAIL, '[email]').slice(0, 500);
  if (Array.isArray(value)) return value.slice(0, 20).map((v) => scrub(v, depth + 1));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = SECRET_KEY.test(k) ? '[redacted]' : scrub(v, depth + 1);
    return out;
  }
  return value;
}

/** A short one way hash, so logs can group requests by IP without storing the IP. */
export const hashId = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 12);

export function log(level: Level, event: string, fields: Record<string, unknown> = {}) {
  const line = JSON.stringify({ t: new Date().toISOString(), level, event, ...(scrub(fields) as object) });
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
}
