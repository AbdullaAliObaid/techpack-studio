// Account, marketplace screens and shared project editing state. Nothing here runs unless Supabase is configured.
import { create } from 'zustand';
import { useStore, upgradeProject, type Project } from '../../store';
import { cloudConfigured, supabase } from '../supabase';
import { HEARTBEAT_MS } from './rules';
import {
  acquireLock, cloudIdOf, connectStatus, fetchCloudProject, linkCloud, lockStatus, releaseLock, releaseLockOnExit,
  saveCloudProject, type CloudProject, type Role,
} from './client';

export interface Profile { id: string; display_name: string; stripe_onboarded: boolean }
export interface Collab {
  cloudId: string;
  localId: string;
  role: Role | null;
  /** loading: checking; editing: this tab holds the lock; readonly: someone else edits, or you can only view */
  mode: 'loading' | 'editing' | 'readonly';
  holder: string | null;
  /** readonly and the lock is free: "Ask to edit" can be pressed */
  free: boolean;
  saving: boolean;
}

interface CloudState {
  ready: boolean;
  user: { id: string; email: string | null } | null;
  accessToken: string | null;
  profile: Profile | null;
  market: boolean;
  signIn: boolean;
  sell: boolean;
  share: boolean;
  toast: string | null;
  collab: Collab | null;
  set: (p: Partial<CloudState>) => void;
}

export const useCloud = create<CloudState>((set) => ({
  ready: false, user: null, accessToken: null, profile: null,
  market: false, signIn: false, sell: false, share: false, toast: null, collab: null,
  set: (p) => set(p),
}));

let toastTimer: ReturnType<typeof setTimeout> | undefined;
export function say(msg: string) {
  useCloud.getState().set({ toast: msg });
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { if (useCloud.getState().toast === msg) useCloud.getState().set({ toast: null }); }, 4200);
}

/** True while the open project is shared and this tab may not change it. */
export const useReadOnly = () => useCloud((s) => !!s.collab && s.collab.mode !== 'editing');
export const isReadOnly = () => { const c = useCloud.getState().collab; return !!c && c.mode !== 'editing'; };

// ---------------------------------------------------------------- auth

async function loadProfile(userId: string) {
  const sb = await supabase();
  const { data } = await sb.from('profiles').select('id, display_name, stripe_onboarded').eq('id', userId).maybeSingle();
  useCloud.getState().set({ profile: (data as Profile | null) ?? null });
}

export async function refreshProfile() {
  const u = useCloud.getState().user;
  if (u) await loadProfile(u.id);
}

let started = false;
export async function initCloud() {
  if (!cloudConfigured || started) return;
  started = true;
  const sb = await supabase();
  const apply = (session: { user: { id: string; email?: string | null }; access_token: string } | null) => {
    const prev = useCloud.getState().user?.id ?? null;
    useCloud.getState().set({ user: session ? { id: session.user.id, email: session.user.email ?? null } : null, accessToken: session?.access_token ?? null, ready: true });
    if (session && session.user.id !== prev) { void loadProfile(session.user.id); syncCollab(); }
    if (!session) { useCloud.getState().set({ profile: null }); void stopCollab(); }
  };
  const { data } = await sb.auth.getSession();
  apply(data.session);
  sb.auth.onAuthStateChange((_e, session) => apply(session));
  await handleReturn();
}

export async function signOut() {
  await stopCollab();
  const sb = await supabase();
  await sb.auth.signOut();
}

/** Coming back from Stripe Checkout or Connect onboarding. */
async function handleReturn() {
  const url = new URL(window.location.href);
  const purchase = url.searchParams.get('purchase');
  const connect = url.searchParams.get('connect');
  if (!purchase && !connect) return;
  for (const k of ['purchase', 'pattern', 'connect']) url.searchParams.delete(k);
  window.history.replaceState(null, '', url.pathname + url.search + url.hash);
  const st = useCloud.getState();
  if (purchase === 'success') { st.set({ market: true }); say('Payment received. Your pattern unlocks in a few seconds.'); }
  else if (purchase === 'cancelled') { st.set({ market: true }); say('Payment cancelled. You were not charged.'); }
  if (connect && st.user) {
    try {
      const s = await connectStatus();
      await refreshProfile();
      if (s.onboarded) { say('Payouts are set up. You can sell patterns now.'); useCloud.getState().set({ sell: true }); }
      else say('Payout setup is not finished yet.');
    } catch (e) { say((e as Error).message); }
  }
}

// ---------------------------------------------------------------- shared project editing

let heartbeat: ReturnType<typeof setInterval> | undefined;
let poll: ReturnType<typeof setInterval> | undefined;
let saveTimer: ReturnType<typeof setTimeout> | undefined;
let lastSynced = '';
let lastRemoteAt = '';
let generation = 0;

const projectJson = (p: Project) => JSON.stringify(p);
const patch = (p: Partial<Collab>) => { const c = useCloud.getState().collab; if (c) useCloud.getState().set({ collab: { ...c, ...p } }); };

function clearTimers() {
  clearInterval(heartbeat); clearInterval(poll); clearTimeout(saveTimer);
  heartbeat = poll = saveTimer = undefined;
}

/** Load the cloud copy into the editor when it differs from what is open. */
function applyRemote(data: unknown, localId: string) {
  const u = upgradeProject(data);
  if (!u.project || u.project.id !== localId) return;
  const st = useStore.getState();
  if (st.project.id !== localId) return;
  if (projectJson(st.project) !== projectJson(u.project)) st.loadProject(u.project);
  lastSynced = projectJson(useStore.getState().project);
}

async function startCollab(localId: string, cloudId: string) {
  await stopCollab();
  const gen = ++generation;
  useCloud.getState().set({ collab: { cloudId, localId, role: null, mode: 'loading', holder: null, free: false, saving: false } });
  try {
    const row = await fetchCloudProject(cloudId);
    if (gen !== generation) return;
    if (!row.role) { useCloud.getState().set({ collab: null }); return; }
    applyRemote(row.data, localId);
    lastRemoteAt = row.updated_at;
    patch({ role: row.role });
    if (row.role === 'viewer') { patch({ mode: 'readonly' }); watch(gen); return; }
    await tryEdit(gen);
  } catch (e) {
    if (gen === generation) { useCloud.getState().set({ collab: null }); say((e as Error).message); }
  }
}

/** Take the lock if it is free; otherwise watch until it is. */
export async function tryEdit(gen = generation) {
  const c = useCloud.getState().collab;
  if (!c || c.role === 'viewer') return;
  const r = await acquireLock(c.cloudId);
  if (gen !== generation) return;
  if (!r.ok) { patch({ mode: 'readonly', holder: r.locked_by_name || 'someone', free: false }); watch(gen); return; }
  clearInterval(poll); poll = undefined;
  // someone may have saved between opening and taking the lock: start from their latest copy
  const row = await fetchCloudProject(c.cloudId);
  if (gen !== generation) return;
  applyRemote(row.data, c.localId);
  lastRemoteAt = row.updated_at;
  patch({ mode: 'editing', holder: null, free: false });
  clearInterval(heartbeat);
  heartbeat = setInterval(async () => {
    const cur = useCloud.getState().collab;
    if (!cur || cur.mode !== 'editing' || gen !== generation) return;
    try {
      const b = await acquireLock(cur.cloudId);
      if (!b.ok && gen === generation) lostLock(b.locked_by_name, gen);
    } catch { /* offline for a moment: the next beat tries again; saves stop if the lock really is gone */ }
  }, HEARTBEAT_MS);
}

function lostLock(name: string | null, gen: number) {
  clearInterval(heartbeat); heartbeat = undefined;
  patch({ mode: 'readonly', holder: name || 'someone', free: false });
  say(`${name || 'Someone'} is editing this project now. Your copy on this device is kept.`);
  watch(gen);
}

/** While read only: check every 15 s who holds the lock and show their latest saves. */
function watch(gen: number) {
  clearInterval(poll);
  const tick = async () => {
    const c = useCloud.getState().collab;
    if (!c || c.mode !== 'readonly' || gen !== generation) return;
    try {
      const s = await lockStatus(c.cloudId);
      if (gen !== generation) return;
      patch({ free: c.role !== 'viewer' && s.free, holder: s.free ? null : s.locked_by_name || 'someone' });
      if (s.updated_at && s.updated_at !== lastRemoteAt) {
        const row = await fetchCloudProject(c.cloudId);
        if (gen !== generation) return;
        applyRemote(row.data, c.localId);
        lastRemoteAt = row.updated_at;
      }
    } catch { /* try again on the next tick */ }
  };
  void tick();
  poll = setInterval(tick, 15_000);
}

async function flushCloudSave() {
  clearTimeout(saveTimer); saveTimer = undefined;
  const c = useCloud.getState().collab;
  if (!c || c.mode !== 'editing') return;
  const p = useStore.getState().project;
  if (p.id !== c.localId) return;
  const json = projectJson(p);
  if (json === lastSynced) return;
  patch({ saving: true });
  try {
    const ok = await saveCloudProject(c.cloudId, p);
    if (ok) lastSynced = json;
    else lostLock(null, generation);
  } catch {
    say('Cloud save failed. Your work is still saved on this device.');
  } finally {
    patch({ saving: false });
  }
}

export async function stopCollab() {
  const c = useCloud.getState().collab;
  generation++;
  if (c?.mode === 'editing') {
    await flushCloudSave().catch(() => undefined);
    await releaseLock(c.cloudId).catch(() => undefined);
  }
  clearTimers();
  if (c) useCloud.getState().set({ collab: null });
}

/** Start or stop sharing mode for whatever project is open. */
function syncCollab() {
  const st = useCloud.getState();
  const p = useStore.getState().project;
  const cloudId = st.user ? cloudIdOf(p.id) : null;
  if (cloudId && (st.collab?.cloudId !== cloudId || st.collab.localId !== p.id)) void startCollab(p.id, cloudId);
  else if (!cloudId && st.collab) void stopCollab();
}

/** After sharing a project for the first time: begin editing it as the owner. */
export function beginShared(localId: string, cloudId: string) {
  linkCloud(localId, cloudId);
  syncCollab();
}

/** Open a project someone shared with you. */
export async function openShared(cp: CloudProject, open: (p: Project) => void) {
  const row = await fetchCloudProject(cp.id);
  const u = upgradeProject(row.data);
  if (!u.project) throw new Error('This shared project could not be opened.');
  linkCloud(u.project.id, cp.id);
  open(u.project);
  syncCollab();
}

let installed = false;
export function installCloudSync() {
  if (installed || !cloudConfigured) return;
  installed = true;
  let lastId = useStore.getState().project.id;
  let lastProject = useStore.getState().project;
  useStore.subscribe((s) => {
    if (s.project.id !== lastId) { lastId = s.project.id; lastProject = s.project; syncCollab(); return; }
    if (s.project === lastProject) return;
    lastProject = s.project;
    const c = useCloud.getState().collab;
    if (c?.mode === 'editing' && c.localId === s.project.id) { clearTimeout(saveTimer); saveTimer = setTimeout(() => void flushCloudSave(), 1500); }
  });
  window.addEventListener('pagehide', () => {
    const c = useCloud.getState().collab, t = useCloud.getState().accessToken;
    if (c?.mode === 'editing' && t) releaseLockOnExit(c.cloudId, t);
  });
}
