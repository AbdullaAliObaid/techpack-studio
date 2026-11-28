import type { BodyPreset, Outfit, Project } from '../store';
import { useStore } from '../store';
import { droppedNotice } from '../components/notify';
import { upgradeProject, type Upgrade } from '../store';
import { addBackup, listBackups } from './backups';
import { SCHEMA_VERSION } from './upgrade';
import { FEMALE_BODY, MALE_BODY } from '../three/body';
import { uid } from './units';

// Local project storage (browser). Cloud sync with accounts comes in a later phase.

const KEY = 'techit.projects.v2';
const LAST = 'techit.last.v2';

// the parsed store is kept in memory, so an autosave serialises once instead of parsing every project first;
// another tab writing the same storage drops the copy. Entries stay exactly as stored (raw): they are upgraded on the way
// out (listProjects) and the raw copy is backed up before the first save over it.
let cache: Record<string, unknown> | null = null;
/** the stored text when the whole store could not be parsed; it is kept in the backups and never overwritten silently */
let unreadable: string | null = null;
if (typeof window !== 'undefined') window.addEventListener('storage', (e) => { if (e.key === KEY || e.key === null) cache = null; });

const WHOLE = '__all__';

function readAll(): Record<string, unknown> {
  if (cache) return cache;
  const text = localStorage.getItem(KEY);
  try {
    const v = JSON.parse(text || '{}');
    cache = v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    cache = {};
    if (text) { unreadable = text; addBackup(WHOLE, text); }
  }
  return cache;
}

function writeAll(all: Record<string, unknown>) {
  cache = all;
  try {
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch {
    /* storage full or blocked */
  }
}

// upgrade results are remembered per stored object, so Home does not repair every project on every visit
const upgraded = new WeakMap<object, Upgrade>();
function upgradeRaw(raw: unknown): Upgrade {
  if (typeof raw !== 'object' || raw === null) return upgradeProject(raw);
  let u = upgraded.get(raw);
  if (!u) { u = upgradeProject(raw); upgraded.set(raw, u); }
  return u;
}

export function listProjects(): Project[] {
  return Object.values(readAll()).flatMap((raw) => upgradeRaw(raw).project ?? []).sort((a, b) => b.updatedAt - a.updatedAt);
}

/** What the upgrade removed from a stored project, by id (empty when nothing). */
export function droppedOf(id: string): string[] {
  const raw = readAll()[id];
  return raw ? upgradeRaw(raw).dropped : [];
}

export interface BrokenProject { id: string; name: string; reason: string; json: string; hasBackup: boolean }

/** Stored designs this version could not open, kept as they are so they can be restored or downloaded. */
export function listBroken(): BrokenProject[] {
  const out: BrokenProject[] = [];
  readAll();
  for (const [id, raw] of Object.entries(cache ?? {})) {
    const u = upgradeRaw(raw);
    if (u.project) continue;
    const name = raw && typeof raw === 'object' && typeof (raw as { name?: unknown }).name === 'string' ? (raw as { name: string }).name : 'Untitled design';
    out.push({ id, name, reason: u.dropped[0] ?? 'Unknown problem.', json: JSON.stringify(raw), hasBackup: listBackups(id).length > 0 });
  }
  if (unreadable !== null) out.push({ id: WHOLE, name: 'Saved projects (unreadable)', reason: 'The saved list is damaged.', json: unreadable, hasBackup: false });
  return out;
}

/** Put the newest backup back as the stored copy, untouched. True when it opens now. */
export function restoreBackup(id: string): boolean {
  const b = listBackups(id)[0];
  if (!b) return false;
  let raw: unknown;
  try { raw = JSON.parse(b.json); } catch { return false; }
  writeAll({ ...readAll(), [id]: raw });
  return !!upgradeRaw(raw).project;
}

/** Every stored project exactly as stored (not upgraded), for "Back up all projects". */
export function rawProjects(): Project[] {
  return Object.values(readAll()).filter((r) => r && typeof r === 'object') as Project[];
}

export function saveProject(p: Project) {
  const all = readAll();
  const old = all[p.id];
  // first save over a copy written by an older shape (or one that lost parts in the upgrade): keep the untouched JSON
  if (old && typeof old === 'object') {
    const schema = (old as { schema?: unknown }).schema;
    if (typeof schema !== 'number' || schema < SCHEMA_VERSION || upgradeRaw(old).dropped.length) addBackup(p.id, JSON.stringify(old));
  }
  writeAll({ ...all, [p.id]: { ...p, schema: SCHEMA_VERSION } });
  try {
    localStorage.setItem(LAST, p.id);
  } catch {
    /* ignore */
  }
}

export function deleteProject(id: string) {
  const all = { ...readAll() };
  delete all[id];
  writeAll(all);
}

// ---- outfits: several saved garment projects worn together (src/sim/outfit.ts). Stored as a list; each item points
// at a saved project by id, so a garment edited on its own shows up changed in every outfit that wears it ----

const OUTFITS_KEY = 'techit.outfits.v1';

function readOutfits(): Outfit[] {
  try {
    const v = JSON.parse(localStorage.getItem(OUTFITS_KEY) || '[]');
    return Array.isArray(v) ? v.filter((o: Outfit) => o && typeof o.id === 'string' && Array.isArray(o.items)) : [];
  } catch {
    return [];
  }
}
function writeOutfits(list: Outfit[]) {
  try { localStorage.setItem(OUTFITS_KEY, JSON.stringify(list)); } catch { /* storage full or blocked */ }
}

/** Saved outfits, newest first. Items whose project is gone are left out. */
export function listOutfits(): Outfit[] {
  const have = new Set(Object.keys(readAll()));
  return readOutfits().map((o) => ({ ...o, items: o.items.filter((i) => have.has(i.projectId)) })).sort((a, b) => b.updatedAt - a.updatedAt);
}
export function saveOutfit(o: Outfit) {
  writeOutfits([...readOutfits().filter((q) => q.id !== o.id), o]);
}
export function deleteOutfit(id: string) {
  writeOutfits(readOutfits().filter((q) => q.id !== id));
}

/** Projects that came from someone else's shared file. */
export const listImported = () => listProjects().filter((p) => p.imported);

// ---- body presets: saved sets of measurements; Male and Female are built in and cannot be changed or deleted ----

const BODY_KEY = 'techit.bodies.v1';
export const BUILTIN_BODIES: BodyPreset[] = [
  { id: 'builtin-male', name: 'Male', body: MALE_BODY, updatedAt: 0 },
  { id: 'builtin-female', name: 'Female', body: FEMALE_BODY, updatedAt: 0 },
];
export const isBuiltinBody = (id: string) => BUILTIN_BODIES.some((b) => b.id === id);

function readBodies(): BodyPreset[] {
  try {
    const v = JSON.parse(localStorage.getItem(BODY_KEY) || '[]');
    return Array.isArray(v) ? v.filter((b: BodyPreset) => b && typeof b.id === 'string' && !isBuiltinBody(b.id)) : [];
  } catch {
    return [];
  }
}
function writeBodies(list: BodyPreset[]) {
  try { localStorage.setItem(BODY_KEY, JSON.stringify(list)); } catch { /* storage full or blocked */ }
}

/** Built-ins first (Male, Female), then the saved ones, newest first. */
export function listBodyPresets(): BodyPreset[] {
  return [...BUILTIN_BODIES, ...readBodies().sort((a, b) => b.updatedAt - a.updatedAt)];
}
/** Save measurements under a name; with an id of a saved preset it is updated, otherwise a new one is added. */
export function saveBodyPreset(name: string, body: BodyPreset['body'], id?: string): BodyPreset {
  const all = readBodies();
  const keep = id && !isBuiltinBody(id) ? id : uid() + uid();
  const preset: BodyPreset = { id: keep, name: name.trim().slice(0, 60) || 'Untitled body', body: { ...body }, updatedAt: Date.now() };
  writeBodies([...all.filter((b) => b.id !== keep), preset]);
  return preset;
}
/** Rename a saved preset; false for a built-in or an unknown id. */
export function renameBodyPreset(id: string, name: string): boolean {
  const all = readBodies();
  const b = all.find((q) => q.id === id);
  if (!b || !name.trim()) return false;
  writeBodies(all.map((q) => (q.id === id ? { ...q, name: name.trim().slice(0, 60), updatedAt: Date.now() } : q)));
  return true;
}
/** Delete a saved preset; false for a built-in or an unknown id. */
export function deleteBodyPreset(id: string): boolean {
  const all = readBodies();
  if (isBuiltinBody(id) || !all.some((q) => q.id === id)) return false;
  writeBodies(all.filter((q) => q.id !== id));
  return true;
}
/** Add presets from a shared file under fresh ids. */
export function saveImportedBodies(list: BodyPreset[]): BodyPreset[] {
  const now = Date.now();
  const added = list.filter((b) => !isBuiltinBody(b.id)).map((b) => ({ ...b, id: uid() + uid(), updatedAt: now }));
  if (added.length) writeBodies([...readBodies(), ...added]);
  return added;
}

export function lastProject(): Project | null {
  try {
    const id = localStorage.getItem(LAST);
    const raw = id ? readAll()[id] : undefined;
    return raw ? upgradeRaw(raw).project : null;
  } catch {
    return null;
  }
}

/** Restore the last project and autosave every change. */
export function initPersistence() {
  const last = lastProject();
  if (last) { useStore.getState().loadProject(last); droppedNotice(last.name, droppedOf(last.id)); }
  let timer: number | undefined;
  let idle: number | undefined;
  // the placeholder of a fresh install counts as already handled; it is only saved once it is edited
  let lastSaved = useStore.getState().project.updatedAt;
  const ric = (window as { requestIdleCallback?: (f: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
  const flush = () => {
    window.clearTimeout(timer);
    timer = undefined;
    const p = useStore.getState().project;
    if (p.updatedAt === lastSaved) return;
    lastSaved = p.updatedAt;
    saveProject(p);
    window.dispatchEvent(new Event('tps-saved'));
  };
  // save once edits pause, when the browser is idle (not in the middle of a drag frame)
  useStore.subscribe((s, prev) => {
    if (s.screen !== prev.screen) { flush(); return; } // Home lists saved projects: it must see the last edit
    if (s.project === prev.project || s.project.updatedAt === lastSaved) return;
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      if (ric) idle = ric(flush, { timeout: 1500 });
      else flush();
    }, 500);
  });
  // never lose the last edit when the tab is hidden or closed
  const now = () => { if (idle !== undefined) (window as { cancelIdleCallback?: (h: number) => void }).cancelIdleCallback?.(idle); flush(); };
  window.addEventListener('pagehide', now);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') now(); });
  // a brand new install keeps its placeholder project unsaved until it is edited, so Home starts empty
  if (last) saveProject(useStore.getState().project);
}
