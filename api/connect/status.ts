// GET /api/connect/status -> { hasAccount, onboarded }. Asks Stripe whether the creator's account can take payments
// and stores the answer in profiles.stripe_onboarded (which the database checks before a pattern can be published).
import { admin, requireUser, stripe } from '../_lib/clients.js';
import { requireEnv } from '../_lib/env.js';
import { json, limitUser, route } from '../_lib/http.js';

export default route({ methods: ['GET'] }, async (req, ctx) => {
  requireEnv(['STRIPE_SECRET_KEY', 'SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']);
  const user = await requireUser(req);
  await limitUser(user.id, 'connect-status', 20);
  const db = admin();
  const { data: profile, error } = await db.from('profiles').select('stripe_account_id, stripe_onboarded').eq('id', user.id).maybeSingle();
  if (error || !profile) throw new Error('profile lookup failed');
  if (!profile.stripe_account_id) return json(ctx, 200, { hasAccount: false, onboarded: false });
  const acct = await stripe().accounts.retrieve(profile.stripe_account_id);
  const onboarded = !!(acct.details_submitted && acct.charges_enabled);
  if (onboarded !== profile.stripe_onboarded) {
    const { error: upErr } = await db.from('profiles').update({ stripe_onboarded: onboarded }).eq('id', user.id);
    if (upErr) throw new Error('profile update failed');
  }
  return json(ctx, 200, { hasAccount: true, onboarded });
});
