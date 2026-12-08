// POST /api/checkout { patternId } -> { url }. Starts a Stripe Checkout destination charge to the creator's connected
// account, keeping a 15% application fee. The price comes from the database, never from the browser.
import { createHash } from 'node:crypto';
import { admin, requireUser, stripe } from './_lib/clients.js';
import { requireEnv } from './_lib/env.js';
import { HttpError, json, limitUser, readJson, route } from './_lib/http.js';
import { checkoutBody } from '../src/lib/market/schemas.js';
import { applicationFeeCents, isValidPrice } from '../src/lib/market/rules.js';

export default route({ methods: ['POST'] }, async (req, ctx) => {
  const { SITE_URL } = requireEnv(['SITE_URL', 'STRIPE_SECRET_KEY', 'SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']);
  const user = await requireUser(req);
  await limitUser(user.id, 'checkout', 10);
  const { patternId } = await readJson(req, checkoutBody);
  const db = admin();

  const { data: pattern, error } = await db.from('patterns')
    .select('id, title, price_cents, currency, creator_id, published').eq('id', patternId).maybeSingle();
  if (error) throw new Error('pattern lookup failed');
  if (!pattern || !pattern.published) throw new HttpError(404, 'not_found', 'This pattern is not for sale.');
  if (pattern.creator_id === user.id) throw new HttpError(409, 'own_pattern', 'This is your own pattern.');
  if (!isValidPrice(pattern.price_cents)) throw new HttpError(409, 'bad_price', 'This pattern has an invalid price.');

  const { data: owned } = await db.from('purchases').select('id').eq('pattern_id', patternId).eq('buyer_id', user.id).eq('status', 'paid').maybeSingle();
  if (owned) throw new HttpError(409, 'already_owned', 'You already own this pattern.');

  const { data: creator } = await db.from('profiles').select('stripe_account_id, stripe_onboarded').eq('id', pattern.creator_id).maybeSingle();
  if (!creator?.stripe_account_id || !creator.stripe_onboarded) throw new HttpError(409, 'creator_not_ready', 'This creator cannot take payments yet.');

  const price = pattern.price_cents as number;
  const fee = applicationFeeCents(price);
  // same buyer, pattern and price within 15 minutes reuse one session (double clicks, retries)
  const idem = createHash('sha256').update(`checkout|${user.id}|${patternId}|${price}|${Math.floor(Date.now() / 900_000)}`).digest('hex');
  const metadata = { pattern_id: patternId, buyer_id: user.id };
  const session = await stripe().checkout.sessions.create({
    mode: 'payment',
    line_items: [{ quantity: 1, price_data: { currency: pattern.currency ?? 'usd', unit_amount: price, product_data: { name: String(pattern.title).slice(0, 80) } } }],
    payment_intent_data: { application_fee_amount: fee, transfer_data: { destination: creator.stripe_account_id }, metadata },
    metadata,
    client_reference_id: user.id,
    ...(user.email ? { customer_email: user.email } : {}),
    success_url: `${SITE_URL}/?purchase=success&pattern=${patternId}`,
    cancel_url: `${SITE_URL}/?purchase=cancelled`,
    expires_at: Math.floor(Date.now() / 1000) + 30 * 60,
  }, { idempotencyKey: idem });
  if (!session.url) throw new Error('checkout session has no url');
  return json(ctx, 200, { url: session.url });
});
