// Run: npx tsx tests/outfitBench.ts [filter]   (outfit simulation speed, src/sim/outfit.ts)
// Per case: build time, frames until the cloth sleeps (dressing and settling) and the time that took, ms per frame over
// the first 150 frames (dressing), ms per frame once settled but kept awake (standing), and walking; outfits next to
// their garments on their own.
// Times are CPU time (WALL=1: wall clock). PROF=1 also times the solver phases (ClothSim.phaseMs) and the contact binder.
import { makePreset } from '../src/data/presets';
import type { StyleId } from '../src/data/catalog';
import { DEFAULT_BODY, bodyFrame } from '../src/three/body';
import { calibratedField } from '../src/three/bodyField';
import { meshField, PosedCollider } from '../src/three/mesher';
import { assembleOutfit, type OutfitInput } from '../src/sim/outfit';
import { EMPTY_EDITS } from '../src/data/edits';
import { styleEdits } from '../src/data/construction';
import type { Project } from '../src/store';
import { assemble, type Garment3D } from '../src/sim/setup';
import { ClothSim } from '../src/sim/cloth';
import { boneMatrices, invert, poseAt } from '../src/sim/pose';

const body = DEFAULT_BODY;
const f = bodyFrame(body);
const mesh = meshField(calibratedField(body));
const SP = Number(process.env.SP ?? 1.8);
const AWAKE = 60;
/** ms per frame is also given over the same first FIXED frames for every case (dressing), so the numbers compare */
const FIXED = 150;
let ids = 0;
const project = (garment: StyleId): Project => {
  const pieces = makePreset(garment, body);
  const collared = pieces.some((p) => p.role === 'collar');
  return { id: `p${ids++}`, name: garment, garment, pieces, body, linkPattern: true, fit: 'regular', edits: styleEdits(garment, pieces, body, { ...EMPTY_EDITS, ...(collared ? { collar: 'down' as const } : {}) }), updatedAt: 0 };
};
const item = (garment: StyleId, layer: number, tuck?: 'in' | 'out'): OutfitInput => ({ project: project(garment), layer, ...(tuck ? { tuck } : {}) });

const prof = !!process.env.PROF;
/** times are CPU time of this process (other work on the machine does not count), WALL=1 for wall clock */
const performance = process.env.WALL ? globalThis.performance : { now: () => { const u = process.cpuUsage(); return (u.user + u.system) / 1000; } };
const phases: Record<string, number> = {};
if (prof) {
  // wrap the solver's private phases (runtime patch, bench only)
  const P = ClothSim.prototype as unknown as Record<string, (...a: unknown[]) => unknown>;
  for (const name of ['selfCollide', 'contacts', 'layers']) {
    const fn = P[name];
    P[name] = function (this: unknown, ...a: unknown[]) { const t = performance.now(); const r = fn.apply(this, a); phases[name] = (phases[name] ?? 0) + performance.now() - t; return r; };
  }
}

function run(label: string, make: (col: PosedCollider) => Garment3D | null) {
  for (const k of Object.keys(phases)) delete phases[k];
  const col = new PosedCollider(mesh.grid, [f.ankleH + 6, f.crotchH + 1], f);
  if (prof) {
    const p = col.project.bind(col);
    col.project = (P, i, out) => { const t = performance.now(); const r = p(P, i, out); phases.collider = (phases.collider ?? 0) + performance.now() - t; return r; };
  }
  const t0 = performance.now();
  const G = make(col)!;
  const t1 = performance.now();
  const sim = G.sim;
  if (prof && sim.frameHook) { const h = sim.frameHook; sim.frameHook = () => { const t = performance.now(); h(); phases.frameHook = (phases.frameHook ?? 0) + performance.now() - t; }; }
  let frames = 0, tFix = 0;
  while (!sim.sleeping && frames < 1200) { sim.step(); frames++; if (frames === FIXED) tFix = performance.now() - t1; }
  // slept before FIXED frames: the rest of the fixed window costs nothing (as in the app)
  if (!tFix) tFix = performance.now() - t1;
  const t2 = performance.now();
  const dressPh = { ...phases };
  for (const k of Object.keys(phases)) delete phases[k];
  const sb = (sim as unknown as { selfBuilds: number }).selfBuilds, sp = (sim as unknown as { selfPasses: number }).selfPasses;
  sim.sleeping = false; sim.awake = true;
  for (let i = 0; i < AWAKE; i++) sim.step();
  const t3 = performance.now();
  // walking (the body moves every substep)
  for (let i = 0; i < AWAKE; i++) {
    sim.substepHook = (k, n) => { const M = boneMatrices(f, poseAt('walk', (i + (k + 1) / n) / 60, f)); col.setPose(M, invert(M)); };
    sim.step();
  }
  sim.substepHook = null;
  const t4 = performance.now();
  sim.awake = false;
  if (process.env.SELF) console.log(`    self list: ${(sim as unknown as { selfBuilds: number }).selfBuilds} builds / ${(sim as unknown as { selfPasses: number }).selfPasses} passes, (after settling ${(sim as unknown as { selfBuilds: number }).selfBuilds - sb} / ${(sim as unknown as { selfPasses: number }).selfPasses - sp}), ${(sim as unknown as { pairN: number }).pairN} pairs, r ${sim.selfRadius.toFixed(2)}`);
  const awake = (t3 - t2) / AWAKE;
  console.log(`${label.padEnd(26)} n ${String(sim.n).padStart(5)}  build ${(t1 - t0).toFixed(0).padStart(5)}ms  settle ${String(frames).padStart(4)} frames ${((t2 - t1) / 1000).toFixed(2).padStart(6)}s  first ${FIXED} ${(tFix / FIXED).toFixed(1).padStart(6)}ms/f  awake ${awake.toFixed(1).padStart(6)}ms/f  walk ${((t4 - t3) / AWAKE).toFixed(1).padStart(6)}ms/f  contacts ${sim.contactCount}${sim.cull ? `  body queries skipped ${(100 * sim.cull.skipped / Math.max(1, sim.cull.skipped + sim.cull.made)).toFixed(0)}%` : ""}`);
  if (prof) {
    const fmt = (p: Record<string, number>, n: number) => Object.entries(p).map(([k, v]) => `${k} ${(v / n).toFixed(2)}`).join(', ');
    console.log(`    dress ms/f: ${fmt(dressPh, frames)}\n    awake ms/f: ${fmt(phases, AWAKE)}`);
  }
  return { frames, awake, build: t1 - t0, total: t2 - t1, fixed: tFix / FIXED };
}

const single = (g: StyleId) => (col: PosedCollider) => { const p = project(g); return assemble(p.garment, p.pieces, body, SP, col, p.edits); };
const cases: [string, (col: PosedCollider) => Garment3D | null][] = [
  ['basic-tee alone', single('basic-tee')],
  ['jeans alone', single('jeans')],
  ['polo alone', single('polo')],
  ['jacket alone', single('jacket')],
  ['tee tucked into jeans', (col) => assembleOutfit([item('jeans', 0), item('basic-tee', 1, 'in')], body, col, SP)],
  ['polo + jacket + jeans', (col) => assembleOutfit([item('jeans', 0), item('polo', 1, 'out'), item('jacket', 2)], body, col, SP)],
  ['tee + button-up + jacket', (col) => assembleOutfit([item('basic-tee', 0), item('button-up', 1), item('jacket', 2)], body, col, SP)],
];
const only = process.argv[2];
for (const [label, make] of cases) if (!only || label.includes(only)) run(label, make);
