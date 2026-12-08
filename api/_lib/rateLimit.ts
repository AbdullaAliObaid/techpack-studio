// Fixed window rate limit. Uses Upstash Redis (REST) when UPSTASH_REDIS_REST_URL and _TOKEN are set, so the limit is
// shared by every function instance. Otherwise falls back to memory per instance (weaker: each cold start has its
// own counter) and logs a warning once.
import { upstash } from './env.js';
import { log } from './log.js';

export interface LimitResult { ok: boolean; remaining: number; resetMs: number }

const memory = new Map<string, { n: number; until: number }>();
let warned = false;

export function memoryLimit(key: string, limit: number, windowMs: number, now = Date.now()): LimitResult {
  const e = memory.get(key);
  if (!e || e.until <= now) {
    memory.set(key, { n: 1, until: now + windowMs });
    if (memory.size > 10000) for (const [k, v] of memory) if (v.until <= now) memory.delete(k);
    return { ok: true, remaining: limit - 1, resetMs: windowMs };
  }
  e.n++;
  return { ok: e.n <= limit, remaining: Math.max(0, limit - e.n), resetMs: e.until - now };
}

export async function rateLimit(key: string, limit: number, windowMs: number): Promise<LimitResult> {
  const up = upstash();
  if (!up) {
    if (!warned) { warned = true; log('warn', 'rate_limit_memory_fallback', { hint: 'Set UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN for a shared limit.' }); }
    return memoryLimit(key, limit, windowMs);
  }
  const bucket = Math.floor(Date.now() / windowMs);
  const k = `rl:${key}:${bucket}`;
  try {
    const r = await fetch(`${up.url}/pipeline`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${up.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify([['INCR', k], ['PEXPIRE', k, String(windowMs)]]),
      signal: AbortSignal.timeout(1500),
    });
    if (!r.ok) throw new Error(`upstash ${r.status}`);
    const data = (await r.json()) as { result?: number }[];
    const n = Number(data[0]?.result ?? 0);
    return { ok: n <= limit, remaining: Math.max(0, limit - n), resetMs: (bucket + 1) * windowMs - Date.now() };
  } catch (e) {
    log('warn', 'rate_limit_upstash_failed', { reason: (e as Error).message });
    return memoryLimit(key, limit, windowMs);
  }
}
