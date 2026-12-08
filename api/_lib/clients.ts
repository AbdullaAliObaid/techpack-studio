// Server side clients. The service role key and the Stripe secret key exist only here (never in the browser bundle).
import Stripe from 'stripe';
import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js';
import { requireEnv } from './env.js';
import { HttpError } from './http.js';

let stripeClient: { key: string; client: Stripe } | null = null;
export function stripe(): Stripe {
  const { STRIPE_SECRET_KEY } = requireEnv(['STRIPE_SECRET_KEY']);
  if (!stripeClient || stripeClient.key !== STRIPE_SECRET_KEY) {
    stripeClient = { key: STRIPE_SECRET_KEY, client: new Stripe(STRIPE_SECRET_KEY, { maxNetworkRetries: 2, timeout: 10_000, appInfo: { name: 'tech-it' } }) };
  }
  return stripeClient.client;
}

let adminClient: { key: string; client: SupabaseClient } | null = null;
/** Supabase with the service role: bypasses RLS, so every use checks ownership itself. */
export function admin(): SupabaseClient {
  const env = requireEnv(['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']);
  const key = env.SUPABASE_URL + env.SUPABASE_SERVICE_ROLE_KEY;
  if (!adminClient || adminClient.key !== key) {
    adminClient = {
      key,
      client: createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } }),
    };
  }
  return adminClient.client;
}

/**
 * The signed in user, verified by Supabase Auth on the server (signature, expiry and that the session was not
 * revoked). Never trusts a user id sent in the body.
 */
export async function requireUser(req: Request): Promise<User> {
  const m = /^Bearer\s+([A-Za-z0-9._-]{20,4096})$/.exec(req.headers.get('authorization') ?? '');
  if (!m) throw new HttpError(401, 'unauthenticated', 'Sign in first.');
  const { data, error } = await admin().auth.getUser(m[1]);
  if (error || !data.user) throw new HttpError(401, 'unauthenticated', 'Your session has ended. Sign in again.');
  return data.user;
}
