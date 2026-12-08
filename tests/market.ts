// Marketplace unit tests: fee math, price rules, input schemas, lock logic, webhook signature and recording,
// env fail closed, log scrubbing, rate limit fallback, CORS, and the bundle secret check. Offline only.
import Stripe from 'stripe';
import { applicationFeeCents, canAcquire, creatorShareCents, formatPrice, isCategory, isValidPrice, lockState, LOCK_TTL_MS, HEARTBEAT_MS, CATEGORIES } from '../src/lib/market/rules.js';
import { checkoutBody, inviteInput, patternFileQuery, sellInput } from '../src/lib/market/schemas.js';
import { handleEvent, verifyEvent, type PurchaseRow, type PurchaseStore } from '../api/_lib/purchases.js';
import { allowedOrigins, ConfigError, requireEnv } from '../api/_lib/env.js';
import { scrub } from '../api/_lib/log.js';
import { memoryLimit } from '../api/_lib/rateLimit.js';
import { json, route } from '../api/_lib/http.js';
// @ts-expect-error plain JS module
import { scanText } from '../scripts/check-bundle.mjs';

let fails = 0, n = 0;
const ok = (c: unknown, msg: string) => { n++; if (!c) { fails++; console.error('FAIL', msg); } };
const eq = (a: unknown, b: unknown, msg: string) => ok(JSON.stringify(a) === JSON.stringify(b), `${msg}: got ${JSON.stringify(a)} want ${JSON.stringify(b)}`);
const throws = (f: () => unknown, msg: string) => { try { f(); ok(false, msg + ' (did not throw)'); } catch { ok(true, msg); } };

// ---- fees and prices
eq(applicationFeeCents(300), 45, '15% of $3.00');
eq(applicationFeeCents(500), 75, '15% of $5.00');
eq(applicationFeeCents(350), 53, '15% of $3.50 rounds 52.5 up');
eq(applicationFeeCents(325), 49, '15% of $3.25 rounds 48.75');
for (let c = 300; c <= 500; c++) ok(creatorShareCents(c) + applicationFeeCents(c) === c, `split adds up at ${c}`);
throws(() => applicationFeeCents(3.5), 'fractional cents refused');
throws(() => applicationFeeCents(-1), 'negative refused');
ok(isValidPrice(300) && isValidPrice(500) && isValidPrice(425), 'prices in range');
ok(!isValidPrice(299) && !isValidPrice(501) && !isValidPrice(400.5) && !isValidPrice('400') && !isValidPrice(NaN), 'prices out of range');
eq(formatPrice(450), '$4.50', 'formatting');
eq([...CATEGORIES], ['shirts', 'pants', 'jackets', 'hats'], 'categories');
ok(isCategory('hats') && !isCategory('dresses') && !isCategory(undefined), 'category check');

// ---- schemas
const U = '0b6f1a3e-9a43-4b37-9d8b-1c2d3e4f5a6b';
ok(checkoutBody.safeParse({ patternId: U }).success, 'checkout body ok');
ok(!checkoutBody.safeParse({ patternId: U, price: 1 }).success, 'checkout refuses a client price (strict)');
ok(!checkoutBody.safeParse({ patternId: "1' or 1=1" }).success, 'checkout refuses a non uuid');
ok(patternFileQuery.safeParse({ id: U }).success && !patternFileQuery.safeParse({ id: '../etc' }).success, 'file query');
ok(sellInput.safeParse({ title: 'Tee', description: '', category: 'shirts', priceCents: 400 }).success, 'sell ok');
ok(!sellInput.safeParse({ title: 'Tee', description: '', category: 'dresses', priceCents: 400 }).success, 'sell bad category');
ok(!sellInput.safeParse({ title: 'Tee', description: '', category: 'hats', priceCents: 600 }).success, 'sell price too high');
ok(!sellInput.safeParse({ title: '  ', description: '', category: 'hats', priceCents: 400 }).success, 'sell empty title');
eq(inviteInput.parse({ email: ' A@B.co ', role: 'editor' }).email, 'a@b.co', 'invite email normalised');
ok(!inviteInput.safeParse({ email: 'a@b.co', role: 'owner' }).success, 'cannot invite an owner');

// ---- lock
const t0 = 1_000_000_000;
eq(lockState({ lockedBy: null, lockedAt: null }, 'me', t0), 'free', 'unlocked');
eq(lockState({ lockedBy: 'me', lockedAt: t0 - 1000 }, 'me', t0), 'mine', 'mine');
eq(lockState({ lockedBy: 'you', lockedAt: t0 - 1000 }, 'me', t0), 'held', 'held by other');
eq(lockState({ lockedBy: 'you', lockedAt: t0 - LOCK_TTL_MS }, 'me', t0), 'stale', 'stale at 2 minutes');
eq(lockState({ lockedBy: 'you', lockedAt: new Date(t0 - 5000).toISOString() }, 'me', t0), 'held', 'ISO timestamps');
ok(!canAcquire({ lockedBy: 'you', lockedAt: t0 }, 'me', t0) && canAcquire({ lockedBy: 'you', lockedAt: t0 - LOCK_TTL_MS - 1 }, 'me', t0), 'acquire rule');
ok(!canAcquire({ lockedBy: null, lockedAt: null }, null, t0), 'signed out cannot lock');
ok(HEARTBEAT_MS * 3 < LOCK_TTL_MS, 'heartbeat well inside the TTL');

// ---- webhook signature and recording
const SECRET = 'whsec_testsecret123456';
const stripe = new Stripe('sk_test_offline_dummy');
const session = (over: Partial<Stripe.Checkout.Session> = {}) => ({
  id: 'cs_test_1', object: 'checkout.session', mode: 'payment', payment_status: 'paid', amount_total: 400, currency: 'usd',
  payment_intent: 'pi_1', metadata: { pattern_id: U, buyer_id: '1b6f1a3e-9a43-4b37-9d8b-1c2d3e4f5a6b' }, ...over,
});
const evt = (type: string, obj: object) => JSON.stringify({ id: 'evt_1', object: 'event', type, data: { object: obj } });
const payload = evt('checkout.session.completed', session());
const header = stripe.webhooks.generateTestHeaderString({ payload, secret: SECRET });
const event = verifyEvent(stripe, payload, header, SECRET);
eq(event.type, 'checkout.session.completed', 'valid signature accepted');
throws(() => verifyEvent(stripe, payload.replace('400', '1'), header, SECRET), 'tampered body refused');
throws(() => verifyEvent(stripe, payload, header, 'whsec_other'), 'wrong secret refused');
throws(() => verifyEvent(stripe, payload, null, SECRET), 'missing signature refused');
const old = stripe.webhooks.generateTestHeaderString({ payload, secret: SECRET, timestamp: Math.floor(Date.now() / 1000) - 3600 });
throws(() => verifyEvent(stripe, payload, old, SECRET), 'replayed old event refused');

const rows = new Map<string, PurchaseRow>();
const store: PurchaseStore = {
  async record(r) {
    const prev = rows.get(r.sessionId);
    if (prev?.status === 'paid' && r.status !== 'paid') return 'ok';
    rows.set(r.sessionId, r);
    return 'ok';
  },
};
const asEvent = (type: string, obj: object) => JSON.parse(evt(type, obj)) as Stripe.Event;
const run = async () => {
  eq((await handleEvent(event, store)).action, 'recorded', 'paid session recorded');
  eq(rows.get('cs_test_1')?.feeCents, 60, 'fee recorded from amount');
  eq((await handleEvent(event, store)).action, 'recorded', 'redelivery is fine');
  eq(rows.size, 1, 'redelivery does not duplicate');
  await handleEvent(asEvent('checkout.session.completed', session({ id: 'cs_async', payment_status: 'unpaid' })), store);
  eq(rows.get('cs_async')?.status, 'pending', 'delayed payment starts pending');
  await handleEvent(asEvent('checkout.session.async_payment_succeeded', session({ id: 'cs_async' })), store);
  eq(rows.get('cs_async')?.status, 'paid', 'async success marks paid');
  eq((await handleEvent(asEvent('customer.created', {}), store)).action, 'ignored', 'unknown events ignored');
  eq((await handleEvent(asEvent('checkout.session.completed', session({ id: 'cs_x', metadata: {} })), store)).action, 'ignored', 'foreign sessions ignored');
  eq((await handleEvent(asEvent('checkout.session.completed', session({ id: 'cs_y', mode: 'subscription' })), store)).action, 'ignored', 'non payment ignored');

  // ---- routes: CORS and errors (no network: the handler never reaches Supabase or Stripe)
  process.env.SITE_URL = 'https://tech-it.example';
  const r = route({ methods: ['POST'] }, async (_req, ctx) => json(ctx, 200, { ok: true }));
  const res1 = await r.fetch(new Request('https://tech-it.example/api/x', { method: 'POST', headers: { origin: 'https://evil.example' } }));
  eq(res1.status, 403, 'foreign origin refused');
  const res2 = await r.fetch(new Request('https://tech-it.example/api/x', { method: 'POST', headers: { origin: 'https://tech-it.example' } }));
  eq([res2.status, res2.headers.get('access-control-allow-origin')], [200, 'https://tech-it.example'], 'site origin allowed');
  const res3 = await r.fetch(new Request('https://tech-it.example/api/x', { method: 'GET' }));
  eq(res3.status, 405, 'wrong method');
  const boom = route({ methods: ['GET'] }, async () => { throw new Error('db password=hunter2 at line 3'); });
  const res4 = await boom.fetch(new Request('https://tech-it.example/api/x'));
  const body4 = await res4.text();
  ok(res4.status === 500 && !body4.includes('hunter2') && !body4.includes('at line'), 'no internals in error responses');
  const cfg = route({ methods: ['GET'] }, async () => { requireEnv(['STRIPE_SECRET_KEY'], {}); return new Response(); });
  eq((await cfg.fetch(new Request('https://tech-it.example/api/x'))).status, 503, 'missing config answers 503');
  const hook = route({ methods: ['POST'], browser: false }, async (_q, ctx) => json(ctx, 200, {}));
  eq((await hook.fetch(new Request('https://tech-it.example/api/x', { method: 'POST', headers: { origin: 'https://tech-it.example' } }))).status, 403, 'webhook refuses browsers');

  if (fails) { console.error(`market: ${fails} of ${n} failed`); process.exit(1); }
  console.log(`market: ${n} checks passed`);
};

// ---- env, logs, rate limit, bundle check
throws(() => requireEnv(['STRIPE_SECRET_KEY'], {}), 'missing secret fails closed');
throws(() => requireEnv(['STRIPE_SECRET_KEY'], { STRIPE_SECRET_KEY: 'pk_test_abc' }), 'publishable key is not a secret key');
try { requireEnv(['STRIPE_WEBHOOK_SECRET', 'SITE_URL'], { SITE_URL: 'javascript:alert(1)' }); } catch (e) { eq((e as ConfigError).missing, ['STRIPE_WEBHOOK_SECRET', 'SITE_URL'], 'lists every bad name'); }
eq(requireEnv(['SITE_URL'], { SITE_URL: 'https://a.example/' }).SITE_URL, 'https://a.example', 'site url trimmed');
eq(allowedOrigins({ SITE_URL: 'https://a.example', ALLOWED_ORIGINS: 'https://b.example, *, http://x/y' }), ['https://a.example', 'https://b.example'], 'origins filtered');
const s = JSON.stringify(scrub({ email: 'x@y.com', note: 'mail x@y.com key sk_live_abcdef123', nested: { authorization: 'Bearer abc' }, id: 7 }));
ok(!s.includes('x@y.com') && !s.includes('sk_live_abcdef123') && !s.includes('Bearer') && s.includes('7'), 'logs scrubbed');
eq([1, 2, 3, 4].map(() => memoryLimit('k', 3, 1000, 5).ok), [true, true, true, false], 'memory limit');
ok(memoryLimit('k', 3, 1000, 2000).ok, 'window resets');
eq(scanText('const a="sk_live_51Habcdefghijk"'), ['Stripe secret key'], 'bundle check finds a Stripe key');
eq(scanText('x=process.env.SUPABASE_SERVICE_ROLE_KEY'), ['SUPABASE_SERVICE_ROLE_KEY name'], 'bundle check finds the env name');
const jwt = (role: string) => ['eyJhbGciOiJIUzI1NiJ9', Buffer.from(JSON.stringify({ role, iss: 'supabase' })).toString('base64url'), 'c2lnbmF0dXJlc2lnbmF0dXJl'].join('.');
eq(scanText(`k="${jwt('service_role')}"`), ['Supabase service_role JWT'], 'bundle check finds a service role JWT');
eq(scanText(`k="${jwt('anon')}"`), [], 'anon key is allowed');
eq(scanText('ok', ['supersecretvalue123']), [], 'clean text');
eq(scanText('a supersecretvalue123 b', ['supersecretvalue123']), ['a secret value from the build environment'], 'finds env secret values');

void run();
