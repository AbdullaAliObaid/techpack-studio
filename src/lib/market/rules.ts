// Marketplace rules shared by the browser and the server (/api). Pure: no imports, no network.
// The database enforces the same limits (CHECK constraints), so changing them here alone has no effect.

export const CATEGORIES = ['shirts', 'pants', 'jackets', 'hats'] as const;
export type MarketCategory = (typeof CATEGORIES)[number];
export const CATEGORY_LABEL: Record<MarketCategory, string> = { shirts: 'Shirts', pants: 'Pants', jackets: 'Jackets', hats: 'Hats' };

export const MIN_PRICE_CENTS = 300;
export const MAX_PRICE_CENTS = 500;
export const PRICE_STEP_CENTS = 25;
/** Platform fee in basis points (1500 = 15%). */
export const PLATFORM_FEE_BPS = 1500;

export const isCategory = (v: unknown): v is MarketCategory => typeof v === 'string' && (CATEGORIES as readonly string[]).includes(v);

export function isValidPrice(cents: unknown): cents is number {
  return typeof cents === 'number' && Number.isInteger(cents) && cents >= MIN_PRICE_CENTS && cents <= MAX_PRICE_CENTS;
}

/** The platform's cut of a sale, in cents, rounded to the nearest cent (half up). */
export function applicationFeeCents(amountCents: number): number {
  if (!Number.isInteger(amountCents) || amountCents < 0) throw new Error('amount must be a whole number of cents');
  return Math.round((amountCents * PLATFORM_FEE_BPS) / 10000);
}

/** What the creator receives before Stripe's own processing fee. */
export const creatorShareCents = (amountCents: number) => amountCents - applicationFeeCents(amountCents);

export function formatPrice(cents: number, currency = 'usd'): string {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: currency.toUpperCase() }).format(cents / 100);
}

// ---- edit lock (mirrors acquire_project_lock in the database) ----

/** A lock older than this can be taken over (the holder closed the tab without letting go). */
export const LOCK_TTL_MS = 2 * 60 * 1000;
/** How often the holder renews the lock. Well inside the TTL so one missed beat does not lose it. */
export const HEARTBEAT_MS = 30 * 1000;

export interface LockInfo { lockedBy: string | null; lockedAt: string | number | null }
export type LockState = 'free' | 'mine' | 'held' | 'stale';

export function lockState(lock: LockInfo, me: string | null, now = Date.now()): LockState {
  if (!lock.lockedBy || lock.lockedAt == null) return 'free';
  const at = typeof lock.lockedAt === 'number' ? lock.lockedAt : Date.parse(lock.lockedAt);
  if (!Number.isFinite(at) || now - at >= LOCK_TTL_MS) return 'stale';
  return me && lock.lockedBy === me ? 'mine' : 'held';
}

/** Can `me` take the lock right now (same rule as the database)? */
export const canAcquire = (lock: LockInfo, me: string | null, now = Date.now()) => !!me && lockState(lock, me, now) !== 'held';

/** Storage paths: everything a user uploads lives in a folder named after their user id. */
export const previewPath = (userId: string, patternId: string, ext: 'png' | 'webp' | 'jpg' = 'png') => `${userId}/${patternId}.${ext}`;
export const filePath = (userId: string, patternId: string) => `${userId}/${patternId}.techit`;
