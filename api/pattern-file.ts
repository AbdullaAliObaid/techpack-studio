// GET /api/pattern-file?id=<pattern id> -> { url, expiresIn }. A 60 second signed download link for the private
// pattern file, only for its creator or a buyer with a paid purchase.
import { admin, requireUser } from './_lib/clients.js';
import { requireEnv } from './_lib/env.js';
import { HttpError, json, limitUser, parse, route } from './_lib/http.js';
import { patternFileQuery } from '../src/lib/market/schemas.js';

const SIGNED_URL_SECONDS = 60;

export default route({ methods: ['GET'] }, async (req, ctx) => {
  requireEnv(['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']);
  const user = await requireUser(req);
  await limitUser(user.id, 'pattern-file', 30);
  const { id } = parse(patternFileQuery, Object.fromEntries(new URL(req.url).searchParams));
  const db = admin();
  const { data: pattern, error } = await db.from('patterns').select('id, creator_id, file_path').eq('id', id).maybeSingle();
  if (error) throw new Error('pattern lookup failed');
  // the same answer for "does not exist" and "not yours", so ids cannot be probed
  const denied = new HttpError(403, 'not_owned', 'Buy this pattern to open it.');
  if (!pattern) throw denied;
  if (pattern.creator_id !== user.id) {
    const { data: bought, error: pErr } = await db.from('purchases').select('id').eq('pattern_id', id).eq('buyer_id', user.id).eq('status', 'paid').maybeSingle();
    if (pErr) throw new Error('purchase lookup failed');
    if (!bought) throw denied;
  }
  const { data: signed, error: sErr } = await db.storage.from('pattern-files').createSignedUrl(pattern.file_path, SIGNED_URL_SECONDS, { download: true });
  if (sErr || !signed?.signedUrl) throw new Error('could not sign url');
  return json(ctx, 200, { url: signed.signedUrl, expiresIn: SIGNED_URL_SECONDS });
});
