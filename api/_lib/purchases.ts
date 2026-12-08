// Turning verified Stripe events into purchase rows. Kept apart from the HTTP handler so it can be tested offline.
import type Stripe from 'stripe';
import { applicationFeeCents } from '../../src/lib/market/rules.js';

export interface PurchaseRow {
  sessionId: string;
  patternId: string;
  buyerId: string;
  paymentIntentId: string | null;
  amountCents: number;
  feeCents: number;
  currency: string;
  status: 'pending' | 'paid' | 'failed';
}

export interface PurchaseStore {
  /** Idempotent on sessionId. 'duplicate_paid' when the buyer already owns the pattern from another session. */
  record(row: PurchaseRow): Promise<'ok' | 'duplicate_paid'>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Check the Stripe-Signature header against the raw body. Throws when it does not match or is too old (5 min). */
export function verifyEvent(stripe: Stripe, rawBody: string, signature: string | null, secret: string): Stripe.Event {
  if (!signature) throw new Error('missing signature');
  return stripe.webhooks.constructEvent(rawBody, signature, secret, 300);
}

export type Outcome = { action: 'recorded' | 'duplicate_paid' | 'ignored'; status?: PurchaseRow['status']; reason?: string };

export async function handleEvent(event: Stripe.Event, store: PurchaseStore): Promise<Outcome> {
  let status: PurchaseRow['status'];
  switch (event.type) {
    case 'checkout.session.completed':
      status = (event.data.object as Stripe.Checkout.Session).payment_status === 'paid' ? 'paid' : 'pending';
      break;
    case 'checkout.session.async_payment_succeeded': status = 'paid'; break;
    case 'checkout.session.async_payment_failed': status = 'failed'; break;
    default: return { action: 'ignored', reason: 'event type not handled' };
  }
  const s = event.data.object as Stripe.Checkout.Session;
  if (s.mode !== 'payment') return { action: 'ignored', reason: 'not a payment session' };
  // metadata was written by /api/checkout on the server, and the signature proves the event came from Stripe
  const patternId = s.metadata?.pattern_id ?? '';
  const buyerId = s.metadata?.buyer_id ?? '';
  if (!UUID.test(patternId) || !UUID.test(buyerId)) return { action: 'ignored', reason: 'not a marketplace session' };
  const amount = s.amount_total ?? 0;
  if (!Number.isInteger(amount) || amount <= 0) return { action: 'ignored', reason: 'no amount' };
  const row: PurchaseRow = {
    sessionId: s.id,
    patternId,
    buyerId,
    paymentIntentId: typeof s.payment_intent === 'string' ? s.payment_intent : s.payment_intent?.id ?? null,
    amountCents: amount,
    feeCents: applicationFeeCents(amount),
    currency: s.currency ?? 'usd',
    status,
  };
  const r = await store.record(row);
  return { action: r === 'ok' ? 'recorded' : 'duplicate_paid', status };
}
