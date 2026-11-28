// Run: npx tsx tests/compat.ts
// Old saved designs must keep opening. Fixtures (tests/fixtures/compat-*.json) are frozen shapes of older versions; the
// fuzz pass deletes every field of a fully featured project one at a time. For each: upgradeProject must not throw and
// must return a project, assemble must build a garment, and the specs, points of interest and tech pack data must not
// throw. A new required field without a default in src/lib/upgrade.ts fails here.
const mem = new Map<string, string>();
(globalThis as unknown as { localStorage: Storage }).localStorage = {
  getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k),
  clear: () => mem.clear(), key: () => null, get length() { return mem.size; },
} as Storage;

import { readdirSync, readFileSync } from 'node:fs';
import { upgradeProject, type Project } from '../src/store';
import { SCHEMA_VERSION } from '../src/lib/upgrade';
import { assemble } from '../src/sim/setup';
import { calibratedField } from '../src/three/bodyField';
import { meshField, GridCollider } from '../src/three/mesher';
import { fabricBom, fitTable, garmentSpecs, seamReport, trimsReport, constructionReport } from '../src/lib/specs';
import { pointsOfInterest, includedPois } from '../src/lib/poi';
import { buildTechPack } from '../src/lib/exportPdf';
import { richProject, plain } from './compatLib';
import { addBackup, listBackups } from '../src/lib/backups';
import { listBroken, listProjects, restoreBackup, saveProject } from '../src/lib/projects';
import { DEFAULT_BODY } from '../src/three/body';
import type { StyleId } from '../src/data/catalog';

let fails = 0;
const ok = (name: string, cond: boolean, extra = '') => { if (!cond) { fails++; console.log(`FAIL ${name}${extra ? '  ' + extra : ''}`); } };

const FF = calibratedField(DEFAULT_BODY);
const collider = new GridCollider(meshField(FF).grid, [FF.f.ankleH + 6, FF.f.crotchH + 1]);

const T: Record<string, number> = {};
const tm = async <R,>(n: string, f: () => R | Promise<R>) => { const t = performance.now(); const r = await f(); T[n] = (T[n] ?? 0) + Math.round(performance.now() - t); return r; };
// generated ids are renumbered in order of appearance, so a regenerated id does not make a project look new
const norm = (json: string) => { const ids = new Map<string, number>(); return json.replace(/"(?=[a-z]*\d)[a-z0-9]{6,9}"/g, (m) => `"#${ids.get(m) ?? ids.set(m, ids.size).get(m)}"`); };
const built = new Set<string>();
const done = new Set<string>();
// ONLY=pieces.*.specs npx tsx tests/compat.ts runs just the fuzz deletions whose path contains it
const ONLY = process.env.ONLY;
async function exercise(name: string, raw: unknown, build: boolean, spacing = 5, pack = true) {
  let p: Project | null = null;
  try {
    const u = upgradeProject(structuredClone(raw));
    p = u.project;
    ok(`${name}: upgrade returns a project`, !!p, u.dropped.join('; '));
    if (!p) return;
    ok(`${name}: schema stamped`, p.schema === SCHEMA_VERSION);
    const again = await tm('upgrade', () => upgradeProject(p));
    ok(`${name}: upgrading again changes nothing`, !!again.project && again.dropped.length === 0 && JSON.stringify(again.project) === JSON.stringify(p));
    await tm('specs', () => { fitTable(p!.garment, p!.pieces, p!.body);
    garmentSpecs(p.garment, p.pieces);
    seamReport(p.garment, p.pieces, p.edits);
    fabricBom(p.pieces, p.edits, p.garment);
    trimsReport(p.pieces, p.edits, p.garment);
    constructionReport(p!.garment, p!.pieces, p!.edits); });
    includedPois(p, pointsOfInterest(p));
    // many deletions repair to the same project: the slow steps run once per distinct result
    const key = norm(JSON.stringify({ ...p, id: 0, updatedAt: 0 }));
    if (pack && !done.has(key)) {
      done.add(key);
      await tm('techpack', () => buildTechPack(p!, 'cm', null));
    }
    if (build) {
      // only what the simulation reads decides whether it needs another build
      const bkey = norm(JSON.stringify({ g: p.garment, pieces: p.pieces.map(({ specs: _s, name: _n, ...q }) => q), body: p.body, edits: { ...p.edits, techpackSkip: 0 } }));
      if (!built.has(bkey)) {
        built.add(bkey);
        const G = await tm('assemble', () => assemble(p!.garment, p!.pieces, p!.body, spacing, collider, p!.edits));
        ok(`${name}: garment builds`, !!G && G.sim.n > 0);
      }
    }
  } catch (e) {
    ok(`${name}: no throw`, false, (e as Error).stack?.split('\n').slice(0, 3).join(' | ') ?? String(e));
  }
}

// ---- 1. frozen fixtures of older versions ----
const dir = new URL('./fixtures/', import.meta.url);
const files = readdirSync(dir).filter((f) => f.startsWith('compat-') && f.endsWith('.json'));
ok('fixtures exist', files.length >= 10, String(files.length));
for (const f of files) await exercise(f, JSON.parse(readFileSync(new URL(f, dir), 'utf8')), true);

// ---- 2. fuzz: delete each field of a fully featured project, one at a time ----
type J = Record<string, unknown>;
const pathsOf = (v: unknown, prefix: string[] = [], out = new Map<string, string[]>()) => {
  if (Array.isArray(v)) v.forEach((x) => pathsOf(x, [...prefix, '*'], out));
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { out.set([...prefix, k].join('.'), [...prefix, k]); pathsOf(x, [...prefix, k], out); }
  return out;
};
const del = (root: J, path: string[]) => {
  const walk = (node: unknown, i: number) => {
    if (node === null || typeof node !== 'object') return;
    const key = path[i];
    if (key === '*') { if (Array.isArray(node)) node.forEach((x) => walk(x, i + 1)); return; }
    if (i === path.length - 1) delete (node as J)[key]; else walk((node as J)[key], i + 1);
  };
  walk(root, 0);
};
const FUZZ: StyleId[] = ['basic-tee', 'jeans', 'jacket', 'button-up', 'cap'];
let cases = 0;
for (const style of FUZZ) {
  const base = plain(richProject(style));
  await exercise(`rich ${style}`, base, true);
  const paths = pathsOf(base);
  let n = 0; // the slow steps: a full build of every deletion on the tee and cap, every 6th on jeans; tech pack on tee and jeans
  for (const [key, path] of paths) {
    if (ONLY && !key.includes(ONLY)) continue;
    const copy = structuredClone(base);
    del(copy, path);
    // the full build is slow: every deletion is built for the jeans, the other styles run the specs only
    await exercise(`${style} without ${key}`, copy, style === 'basic-tee' || style === 'cap' || (style === 'jeans' && n++ % 6 === 0), 10, style === 'basic-tee' || style === 'jeans');
    cases++;
  }
}
console.log(`fuzz: ${cases} deletions, unique ${done.size}, built ${built.size}`, T);

// ---- 3. damaged values are repaired or dropped, never thrown on ----
{
  const base = plain(richProject('jacket'));
  const junk = [null, 0, 'x', [], {}, true, -1, NaN];
  for (const v of junk) {
    for (const key of ['pieces', 'body', 'edits', 'notes', 'garment', 'id', 'name', 'fit', 'updatedAt']) await exercise(`jacket ${key}=${JSON.stringify(v)}`, { ...structuredClone(base), [key]: v }, false);
  }
  const bad = structuredClone(base) as J;
  (bad.edits as J).attachments = [null, 5, { kind: 'nope' }, { kind: 'patch', pieceId: 'ghost' }, ...((bad.edits as J).attachments as unknown[])];
  (bad.edits as J).pleats = [{}, { pieceId: 'ghost' }];
  (bad.edits as J).bands = [{}, { stripes: [] }];
  const u = upgradeProject(bad);
  ok('junk entries are listed as dropped', !!u.project && u.dropped.length >= 5, String(u.dropped.length));
  ok('good entries survive the junk', !!u.project && u.project.edits!.attachments.some((a) => a.kind === 'hardware'));
  ok('not an object is refused, not thrown', upgradeProject('nope').project === null && upgradeProject(undefined).project === null);
  await exercise('junk entries', bad, true);
}

// ---- 4. backups: the untouched original is kept before the first save over it, and a broken design stays listed ----
{
  const old = plain(richProject('jeans')) as J;
  delete old.schema;
  delete (old.edits as J).pleats;
  mem.clear();
  mem.set('techit.projects.v2', JSON.stringify({ [old.id as string]: old, junk: 7, odd: 'not a design' }));
  const before = JSON.stringify(old);
  ok('old project is listed, broken ones are not', listProjects().length === 1 && listProjects()[0].id === old.id);
  ok('broken design stays visible with its raw json', listBroken().some((b) => b.id === 'junk' && b.json === '7') && listBroken().some((b) => b.id === 'odd'));
  saveProject(listProjects()[0]);
  const b = listBackups(old.id as string);
  ok('first save backs up the untouched original', b.length === 1 && b[0].json === before);
  saveProject(listProjects()[0]);
  ok('second save does not back up again', listBackups(old.id as string).length === 1);
  const stored = JSON.parse(mem.get('techit.projects.v2')!);
  ok('saved copy carries the schema', stored[old.id as string].schema === SCHEMA_VERSION);
  ok('broken design survives the save', stored.junk === 7 && stored.odd === 'not a design');
  for (let i = 0; i < 5; i++) addBackup('p', `{"v":${i}}`);
  ok('keeps the last 3 backups', listBackups('p').length === 3 && listBackups('p')[0].json === '{"v":4}');
  ok('restore puts the original back untouched', restoreBackup(old.id as string) && JSON.stringify(JSON.parse(mem.get('techit.projects.v2')!)[old.id as string]) === before);
  // storage full: the oldest backups go, live projects stay
  const real = (globalThis.localStorage as Storage).setItem.bind(globalThis.localStorage);
  let limit = true;
  (globalThis.localStorage as Storage).setItem = (k: string, v: string) => { if (limit && k === 'techit.backups.v1' && v.length > 2000) throw new Error('quota'); real(k, v); };
  for (let i = 0; i < 6; i++) addBackup(`q${i}`, 'x'.repeat(600));
  limit = false;
  ok('quota trims old backups, not projects', !!JSON.parse(mem.get('techit.projects.v2')!)[old.id as string] && listBackups('q5').length === 1);
}

console.log(fails ? `${fails} FAILED` : 'compat: all ok');
process.exit(fails ? 1 : 0);
