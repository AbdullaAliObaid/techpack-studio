/// <reference types="vite/client" />
// The browser's Supabase client. Only the public URL and the anon (publishable) key are used here; row level security
// on the database decides what they can do. Without the two env vars the app works as before, fully local.
import type { SupabaseClient } from '@supabase/supabase-js';

const URL_ = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() ?? '';
const KEY = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() ?? '';

/** Refuse a key that would give the browser admin rights (a service role JWT or a new style secret key). */
function isPublicKey(k: string): boolean {
  if (k.startsWith('sb_secret_')) return false;
  if (k.startsWith('sb_publishable_')) return true;
  const part = k.split('.')[1];
  if (!part) return false;
  try {
    const payload = JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/')));
    return payload?.role === 'anon';
  } catch {
    return false;
  }
}

const keyOk = KEY.length > 20 && isPublicKey(KEY);
if (KEY && !keyOk) console.error('tech-it: VITE_SUPABASE_ANON_KEY is not a public anon key. Cloud features are off.');

/** True when the marketplace and shared projects can be used. */
export const cloudConfigured = /^https:\/\/[a-z0-9.-]+$/i.test(URL_) && keyOk;
export const supabaseUrl = URL_;
export const supabaseAnonKey = KEY;

/** OAuth providers switched on in Supabase, listed in VITE_SUPABASE_OAUTH (for example "google,apple"). */
export const OAUTH_PROVIDERS = ((import.meta.env.VITE_SUPABASE_OAUTH as string | undefined) ?? '')
  .split(',').map((s) => s.trim()).filter((s): s is 'google' | 'apple' | 'github' => s === 'google' || s === 'apple' || s === 'github');

let client: Promise<SupabaseClient> | null = null;
/** Loaded on demand so the local only app never downloads it. */
export function supabase(): Promise<SupabaseClient> {
  if (!cloudConfigured) return Promise.reject(new Error('The marketplace is not set up yet.'));
  client ??= import('@supabase/supabase-js').then(({ createClient }) =>
    createClient(URL_, KEY, {
      auth: { flowType: 'pkce', persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: 'techit.auth' },
    }),
  );
  return client;
}
