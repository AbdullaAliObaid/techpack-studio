#!/usr/bin/env node
// Fails the build when anything secret ends up in the browser bundle (dist/): the service role key name or value,
// Stripe secret or restricted keys, webhook secrets, or a Supabase JWT whose role is service_role.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PATTERNS = [
  { name: 'SUPABASE_SERVICE_ROLE_KEY name', re: /SUPABASE_SERVICE_ROLE_KEY/ },
  { name: 'Stripe secret key', re: /\bsk_(test|live)_[A-Za-z0-9]{8,}/ },
  { name: 'Stripe restricted key', re: /\brk_(test|live)_[A-Za-z0-9]{8,}/ },
  { name: 'Stripe webhook secret', re: /\bwhsec_[A-Za-z0-9+/=]{8,}/ },
  { name: 'Supabase secret key', re: /\bsb_secret_[A-Za-z0-9_-]{8,}/ },
  { name: 'Upstash token name', re: /UPSTASH_REDIS_REST_TOKEN/ },
];
const JWT = /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g;

/** Findings in one text. `secrets` are actual secret values from the build environment to look for verbatim. */
export function scanText(text, secrets = []) {
  const found = [];
  for (const p of PATTERNS) if (p.re.test(text)) found.push(p.name);
  for (const m of text.match(JWT) ?? []) {
    try {
      const payload = JSON.parse(Buffer.from(m.split('.')[1], 'base64url').toString('utf8'));
      if (payload && payload.role === 'service_role') found.push('Supabase service_role JWT');
    } catch { /* not a JWT */ }
  }
  for (const s of secrets) if (s && s.length >= 12 && text.includes(s)) found.push('a secret value from the build environment');
  return found;
}

function* files(dir) {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) yield* files(p);
    else if (/\.(js|mjs|cjs|html|css|json|map|txt|webmanifest|svg)$/.test(f)) yield p;
  }
}

export function scanDir(dir, secrets = []) {
  const out = [];
  for (const f of files(dir)) for (const what of scanText(readFileSync(f, 'utf8'), secrets)) out.push({ file: f, what });
  return out;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const dir = process.argv[2] ?? 'dist';
  const env = process.env;
  const secrets = [env.SUPABASE_SERVICE_ROLE_KEY, env.STRIPE_SECRET_KEY, env.STRIPE_WEBHOOK_SECRET, env.UPSTASH_REDIS_REST_TOKEN];
  const hits = scanDir(dir, secrets);
  if (hits.length) {
    for (const h of hits) console.error(`SECRET IN BUNDLE: ${h.what} in ${h.file}`);
    process.exit(1);
  }
  console.log(`check-bundle: no secrets found in ${dir}`);
}
