// Untouched copies of saved designs. Before an upgraded project is saved over its stored copy, the stored JSON goes here
// (separate key, last 3 per project). When storage is full the oldest backups go first; live projects are never touched.

const KEY = 'techit.backups.v1';
const KEEP = 3;

export interface Backup { at: number; json: string }
type Store = Record<string, Backup[]>;

function read(): Store {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || '{}');
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Store) : {};
  } catch {
    return {};
  }
}

function write(s: Store): boolean {
  // quota: drop the oldest backup of any project until it fits
  for (;;) {
    try { localStorage.setItem(KEY, JSON.stringify(s)); return true; } catch { /* full or blocked */ }
    let oldest: { id: string; at: number } | null = null;
    for (const [id, list] of Object.entries(s)) if (list.length && (!oldest || list[0].at < oldest.at)) oldest = { id, at: list[0].at };
    if (!oldest) return false;
    s[oldest.id].shift();
    if (!s[oldest.id].length) delete s[oldest.id];
  }
}

/** Keep `json` as the newest backup of `id` (skipped when it equals the newest one). */
export function addBackup(id: string, json: string): boolean {
  const s = read();
  const list = s[id] ?? [];
  if (list.length && list[list.length - 1].json === json) return true;
  s[id] = [...list, { at: Date.now(), json }].slice(-KEEP);
  return write(s);
}

/** Backups of one project, newest first. */
export function listBackups(id: string): Backup[] {
  return [...(read()[id] ?? [])].reverse();
}

export function backupIds(): string[] {
  return Object.keys(read());
}
