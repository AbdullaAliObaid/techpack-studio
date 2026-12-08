// POST /api/stripe-webhook. Stripe calls this after Checkout. The raw body is verified against STRIPE_WEBHOOK_SECRET
// before anything is read from it; only then is the purchase recorded with the service role.
import { admin, stripe } from './_lib/clients.js';
import { requireEnv } from './_lib/env.js';
import { HttpError, json, readText, route } from './_lib/http.js';
import { log } from './_lib/log.js';
import { handleEvent, verifyEvent, type PurchaseStore } from './_lib/purchases.js';

const store: PurchaseStore = {
  async record(row) {
    const { data, error } = await admin().rpc('record_purchase', {
      p_session: row.sessionId, p_pattern: row.patternId, p_buyer: row.buyerId, p_intent: row.paymentIntentId,
      p_amount: row.amountCents, p_fee: row.feeCents, p_currency: row.currency, p_status: row.status,
    });
    if (error) throw new Error(`record_purchase failed: ${error.code ?? ''}`);
    return data === 'duplicate_paid' ? 'duplicate_paid' : 'ok';
  },
};

export default route({ methods: ['POST'], browser: false }, async (req, ctx) => {
  const { STRIPE_WEBHOOK_SECRET } = requireEnv(['STRIPE_WEBHOOK_SECRET', 'STRIPE_SECRET_KEY', 'SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']);
  const raw = await readText(req, 512 * 1024);
  let event;
  try {
    event = verifyEvent(stripe(), raw, req.headers.get('stripe-signature'), STRIPE_WEBHOOK_SECRET);
  } catch {
    throw new HttpError(400, 'bad_signature', 'Signature check failed.');
  }
  // a database error throws, so Stripe gets a 500 and retries; everything else answers 200 right away
  const out = await handleEvent(event, store);
  log(out.action === 'duplicate_paid' ? 'warn' : 'info', 'stripe_event', { requestId: ctx.requestId, eventId: event.id, type: event.type, ...out });
  return json(ctx, 200, { received: true });
});
