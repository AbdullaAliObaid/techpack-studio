// Collider culling for the solver: skips body collision queries that can not hit.
//
// A body query (PosedCollider / GridCollider .project, src/three/mesher.ts) checks the point against the standing
// body's distance grid in the frame of every bone: about a dozen transforms and lookups per particle per substep, the
// largest cost of a frame. Most cloth is not touching the skin (an outer layer of an outfit, a hem in the air). After
// a query that missed, the point's clearance is worked out once: a lower bound of how far it is from the nearest
// surface that could catch it (grid value over the grid's largest slope, and the joint caps). Until the point has
// moved that far, plus how far any bone has carried its skin since, a query can not hit and is skipped. Exact: the
// cloth moves as it did, only the queries that would have answered "no" are left out.

import type { SDFGrid } from '../three/mesher';
import { gridGrad, sampleGrid } from '../three/mesher';

/** the body collider as the cull sees it (PosedCollider or GridCollider) */
interface GridBody {
  grid: SDFGrid;
  thickness: number;
  /** posed: bone matrices (3x4 rows), their inverses; skinned queries and soft skin */
  M?: Float64Array;
  Minv?: Float64Array;
  skinning?: boolean;
  useCaps?: boolean;
  soft?: { dent: Float32Array } | null;
}
type Cap = { bone: number; r: number; pos: number[]; prev: number[]; rest: number[] };

/** the grid value is clamped at this (cm): a point further off is "far", the clearance never exceeds it */
const FAR = 4;
const clampFar = (v: number) => (v < FAR ? v : FAR);
/** slope blocks: this many grid cells a side, the slope map is grown by REACHB blocks (so reach = REACHB * B * res) */
const B = 4, REACHB = 2;

/**
 * Local slope of the grid's trilinear interpolant (values clamped at FAR): per block of B^3 cells the largest gradient
 * any point of it can have (per cell, the largest edge difference on each axis), then grown by REACHB blocks, so the
 * value at a point bounds the slope everywhere within reach of it. The grid is not a true distance (its slope reaches
 * 4 to 7 in places), so a single global bound would be useless.
 */
interface SlopeMap {
  L: Float32Array; bx: number; by: number; bz: number; reach: number;
  /** per block: bit b set when a voxel labelled with bone b lies within reach (grown one block more for the half voxel
   *  a query rounds by); a bone not in it has no skin within reach of the block */
  bones: Uint16Array;
}
const slopeMaps = new WeakMap<SDFGrid, SlopeMap>();
function slopeMap(g: SDFGrid): SlopeMap {
  let m = slopeMaps.get(g);
  if (m) return m;
  const { nx, ny, nz, data: d, res } = g, sy = nx, sz = nx * ny;
  const bx = Math.ceil((nx - 1) / B), by = Math.ceil((ny - 1) / B), bz = Math.ceil((nz - 1) / B);
  let L = new Float32Array(bx * by * bz);
  const c = clampFar;
  for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) {
    const row = j * sy + k * sz, brow = Math.floor(j / B) * bx + Math.floor(k / B) * bx * by;
    for (let i = 0; i < nx - 1; i++) {
      const b0 = i + row;
      const v000 = d[b0], v100 = d[b0 + 1], v010 = d[b0 + sy], v110 = d[b0 + sy + 1];
      const v001 = d[b0 + sz], v101 = d[b0 + sz + 1], v011 = d[b0 + sz + sy], v111 = d[b0 + sz + sy + 1];
      if (v000 >= FAR && v100 >= FAR && v010 >= FAR && v110 >= FAR && v001 >= FAR && v101 >= FAR && v011 >= FAR && v111 >= FAR) continue;
      const a000 = c(v000), a100 = c(v100), a010 = c(v010), a110 = c(v110), a001 = c(v001), a101 = c(v101), a011 = c(v011), a111 = c(v111);
      const gx = Math.max(Math.abs(a100 - a000), Math.abs(a110 - a010), Math.abs(a101 - a001), Math.abs(a111 - a011));
      const gy = Math.max(Math.abs(a010 - a000), Math.abs(a110 - a100), Math.abs(a011 - a001), Math.abs(a111 - a101));
      const gz = Math.max(Math.abs(a001 - a000), Math.abs(a101 - a100), Math.abs(a011 - a010), Math.abs(a111 - a110));
      const s = Math.sqrt(gx * gx + gy * gy + gz * gz) / res;
      const bi = Math.floor(i / B) + brow;
      if (s > L[bi]) L[bi] = s;
    }
  }
  // grow by REACHB blocks on each axis (separable max filter)
  const strides = [1, bx, bx * by], dims = [bx, by, bz];
  for (let a = 0; a < 3; a++) {
    const out = new Float32Array(L.length), st = strides[a], n = dims[a];
    for (let id = 0; id < L.length; id++) {
      const p = Math.floor(id / st) % n;
      let v = 0;
      for (let o = -REACHB; o <= REACHB; o++) { const q = p + o; if (q >= 0 && q < n) { const w = L[id + o * st]; if (w > v) v = w; } }
      out[id] = v;
    }
    L = out;
  }
  // which bones label voxels near each block
  let bones = new Uint16Array(bx * by * bz);
  const lab = g.labels;
  if (!lab) bones.fill(1);
  else for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) {
    const brow = Math.min(by - 1, Math.floor(j / B)) * bx + Math.min(bz - 1, Math.floor(k / B)) * bx * by;
    for (let i = 0; i < nx; i++) {
      const l = lab[i + j * sy + k * sz];
      if (l !== 255 && l < 16) bones[Math.min(bx - 1, Math.floor(i / B)) + brow] |= 1 << l;
    }
  }
  for (let a = 0; a < 3; a++) {
    const out = new Uint16Array(bones.length), st = strides[a], n = dims[a];
    for (let id = 0; id < bones.length; id++) {
      const p = Math.floor(id / st) % n;
      let v = 0;
      for (let o = -REACHB - 1; o <= REACHB + 1; o++) { const q = p + o; if (q >= 0 && q < n) v |= bones[id + o * st]; }
      out[id] = v;
    }
    bones = out;
  }
  m = { L, bx, by, bz, reach: REACHB * B * res, bones };
  slopeMaps.set(g, m);
  return m;
}

/**
 * Lower bound of how far standing point q is from where the grid's value drops below t (the body surface grown by
 * the thickness): clamped value over the local slope, at most the slope map's reach. 0 outside the grid.
 */
function clearance(g: SDFGrid, S: SlopeMap, x: number, y: number, z: number, t: number, bone = -1): number {
  const fx = (x - g.ox) / g.res, fy = (y - g.oy) / g.res, fz = (z - g.oz) / g.res;
  if (fx < 0 || fy < 0 || fz < 0 || fx >= g.nx - 1 || fy >= g.ny - 1 || fz >= g.nz - 1) return 0;
  const i = Math.floor(fx), j = Math.floor(fy), k = Math.floor(fz);
  // only this bone's skin can be found from its frame: none within reach, a full reach clear
  if (bone >= 0 && !(S.bones[Math.min(S.bx - 1, Math.floor(i / B)) + Math.min(S.by - 1, Math.floor(j / B)) * S.bx + Math.min(S.bz - 1, Math.floor(k / B)) * S.bx * S.by] & (1 << bone))) return S.reach;
  const u = fx - i, v = fy - j, w = fz - k;
  const sy = g.nx, sz = g.nx * g.ny, b = i + j * sy + k * sz, d = g.data;
  const c = clampFar;
  const c00 = c(d[b]) * (1 - u) + c(d[b + 1]) * u, c10 = c(d[b + sy]) * (1 - u) + c(d[b + sy + 1]) * u;
  const c01 = c(d[b + sz]) * (1 - u) + c(d[b + sz + 1]) * u, c11 = c(d[b + sz + sy]) * (1 - u) + c(d[b + sz + sy + 1]) * u;
  const val = (c00 * (1 - v) + c10 * v) * (1 - w) + (c01 * (1 - v) + c11 * v) * w;
  if (val <= t) return 0;
  const L = S.L[Math.min(S.bx - 1, Math.floor(i / B)) + Math.min(S.by - 1, Math.floor(j / B)) * S.bx + Math.min(S.bz - 1, Math.floor(k / B)) * S.bx * S.by];
  return L > 0 ? Math.min(S.reach, (val - t) / L) : S.reach;
}

/** a clearance under this (cm) counts as touching: that bone is always queried and its clearance never goes stale */
const TOUCH = 0.05;
/** substeps between two clearance checks of one particle, and between two full ones (touching bones too) */
const RECHECK = 3, FULL = 12;

/** what PosedCollider's rigid query reads (src/three/mesher.ts): see RigidQuery */
interface Posed extends GridBody {
  M: Float64Array; Minv: Float64Array; Mprev: Float64Array; flat: [number, number]; particle: number; f: unknown;
  project(p: Float32Array, i: number, out: Hit): boolean;
}
type Hit = { nx: number; ny: number; nz: number; depth: number; vx?: number; vy?: number; vz?: number };

export class ColliderCull {
  /** bones (grid frames) and joint caps the clearances are kept for */
  private nb: number;
  private nc: number;
  /**
   * Per particle and bone (then cap): how far the particle could move from chk before it might touch that bone's skin
   * (or that cap), and the bone's travel at the time. valid[i] 0: no clearances (query everything).
   */
  private cl: Float32Array;
  private at: Float32Array;
  private valid: Uint8Array;
  /** a bone or cap that was clear has run out of clearance since: work them out again (at most every RECHECK substeps) */
  private stale: Uint8Array;
  private chk: Float32Array;
  private retry: Uint32Array;
  private full: Uint32Array;
  /** per particle, for the quick test: the smallest clearance of the bones and caps not touching, which of them touch
   *  (bit per bone then cap), and the summed largest travel at the check */
  private cmin: Float32Array;
  private touch: Uint32Array;
  private tmAt: Float64Array;
  private travelMax = 0;
  /** per bone: how far its skin has moved, summed over pose changes */
  private travel: Float64Array;
  private sub = 0;
  private Mlast: Float64Array | null = null;
  /** per bone: the corners of the standing box its skin can be in (for how far a pose change moves it) */
  private corners: Float64Array | null = null;
  private S: SlopeMap;
  private t0: number;
  private caps: Cap[];
  private capBone: Int32Array;
  /** the bone masked query (PosedCollider only): margins per bone / cap for the particle being queried */
  private rigid: RigidQuery | null = null;
  /** queries skipped and made (for the benchmark and tests) */
  skipped = 0;
  made = 0;

  /** extra: per particle thickness added to the body's (a lined piece; contactCollider), or null */
  constructor(private body: GridBody, n: number, private extra: Float32Array | null = null, private none: Uint8Array | null = null) {
    const posed = !!(body.M && body.Minv);
    this.nb = posed ? body.M!.length / 12 : 1;
    this.caps = posed ? ((body as unknown as { caps?: Cap[] }).caps ?? []) : [];
    this.nc = this.caps.length;
    this.capBone = Int32Array.from(this.caps, (c) => (c.bone < this.nb ? c.bone : 0));
    const k = this.nb + this.nc;
    this.cl = new Float32Array(n * k);
    this.at = new Float32Array(n * k);
    this.valid = new Uint8Array(n);
    this.stale = new Uint8Array(n);
    this.chk = new Float32Array(n * 3);
    this.retry = new Uint32Array(n);
    this.full = new Uint32Array(n);
    this.cmin = new Float32Array(n);
    this.touch = new Uint32Array(n);
    this.tmAt = new Float64Array(n);
    this.travel = new Float64Array(this.nb);
    this.S = slopeMap(body.grid);
    this.t0 = body.thickness;
    if (posed) {
      this.Mlast = body.M!.slice();
      this.corners = boneBoxes(body.grid, this.nb, this.caps);
      if (RigidQuery.usable(body)) this.rigid = RigidQuery.for(body, k);
    }
  }

  /** a collider the cull can work with: a distance grid, rigid pieces (not the skinned display query) */
  static usable(b: unknown): b is GridBody {
    const g = b as GridBody;
    return !!g && typeof g === 'object' && !!g.grid && g.grid.data instanceof Float32Array && typeof g.thickness === 'number';
  }

  /** start of a substep: how far each bone carried its skin since the last one */
  begin() {
    this.sub++;
    if (this.body.thickness !== this.t0) { this.t0 = this.body.thickness; this.reset(); }
    const M = this.body.M, Ml = this.Mlast, C = this.corners;
    if (!M || !Ml || !C) return;
    let changed = false;
    for (let e = 0; e < M.length; e++) if (M[e] !== Ml[e]) { changed = true; break; }
    if (!changed) return;
    let maxD = 0;
    for (let b = 0; b < this.nb; b++) {
      const o = b * 12;
      let bd = 0;
      for (let c = 0; c < 8; c++) {
        const x = C[b * 24 + c * 3], y = C[b * 24 + c * 3 + 1], z = C[b * 24 + c * 3 + 2];
        const dx = (M[o] - Ml[o]) * x + (M[o + 1] - Ml[o + 1]) * y + (M[o + 2] - Ml[o + 2]) * z + (M[o + 3] - Ml[o + 3]);
        const dy = (M[o + 4] - Ml[o + 4]) * x + (M[o + 5] - Ml[o + 5]) * y + (M[o + 6] - Ml[o + 6]) * z + (M[o + 7] - Ml[o + 7]);
        const dz = (M[o + 8] - Ml[o + 8]) * x + (M[o + 9] - Ml[o + 9]) * y + (M[o + 10] - Ml[o + 10]) * z + (M[o + 11] - Ml[o + 11]);
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (d > bd) bd = d;
      }
      // a little over, for rounding
      bd = bd * 1.01 + 1e-4;
      this.travel[b] += bd;
      if (bd > maxD) maxD = bd;
    }
    this.travelMax += maxD;
    Ml.set(M);
  }

  private thick(i: number) {
    const b = this.body;
    let t = b.thickness + (this.extra ? Math.max(0, this.extra[i]) : 0);
    const S = b.soft;
    if (S && S.dent.length > i) t -= Math.min(0, S.dent[i]);
    return t;
  }

  /**
   * true: particle i (pos at j = 3i) can not touch the body this substep, its query is not needed. Otherwise, on a
   * posed body, the query that follows only looks at the bones and caps it could touch.
   */
  skip(p: Float32Array, i: number): boolean {
    if (!this.valid[i] || this.body.skinning) return false;
    const j = i * 3, C = this.chk;
    const dx = p[j] - C[j], dy = p[j + 1] - C[j + 1], dz = p[j + 2] - C[j + 2];
    const moved = Math.sqrt(dx * dx + dy * dy + dz * dz);
    const R = this.rigid;
    // quick: no bone moved its skin further than the one that moved most
    const quick = this.cmin[i] - (moved + this.travelMax - this.tmAt[i]);
    if (quick > 0) {
      const touch = this.touch[i];
      if (!touch) { this.skipped++; return true; }
      if (R) R.arm(this.body as Posed, j, touch, quick, false);
      return false;
    }
    const nb = this.nb, k = nb + this.nc, o = i * k, cl = this.cl, at = this.at, tr = this.travel, cb = this.capBone;
    const mg = R ? R.margin : null;
    let all = true;
    for (let b = 0; b < k; b++) {
      const c = cl[o + b];
      const m = c - (moved + tr[b < nb ? b : cb[b - nb]] - at[o + b]);
      if (mg) mg[b] = m;
      if (m <= 0) { all = false; if (c >= TOUCH) this.stale[i] = 1; if (!mg) break; }
    }
    if (all) { this.skipped++; return true; }
    if (R) R.arm(this.body as Posed, j, 0, 0, true);
    return false;
  }

  /**
   * after a query of particle i: works out its clearances when it has none, or (at most every RECHECK substeps) those
   * that ran out. The others carry over to where the point is now, less how far it and their bone moved since; the
   * touching ones are looked at again every FULL substeps.
   */
  after(p: Float32Array, i: number, _hit: boolean) {
    this.made++;
    if (this.rigid) this.rigid.disarm();
    if ((this.valid[i] && !this.stale[i] && this.sub < this.full[i]) || this.body.skinning || this.sub < this.retry[i] || (this.none && this.none[i])) return;
    this.retry[i] = this.sub + RECHECK;
    this.stale[i] = 0;
    const j = i * 3, x = p[j], y = p[j + 1], z = p[j + 2], g = this.body.grid, Mi = this.body.Minv;
    const t = this.thick(i), nb = this.nb, k = nb + this.nc, o = i * k, cl = this.cl, at = this.at, tr = this.travel;
    let all = !this.valid[i] || this.sub >= this.full[i];
    if (all) this.full[i] = this.sub + FULL;
    let moved = 0;
    if (!all) { const C = this.chk, dx = x - C[j], dy = y - C[j + 1], dz = z - C[j + 2]; moved = Math.sqrt(dx * dx + dy * dy + dz * dz); }
    const labelled = !!g.labels && nb > 1;
    for (let b = 0; b < nb; b++) {
      if (!all) {
        const c = cl[o + b];
        if (c < 0) continue; // touching: stays so until the next full look
        const m = c - (moved + tr[b] - at[o + b]);
        if (m >= TOUCH) { cl[o + b] = m; at[o + b] = tr[b]; continue; }
      }
      let qx = x, qy = y, qz = z;
      if (Mi && nb > 1) {
        const m = b * 12;
        qx = Mi[m] * x + Mi[m + 1] * y + Mi[m + 2] * z + Mi[m + 3];
        qy = Mi[m + 4] * x + Mi[m + 5] * y + Mi[m + 6] * z + Mi[m + 7];
        qz = Mi[m + 8] * x + Mi[m + 9] * y + Mi[m + 10] * z + Mi[m + 11];
      }
      // touching (or nearly): always queried, never stale
      const c = clearance(g, this.S, qx, qy, qz, t, labelled ? b : -1);
      cl[o + b] = c < TOUCH ? -1 : c;
      at[o + b] = tr[b];
    }
    // joint caps ride on their bone
    for (let q = 0; q < this.nc; q++) {
      const c = this.caps[q], cb = this.capBone[q];
      if (!all) {
        const cc = cl[o + nb + q];
        if (cc < 0) continue;
        const m = cc - (moved + tr[cb] - at[o + nb + q]);
        if (m >= TOUCH) { cl[o + nb + q] = m; at[o + nb + q] = tr[cb]; continue; }
      }
      const d = Math.hypot(x - c.pos[0], y - c.pos[1], z - c.pos[2]) - c.r - t;
      cl[o + nb + q] = this.body.useCaps === false ? 1e9 : d < TOUCH ? -1 : d;
      at[o + nb + q] = tr[cb];
    }
    let cmin = Infinity, touch = 0;
    for (let b = 0; b < k; b++) { const c = cl[o + b]; if (c < 0) touch |= 1 << b; else if (c < cmin) cmin = c; }
    // (more than 31 bones and caps do not fit the bits: no quick test then)
    this.cmin[i] = k > 31 ? -1 : cmin === Infinity ? 1e9 : cmin; this.touch[i] = touch; this.tmAt[i] = this.travelMax;
    this.valid[i] = 1;
    this.chk[j] = x; this.chk[j + 1] = y; this.chk[j + 2] = z;
  }

  /** forget every clearance (the body or the collider changed) */
  reset() { this.valid.fill(0); }
}

/**
 * The solver's rigid body query of PosedCollider (src/three/mesher.ts, project / project0 with skinning off), looking
 * only at the bones and joint caps the cull says the particle could touch. Installed over the collider's project:
 * armed by ColliderCull.skip for the one particle about to be queried, every other call (the display lift, start
 * shapes, a skinned query) goes to the collider's own project. Same arithmetic in the same order as project0, and a
 * bone left out is one whose query would have found nothing (its margin, less how far earlier bones pushed the point,
 * is still positive), so the result is the same to the bit (tests/outfit.ts checks it, standing and walking).
 * Keep it in step with project0 if that changes.
 */
class RigidQuery {
  /** margin per bone then cap for the armed particle (cm; <= 0: query it) */
  margin: Float64Array;
  private armedJ = -1;
  private armedBody: Posed | null = null;
  private g = new Float64Array(3);
  private static made = new WeakMap<object, RigidQuery>();

  static usable(b: GridBody): b is Posed {
    const c = b as Partial<Posed> & { caps?: Cap[]; q?: Float64Array };
    return !!(c.M && c.Minv && c.Mprev && c.flat && c.grid?.labels && typeof c.project === 'function' && c.q instanceof Float64Array && Array.isArray(c.caps) && 'particle' in c);
  }
  /** one per collider (the worker keeps its collider across builds) */
  static for(body: Posed, k: number): RigidQuery {
    let R = RigidQuery.made.get(body);
    if (!R) {
      R = new RigidQuery(k);
      RigidQuery.made.set(body, R);
      const own = body.project.bind(body), Rq = R;
      body.project = (p, i, out) => (Rq.armedBody === body && Rq.armedJ === i ? Rq.project(body, p, i, out) : own(p, i, out));
    } else if (R.margin.length < k) R.margin = new Float64Array(k);
    return R;
  }
  private constructor(k: number) { this.margin = new Float64Array(k); }
  /** per bone: perBone, the margins; else touch bits are queried and every other bone or cap has margin `rest` */
  private perBone = true;
  private touchBits = 0;
  private rest = 0;
  arm(body: Posed, j: number, touch: number, rest: number, perBone: boolean) {
    this.armedBody = body; this.armedJ = j; this.touchBits = touch; this.rest = rest; this.perBone = perBone;
  }
  private marginOf(b: number) { return this.perBone ? this.margin[b] : this.touchBits & (1 << b) ? -1 : this.rest; }
  disarm() { this.armedBody = null; this.armedJ = -1; }

  /** PosedCollider.project: soft skin round the rigid query */
  private project(c: Posed, p: Float32Array, i: number, out: Hit): boolean {
    this.disarm();
    const S = c.soft as { dent: Float32Array; press: Float32Array; q: Float32Array } | null;
    if (!S) return this.project0(c, p, i, out).hit;
    const k = c.particle >= 0 ? c.particle : i / 3, t = c.thickness, dent = S.dent[k] || 0;
    c.thickness = t - dent;
    const r = this.project0(c, p, i, out);
    c.thickness = t;
    if (r.hit && c.particle < 0 && r.lastHit) {
      const q = (c as unknown as { q: Float64Array }).q;
      S.press[k] += out.depth;
      S.q[k * 3] = q[0]; S.q[k * 3 + 1] = q[1]; S.q[k * 3 + 2] = q[2];
    }
    return r.hit;
  }

  private res = { hit: false, lastHit: false };
  /** PosedCollider.project0, rigid pieces, bones and caps with a positive margin left out */
  private project0(c: Posed, p: Float32Array, i: number, out: Hit) {
    out.depth = 0;
    out.vx = 0; out.vy = 0; out.vz = 0;
    const cc = c as unknown as { q: Float64Array; lastHit: boolean; caps: Cap[]; useCaps: boolean };
    cc.lastHit = false;
    const G = c.grid, L = G.labels!, gr = this.g;
    let hit = false, lastHit = false;
    const r = cc.q;
    const nb = c.M.length / 12;
    // how far the point has been pushed by this query so far (a bone left out must still be out of reach after it)
    let pushed = 0;
    for (let b = 0; b < nb; b++) {
      if (this.marginOf(b) > pushed) continue;
      const o = b * 12, Mi = c.Minv;
      const x = p[i], y = p[i + 1], z = p[i + 2];
      const qx = Mi[o] * x + Mi[o + 1] * y + Mi[o + 2] * z + Mi[o + 3];
      const qy = Mi[o + 4] * x + Mi[o + 5] * y + Mi[o + 6] * z + Mi[o + 7];
      const qz = Mi[o + 8] * x + Mi[o + 9] * y + Mi[o + 10] * z + Mi[o + 11];
      // label (PosedCollider.label)
      const gi = Math.round((qx - G.ox) / G.res), gj = Math.round((qy - G.oy) / G.res), gk = Math.round((qz - G.oz) / G.res);
      if (gi < 0 || gj < 0 || gk < 0 || gi >= G.nx || gj >= G.ny || gk >= G.nz) continue;
      const lab = L[gi + gj * G.nx + gk * G.nx * G.ny];
      if (lab === 255) continue;
      if (lab !== b) continue;
      const d = sampleGrid(G, qx, qy, qz);
      if (d >= c.thickness) continue;
      gridGrad(G, qx, qy, qz, gr);
      const l = Math.hypot(gr[0], gr[1], gr[2]);
      if (l < 1e-6) continue;
      let nx = gr[0] / l, ny = gr[1] / l, nz = gr[2] / l;
      if ((b >= 5) && qy > c.flat[0] && qy < c.flat[1]) {
        const hl = Math.hypot(nx, nz);
        if (hl > 0.3) { nx /= hl; nz /= hl; ny = 0; }
      }
      const depth = (c.thickness - d) / l;
      r[0] = qx + nx * depth; r[1] = qy + ny * depth; r[2] = qz + nz * depth;
      const M = c.M;
      p[i] = M[o] * r[0] + M[o + 1] * r[1] + M[o + 2] * r[2] + M[o + 3];
      p[i + 1] = M[o + 4] * r[0] + M[o + 5] * r[1] + M[o + 6] * r[2] + M[o + 7];
      p[i + 2] = M[o + 8] * r[0] + M[o + 9] * r[1] + M[o + 10] * r[2] + M[o + 11];
      out.nx = M[o] * nx + M[o + 1] * ny + M[o + 2] * nz;
      out.ny = M[o + 4] * nx + M[o + 5] * ny + M[o + 6] * nz;
      out.nz = M[o + 8] * nx + M[o + 9] * ny + M[o + 10] * nz;
      out.depth += depth;
      cc.lastHit = true; lastHit = true;
      const Pp = c.Mprev, q0 = r[0], q1 = r[1], q2 = r[2];
      out.vx = p[i] - (Pp[o] * q0 + Pp[o + 1] * q1 + Pp[o + 2] * q2 + Pp[o + 3]);
      out.vy = p[i + 1] - (Pp[o + 4] * q0 + Pp[o + 5] * q1 + Pp[o + 6] * q2 + Pp[o + 7]);
      out.vz = p[i + 2] - (Pp[o + 8] * q0 + Pp[o + 9] * q1 + Pp[o + 10] * q2 + Pp[o + 11]);
      hit = true;
      pushed += Math.hypot(x - p[i], y - p[i + 1], z - p[i + 2]) * 1.01 + 1e-6;
    }
    if (cc.useCaps) for (let k = 0; k < cc.caps.length; k++) {
      const cp = cc.caps[k];
      if (this.marginOf(nb + k) > pushed) continue;
      const dx = p[i] - cp.pos[0], dy = p[i + 1] - cp.pos[1], dz = p[i + 2] - cp.pos[2];
      const d = Math.hypot(dx, dy, dz), R = cp.r + c.thickness;
      if (d >= R || d < 1e-6) continue;
      const kk = R / d;
      const x = p[i], y = p[i + 1], z = p[i + 2];
      p[i] = cp.pos[0] + dx * kk; p[i + 1] = cp.pos[1] + dy * kk; p[i + 2] = cp.pos[2] + dz * kk;
      out.nx = dx / d; out.ny = dy / d; out.nz = dz / d;
      out.depth += R - d;
      out.vx = cp.pos[0] - cp.prev[0]; out.vy = cp.pos[1] - cp.prev[1]; out.vz = cp.pos[2] - cp.prev[2];
      hit = true;
      pushed += Math.hypot(x - p[i], y - p[i + 1], z - p[i + 2]) * 1.01 + 1e-6;
    }
    this.res.hit = hit; this.res.lastHit = lastHit;
    return this.res;
  }
}

/** per bone, the corners of the box of standing grid points labelled with it (and its joint caps), grown by 1 cm: a
 *  query only finds a bone's skin within half a voxel of a voxel labelled with it */
function boneBoxes(g: SDFGrid, nb: number, caps: Cap[] = []): Float64Array {
  const lo = new Float64Array(nb * 3).fill(Infinity), hi = new Float64Array(nb * 3).fill(-Infinity);
  const L = g.labels;
  const all = !L;
  for (let k = 0; k < g.nz; k++) for (let j = 0; j < g.ny; j++) for (let i = 0; i < g.nx; i++) {
    const l = all ? 0 : L![i + j * g.nx + k * g.nx * g.ny];
    if (l === 255 || l >= nb) continue;
    const p = [g.ox + i * g.res, g.oy + j * g.res, g.oz + k * g.res];
    for (let a = 0; a < 3; a++) { lo[l * 3 + a] = Math.min(lo[l * 3 + a], p[a]); hi[l * 3 + a] = Math.max(hi[l * 3 + a], p[a]); }
  }
  // a joint cap rides on its bone: its sphere is part of that bone's box
  for (const c of caps) {
    if (c.bone >= nb) continue;
    for (let a = 0; a < 3; a++) { lo[c.bone * 3 + a] = Math.min(lo[c.bone * 3 + a], c.rest[a] - c.r); hi[c.bone * 3 + a] = Math.max(hi[c.bone * 3 + a], c.rest[a] + c.r); }
  }
  const out = new Float64Array(nb * 24);
  for (let b = 0; b < nb; b++) {
    // a bone with no labelled voxels: the whole grid
    const has = lo[b * 3] <= hi[b * 3];
    for (let c = 0; c < 8; c++) for (let a = 0; a < 3; a++) {
      const l0 = has ? lo[b * 3 + a] : [g.ox, g.oy, g.oz][a], h0 = has ? hi[b * 3 + a] : l0 + [g.nx, g.ny, g.nz][a] * g.res;
      out[b * 24 + c * 3 + a] = (c >> a) & 1 ? h0 + 1 : l0 - 1;
    }
  }
  return out;
}

/** the cull for a sim on this body (null when the body has no distance grid, the analytic BodyCollider) */
export function cullFor(body: unknown, n: number, contact?: Uint8Array | null, thick?: Float32Array | null): ColliderCull | null {
  if (!ColliderCull.usable(body) || (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env.NOCULL) return null;
  const none = contact && contact.some((c) => c === 1) ? Uint8Array.from(contact, (c) => (c === 1 ? 1 : 0)) : null;
  return new ColliderCull(body, n, thick && thick.some((t) => t > 0) ? thick : null, none);
}
