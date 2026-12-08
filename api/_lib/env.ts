// Server environment. Fails closed: a missing or malformed secret stops the request with a 503 instead of running
// half configured. Values are read per request so a fixed env var takes effect on the next call.

export class ConfigError extends Error {
  constructor(public missing: string[]) {
    super(`Server is missing configuration: ${missing.join(', ')}`);
    this.name = 'ConfigError';
  }
}

const CHECKS = {
  SUPABASE_URL: (v: string) => /^https:\/\/[a-z0-9.-]+$/i.test(v) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(v),
  SUPABASE_SERVICE_ROLE_KEY: (v: string) => v.length >= 20,
  STRIPE_SECRET_KEY: (v: string) => /^(sk|rk)_(test|live)_[A-Za-z0-9]+$/.test(v),
  STRIPE_WEBHOOK_SECRET: (v: string) => /^whsec_[A-Za-z0-9+/=]+$/.test(v),
  SITE_URL: (v: string) => /^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(v) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(v),
} as const;
export type EnvName = keyof typeof CHECKS;
export type ServerEnv<K extends EnvName> = { [P in K]: string };

export function requireEnv<K extends EnvName>(names: readonly K[], source: Record<string, string | undefined> = process.env): ServerEnv<K> {
  const out = {} as ServerEnv<K>;
  const bad: string[] = [];
  for (const n of names) {
    let v = source[n]?.trim();
    if (v && n === 'SITE_URL') v = v.replace(/\/+$/, '');
    if (!v || !CHECKS[n](v)) bad.push(n);
    else out[n] = v;
  }
  if (bad.length) throw new ConfigError(bad);
  return out;
}

/** Origins allowed to call the API from a browser: SITE_URL plus an optional comma separated ALLOWED_ORIGINS. */
export function allowedOrigins(source: Record<string, string | undefined> = process.env): string[] {
  const list = [source.SITE_URL, ...(source.ALLOWED_ORIGINS ?? '').split(',')]
    .map((s) => (s ?? '').trim().replace(/\/+$/, ''))
    .filter((s) => /^https?:\/\/[^/]+$/i.test(s));
  return [...new Set(list)];
}

export const upstash = (source: Record<string, string | undefined> = process.env) =>
  source.UPSTASH_REDIS_REST_URL && source.UPSTASH_REDIS_REST_TOKEN
    ? { url: source.UPSTASH_REDIS_REST_URL.replace(/\/+$/, ''), token: source.UPSTASH_REDIS_REST_TOKEN }
    : null;
