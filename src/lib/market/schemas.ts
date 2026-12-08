// Input schemas for the marketplace API, shared by the browser (form checks) and the server (the real check).
import { z } from 'zod';
import { CATEGORIES, MAX_PRICE_CENTS, MIN_PRICE_CENTS } from './rules.js';

const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, 'Not a valid id');

export const checkoutBody = z.object({ patternId: uuid }).strict();
export const patternFileQuery = z.object({ id: uuid }).strict();
export const connectOnboardBody = z.object({}).strict();

export const sellInput = z.object({
  title: z.string().trim().min(1, 'Give it a name').max(80, 'Keep the name under 80 characters'),
  description: z.string().trim().max(1000, 'Keep the description under 1000 characters'),
  category: z.enum(CATEGORIES),
  priceCents: z.number().int().min(MIN_PRICE_CENTS, 'The lowest price is $3').max(MAX_PRICE_CENTS, 'The highest price is $5'),
  styleId: z.string().max(60).optional(),
}).strict();
export type SellInput = z.infer<typeof sellInput>;

export const inviteInput = z.object({
  email: z.string().trim().toLowerCase().max(254).email('Enter a valid email'),
  role: z.enum(['editor', 'viewer']),
}).strict();

/** First error message of a failed parse, for showing to a person. */
export const firstIssue = (e: z.ZodError) => e.issues[0]?.message ?? 'Check the details and try again.';
