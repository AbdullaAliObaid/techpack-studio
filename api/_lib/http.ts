// Request plumbing shared by every function: method check, CORS limited to the site origin, body size limit, JSON
// validation with zod, rate limits, and errors that never leak stack traces or internals.
import type { ZodType } from 'zod';
import { allowedOrigins, ConfigError } from './env.js';
import { hashId, log } from './log.js';
import { rateLimit } from './rateLimit.js';

export class HttpError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
    this.name = 'HttpError';
  }
}

const BASE_HEADERS: Record<string, string> = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
};

export interface Ctx { requestId: string; ip: string; origin: string | null; cors: Record<string, string> }

export function json(ctx: Ctx | null, status: number, body: unknown, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...BASE_HEADERS, ...(ctx?.cors ?? {}), ...extra } });
}

export function clientIp(req: Request): string {
  const h = req.headers;
  return h.get('x-real-ip') || h.get('x-vercel-forwarded-for')?.split(',')[0]?.trim() || h.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
}

interface Options { methods: string[]; browser?: boolean }

/**
 * Wrap a handler. `browser: true` endpoints answer CORS preflight for the site origin and refuse any other Origin.
 * The Stripe webhook sets browser: false (server to server, no CORS headers at all).
 */
export function route(opts: Options, fn: (req: Request, ctx: Ctx) => Promise<Response>) {
  return {
    async fetch(req: Request): Promise<Response> {
      const ctx: Ctx = { requestId: crypto.randomUUID(), ip: clientIp(req), origin: req.headers.get('origin'), cors: {} };
      const path = new URL(req.url).pathname;
      try {
        if (opts.browser !== false) {
          const allowed = allowedOrigins();
          if (ctx.origin) {
            if (!allowed.includes(ctx.origin)) throw new HttpError(403, 'origin_not_allowed', 'This origin may not call the API.');
            ctx.cors = {
              'Access-Control-Allow-Origin': ctx.origin,
              'Access-Control-Allow-Methods': [...opts.methods, 'OPTIONS'].join(', '),
              'Access-Control-Allow-Headers': 'Authorization, Content-Type',
              'Access-Control-Max-Age': '600',
              Vary: 'Origin',
            };
          }
          if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...ctx.cors, 'Cache-Control': 'no-store' } });
        } else if (ctx.origin) {
          throw new HttpError(403, 'origin_not_allowed', 'Not available from a browser.');
        }
        if (!opts.methods.includes(req.method)) throw new HttpError(405, 'method_not_allowed', 'Method not allowed.');
        // a coarse per IP limit for every endpoint, on top of each endpoint's own per user limit
        // (not for the Stripe webhook: Stripe sends bursts from few IPs, and the signature check is cheap)
        const lim = opts.browser === false ? { ok: true } : await rateLimit(`ip:${hashId(ctx.ip)}`, 120, 60_000);
        if (!lim.ok) throw new HttpError(429, 'rate_limited', 'Too many requests. Try again in a minute.');
        const res = await fn(req, ctx);
        log('info', 'request', { requestId: ctx.requestId, path, method: req.method, status: res.status, ip: hashId(ctx.ip) });
        return res;
      } catch (e) {
        if (e instanceof HttpError) {
          log(e.status >= 500 ? 'error' : 'info', 'request_refused', { requestId: ctx.requestId, path, status: e.status, code: e.code, ip: hashId(ctx.ip) });
          return json(ctx, e.status, { error: e.code, message: e.message, requestId: ctx.requestId });
        }
        if (e instanceof ConfigError) {
          log('error', 'not_configured', { requestId: ctx.requestId, path, missing: e.missing });
          return json(ctx, 503, { error: 'not_configured', message: 'The marketplace is not set up yet.', requestId: ctx.requestId });
        }
        log('error', 'unhandled', { requestId: ctx.requestId, path, name: (e as Error)?.name, message: (e as Error)?.message });
        return json(ctx, 500, { error: 'server_error', message: 'Something went wrong. Try again.', requestId: ctx.requestId });
      }
    },
  };
}

/** Read the body as text, refusing anything larger than `max` bytes. */
export async function readText(req: Request, max: number): Promise<string> {
  const len = Number(req.headers.get('content-length') ?? '0');
  if (len > max) throw new HttpError(413, 'too_large', 'Request is too large.');
  const text = await req.text();
  if (Buffer.byteLength(text) > max) throw new HttpError(413, 'too_large', 'Request is too large.');
  return text;
}

export async function readJson<T>(req: Request, schema: ZodType<T>, max = 8 * 1024): Promise<T> {
  if (!(req.headers.get('content-type') ?? '').toLowerCase().startsWith('application/json')) throw new HttpError(415, 'bad_content_type', 'Send JSON.');
  let raw: unknown;
  try { raw = JSON.parse((await readText(req, max)) || '{}'); } catch (e) { if (e instanceof HttpError) throw e; throw new HttpError(400, 'bad_json', 'Body is not valid JSON.'); }
  return parse(schema, raw);
}

export function parse<T>(schema: ZodType<T>, raw: unknown): T {
  const r = schema.safeParse(raw);
  if (!r.success) throw new HttpError(400, 'bad_input', r.error.issues[0]?.message ?? 'Invalid input.');
  return r.data;
}

export async function limitUser(userId: string, action: string, limit: number, windowMs = 60_000) {
  const r = await rateLimit(`${action}:${userId}`, limit, windowMs);
  if (!r.ok) throw new HttpError(429, 'rate_limited', 'Too many requests. Try again in a minute.');
}
