// POST /api/connect/onboard -> { url }. Creates (once) a Stripe Express connected account for the signed in creator
// and returns a one time onboarding link.
import { admin, requireUser, stripe } from '../_lib/clients.js';
import { requireEnv } from '../_lib/env.js';
import { json, limitUser, readJson, route } from '../_lib/http.js';
import { connectOnboardBody } from '../../src/lib/market/schemas.js';

export default route({ methods: ['POST'] }, async (req, ctx) => {
  const { SITE_URL } = requireEnv(['SITE_URL', 'STRIPE_SECRET_KEY', 'SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']);
  const user = await requireUser(req);
  await limitUser(user.id, 'connect', 5);
  await readJson(req, connectOnboardBody);
  const db = admin();
  const { data: profile, error } = await db.from('profiles').select('stripe_account_id').eq('id', user.id).maybeSingle();
  if (error || !profile) throw new Error('profile lookup failed');

  let account = profile.stripe_account_id as string | null;
  if (!account) {
    const created = await stripe().accounts.create({
      type: 'express',
      capabilities: { card_payments: { requested: true }, transfers: { requested: true } },
      metadata: { user_id: user.id },
    }, { idempotencyKey: `connect-account-${user.id}` });
    // only set it when still empty, so two tabs racing end up with one account
    const { data: set } = await db.from('profiles').update({ stripe_account_id: created.id }).eq('id', user.id).is('stripe_account_id', null).select('stripe_account_id');
    if (set && set.length) account = created.id;
    else {
      const { data: again } = await db.from('profiles').select('stripe_account_id').eq('id', user.id).maybeSingle();
      account = (again?.stripe_account_id as string | null) ?? created.id;
    }
  }
  const link = await stripe().accountLinks.create({
    account: account!,
    type: 'account_onboarding',
    refresh_url: `${SITE_URL}/?connect=refresh`,
    return_url: `${SITE_URL}/?connect=done`,
  });
  return json(ctx, 200, { url: link.url });
});
