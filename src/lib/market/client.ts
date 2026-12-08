// Browser side of the marketplace and shared projects: database reads under RLS, uploads into the user's own
// storage folder, and calls to /api for anything that needs a secret (checkout, Connect, signed downloads).
import type { Project } from '../../store';
import { supabase, supabaseAnonKey, supabaseUrl } from '../supabase';
import { CATEGORIES, filePath, previewPath, type MarketCategory } from './rules';
import { sellInput, firstIssue, inviteInput, type SellInput } from './schemas';
import { buildShareFile, shareFileBlob } from '../../components/uiData';
import { SCHEMA_VERSION } from '../upgrade';

export interface MarketPattern {
  id: string; creator_id: string; creator_name: string; title: string; description: string;
  category: MarketCategory; price_cents: number; currency: string; preview_path: string | null; style_id: string | null; created_at: string;
}
const PATTERN_COLS = 'id, creator_id, creator_name, title, description, category, price_cents, currency, preview_path, style_id, created_at';

async function token(): Promise<string> {
  const sb = await supabase();
  const { data } = await sb.auth.getSession();
  const t = data.session?.access_token;
  if (!t) throw new Error('Sign in first.');
  return t;
}

async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(path, {
    ...init,
    credentials: 'same-origin',
    headers: { ...(init.body ? { 'Content-Type': 'application/json' } : {}), Authorization: `Bearer ${await token()}`, ...(init.headers ?? {}) },
  });
  let body: { message?: string } & Record<string, unknown> = {};
  try { body = await res.json(); } catch { /* not JSON */ }
  if (!res.ok) throw new Error(typeof body.message === 'string' ? body.message : 'Something went wrong. Try again.');
  return body as T;
}

/** Only ever send the browser to Stripe's own pages. */
function goToStripe(url: unknown, hosts: string[]) {
  const u = typeof url === 'string' ? new URL(url) : null;
  if (!u || u.protocol !== 'https:' || !hosts.includes(u.hostname)) throw new Error('Unexpected payment link.');
  window.location.assign(u.toString());
}

// ---------------------------------------------------------------- catalogue

export async function listPatterns(opts: { category: MarketCategory | 'all'; query: string }): Promise<MarketPattern[]> {
  const sb = await supabase();
  let q = sb.from('public_patterns').select(PATTERN_COLS).order('created_at', { ascending: false }).limit(60);
  if (opts.category !== 'all' && (CATEGORIES as readonly string[]).includes(opts.category)) q = q.eq('category', opts.category);
  const text = opts.query.trim().slice(0, 100);
  if (text) q = q.textSearch('search', text, { type: 'websearch', config: 'simple' });
  const { data, error } = await q;
  if (error) throw new Error('Could not load the marketplace. Try again.');
  return (data ?? []) as MarketPattern[];
}

let previewBase: string | null = null;
export function previewUrl(path: string | null): string | null {
  if (!path) return null;
  previewBase ??= `${supabaseUrl}/storage/v1/object/public/pattern-previews/`;
  return previewBase + path.split('/').map(encodeURIComponent).join('/');
}

/** Ids of patterns this user has paid for. */
export async function ownedPatternIds(userId: string): Promise<Set<string>> {
  const sb = await supabase();
  const { data } = await sb.from('purchases').select('pattern_id').eq('buyer_id', userId).eq('status', 'paid');
  return new Set((data ?? []).map((r: { pattern_id: string }) => r.pattern_id));
}

export async function buyPattern(patternId: string) {
  const { url } = await api<{ url: string }>('/api/checkout', { method: 'POST', body: JSON.stringify({ patternId }) });
  goToStripe(url, ['checkout.stripe.com']);
}

/** Download a bought (or own) pattern through a 60 s signed link, as a .techit file. */
export async function downloadPattern(patternId: string, title: string): Promise<File> {
  const { url } = await api<{ url: string }>(`/api/pattern-file?id=${encodeURIComponent(patternId)}`);
  if (!String(url).startsWith(`${supabaseUrl}/storage/v1/`)) throw new Error('Unexpected download link.');
  const res = await fetch(url);
  if (!res.ok) throw new Error('The download link expired. Try again.');
  const blob = await res.blob();
  return new File([blob], `${title.replace(/[^a-z0-9]+/gi, '_') || 'pattern'}.techit`, { type: 'application/json' });
}

// ---------------------------------------------------------------- selling

export async function connectStatus(): Promise<{ hasAccount: boolean; onboarded: boolean }> {
  return api('/api/connect/status');
}
export async function startOnboarding() {
  const { url } = await api<{ url: string }>('/api/connect/onboard', { method: 'POST', body: '{}' });
  goToStripe(url, ['connect.stripe.com']);
}

export async function sellPattern(userId: string, project: Project, input: SellInput, preview: Blob): Promise<string> {
  const parsed = sellInput.safeParse(input);
  if (!parsed.success) throw new Error(firstIssue(parsed.error));
  if (preview.size > 1024 * 1024) throw new Error('The preview picture is too large.');
  const sb = await supabase();
  const id = crypto.randomUUID();
  const ext = preview.type === 'image/webp' ? 'webp' : preview.type === 'image/jpeg' ? 'jpg' : 'png';
  const pPath = previewPath(userId, id, ext), fPath = filePath(userId, id);
  const file = shareFileBlob(buildShareFile([{ ...structuredClone(project), imported: undefined }]));
  if (file.size > 5 * 1024 * 1024) throw new Error('This project is too large to sell (over 5 MB).');
  const up1 = await sb.storage.from('pattern-previews').upload(pPath, preview, { contentType: preview.type || 'image/png', upsert: false });
  if (up1.error) throw new Error('Could not upload the preview. Try again.');
  const up2 = await sb.storage.from('pattern-files').upload(fPath, new Blob([file], { type: 'application/json' }), { contentType: 'application/json', upsert: false });
  if (up2.error) { await sb.storage.from('pattern-previews').remove([pPath]); throw new Error('Could not upload the pattern. Try again.'); }
  const d = parsed.data;
  const { error } = await sb.from('patterns').insert({
    id, title: d.title, description: d.description, category: d.category, price_cents: d.priceCents,
    preview_path: pPath, file_path: fPath, style_id: d.styleId ?? null, published: true,
  });
  if (error) {
    await sb.storage.from('pattern-previews').remove([pPath]);
    await sb.storage.from('pattern-files').remove([fPath]);
    throw new Error(error.code === '42501' ? 'Set up payouts before selling.' : 'Could not publish the pattern. Try again.');
  }
  return id;
}

// ---------------------------------------------------------------- shared projects

export type Role = 'owner' | 'editor' | 'viewer';
export interface CloudProject { id: string; name: string; owner_id: string; updated_at: string; role: Role; localId: string | null }
export interface LockStatus { free: boolean; locked_by: string | null; locked_by_name: string | null; locked_at: string | null; updated_at?: string }

const MAP_KEY = 'techit.cloud.v1';
type CloudMap = Record<string, string>; // local project id -> cloud project id
function readMap(): CloudMap {
  try { const v = JSON.parse(localStorage.getItem(MAP_KEY) || '{}'); return v && typeof v === 'object' ? v : {}; } catch { return {}; }
}
export const cloudIdOf = (localId: string): string | null => readMap()[localId] ?? null;
export function linkCloud(localId: string, cloudId: string) {
  try { localStorage.setItem(MAP_KEY, JSON.stringify({ ...readMap(), [localId]: cloudId })); } catch { /* storage full */ }
}
export function unlinkCloud(localId: string) {
  const m = readMap(); delete m[localId];
  try { localStorage.setItem(MAP_KEY, JSON.stringify(m)); } catch { /* storage full */ }
}

export async function listCloudProjects(userId: string): Promise<CloudProject[]> {
  const sb = await supabase();
  const { data, error } = await sb.from('project_members').select('role, projects(id, name, owner_id, updated_at, local_id:data->>id)').eq('user_id', userId);
  if (error) throw new Error('Could not load shared projects.');
  type Row = { role: Role; projects: { id: string; name: string; owner_id: string; updated_at: string; local_id: string | null } | null };
  return ((data ?? []) as unknown as Row[]).flatMap((r) => (r.projects ? [{
    id: r.projects.id, name: r.projects.name, owner_id: r.projects.owner_id, updated_at: r.projects.updated_at, role: r.role,
    localId: r.projects.local_id ?? null,
  }] : [])).sort((a, b) => b.updated_at.localeCompare(a.updated_at));
}

/** Put a local project in the cloud (once) so it can be shared. Returns the cloud id. */
export async function ensureCloudProject(project: Project): Promise<string> {
  const known = cloudIdOf(project.id);
  if (known) return known;
  const sb = await supabase();
  const id = crypto.randomUUID();
  const { error } = await sb.from('projects').insert({ id, name: project.name.slice(0, 120), data: { ...project, schema: SCHEMA_VERSION }, schema: SCHEMA_VERSION });
  if (error) throw new Error('Could not put this project online. Try again.');
  linkCloud(project.id, id);
  return id;
}

export async function fetchCloudProject(cloudId: string): Promise<{ data: unknown; updated_at: string; role: Role | null }> {
  const sb = await supabase();
  const { data, error } = await sb.from('projects').select('data, updated_at').eq('id', cloudId).maybeSingle();
  if (error || !data) throw new Error('This shared project is no longer available.');
  const { data: r } = await sb.rpc('project_role', { p_project: cloudId });
  return { data: data.data, updated_at: data.updated_at, role: (r as Role | null) ?? null };
}

/** Save while holding the lock. False when the lock was lost (nothing was written). */
export async function saveCloudProject(cloudId: string, project: Project): Promise<boolean> {
  const sb = await supabase();
  const { data, error } = await sb.from('projects').update({ name: project.name.slice(0, 120), data: { ...project, schema: SCHEMA_VERSION }, schema: SCHEMA_VERSION })
    .eq('id', cloudId).select('id');
  if (error) return error.code === '42501' ? false : Promise.reject(new Error('Cloud save failed.'));
  return (data ?? []).length > 0;
}

export async function acquireLock(cloudId: string): Promise<LockStatus & { ok: boolean }> {
  const sb = await supabase();
  const { data, error } = await sb.rpc('acquire_project_lock', { p_project: cloudId });
  if (error) throw new Error('Could not open this project for editing.');
  const row = (Array.isArray(data) ? data[0] : data) as { ok: boolean; locked_by: string | null; locked_by_name: string | null; locked_at: string | null };
  return { ...row, free: row.ok };
}

export async function lockStatus(cloudId: string): Promise<LockStatus> {
  const sb = await supabase();
  const { data, error } = await sb.rpc('project_lock_status', { p_project: cloudId });
  if (error) throw new Error('Could not check who is editing.');
  return (Array.isArray(data) ? data[0] : data) as LockStatus;
}

export async function releaseLock(cloudId: string) {
  const sb = await supabase();
  await sb.rpc('release_project_lock', { p_project: cloudId });
}

/** Let go of the lock while the page closes (keepalive survives the unload). */
export function releaseLockOnExit(cloudId: string, accessToken: string) {
  try {
    void fetch(`${supabaseUrl}/rest/v1/rpc/release_project_lock`, {
      method: 'POST', keepalive: true,
      headers: { apikey: supabaseAnonKey, Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_project: cloudId }),
    });
  } catch { /* the lock runs out after 2 minutes anyway */ }
}

export interface Member { user_id: string; role: Role; name: string }
export async function listMembers(cloudId: string): Promise<{ members: Member[]; invites: { email: string; role: Role }[] }> {
  const sb = await supabase();
  const [m, i] = await Promise.all([
    sb.from('project_members').select('user_id, role, profiles(display_name)').eq('project_id', cloudId),
    sb.from('project_invites').select('email, role').eq('project_id', cloudId),
  ]);
  type MRow = { user_id: string; role: Role; profiles: { display_name: string } | null };
  return {
    members: ((m.data ?? []) as unknown as MRow[]).map((r) => ({ user_id: r.user_id, role: r.role, name: r.profiles?.display_name || 'Someone' })),
    invites: (i.data ?? []) as { email: string; role: Role }[],
  };
}

export async function inviteMember(cloudId: string, email: string, role: 'editor' | 'viewer') {
  const parsed = inviteInput.safeParse({ email, role });
  if (!parsed.success) throw new Error(firstIssue(parsed.error));
  const sb = await supabase();
  const { error } = await sb.rpc('invite_project_member', { p_project: cloudId, p_email: parsed.data.email, p_role: parsed.data.role });
  if (error) throw new Error(error.code === '54000' ? 'This project has too many open invites.' : 'Could not share. Try again.');
}

export async function removeMember(cloudId: string, userId: string) {
  const sb = await supabase();
  const { error } = await sb.from('project_members').delete().eq('project_id', cloudId).eq('user_id', userId);
  if (error) throw new Error('Could not remove this person.');
}
export async function removeInvite(cloudId: string, email: string) {
  const sb = await supabase();
  const { error } = await sb.from('project_invites').delete().eq('project_id', cloudId).eq('email', email);
  if (error) throw new Error('Could not cancel this invite.');
}
