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
type Cap = { r: number; pos: number[] };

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
interface SlopeMap { L: Float32Array; bx: number; by: number; bz: number; reach: number }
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
  m = { L, bx, by, bz, reach: REACHB * B * res };
  slopeMaps.set(g, m);
  return m;
}

/**
 * Lower bound of how far standing point q is from where the grid's value drops below t (the body surface grown by
 * the thickness): clamped value over the local slope, at most the slope map's reach. 0 outside the grid.
 */
function clearance(g: SDFGrid, S: SlopeMap, x: number, y: number, z: number, t: number): number {
  const fx = (x - g.ox) / g.res, fy = (y - g.oy) / g.res, fz = (z - g.oz) / g.res;
  if (fx < 0 || fy < 0 || fz < 0 || fx >= g.nx - 1 || fy >= g.ny - 1 || fz >= g.nz - 1) return 0;
  const i = Math.floor(fx), j = Math.floor(fy), k = Math.floor(fz);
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

export class ColliderCull {
  /** how far the point could move at the last clearance check before it might touch (-1: no clearance) */
  private clear: Float32Array;
  private chk: Float32Array;
  private travelAt: Float32Array;
  /** substep before which no new clearance is worked out (a point hugging the skin) */
  private retry: Uint32Array;
  private travel = 0;
  private sub = 0;
  private moving = false;
  private Mlast: Float64Array | null = null;
  /** per bone: the corners of the standing box its skin can be in (for how far a pose change moves it) */
  private corners: Float64Array | null = null;
  private S: SlopeMap;
  private t0: number;
  private caps: Cap[];
  /** queries skipped and made (for the benchmark) */
  skipped = 0;
  made = 0;

  /** extra: per particle thickness added to the body's (a lined piece; contactCollider), or null */
  constructor(private body: GridBody, n: number, private extra: Float32Array | null = null, private none: Uint8Array | null = null) {
    this.clear = new Float32Array(n).fill(-1);
    this.chk = new Float32Array(n * 3);
    this.travelAt = new Float32Array(n);
    this.retry = new Uint32Array(n);
    this.S = slopeMap(body.grid);
    this.t0 = body.thickness;
    this.caps = ((body as unknown as { caps?: Cap[] }).caps) ?? [];
    if (body.M) {
      this.Mlast = body.M.slice();
      this.corners = boneBoxes(body.grid, body.M.length / 12);
    }
  }

  /** a collider the cull can work with: a distance grid, rigid pieces (not the skinned display query) */
  static usable(b: unknown): b is GridBody {
    const g = b as GridBody;
    return !!g && typeof g === 'object' && !!g.grid && g.grid.data instanceof Float32Array && typeof g.thickness === 'number';
  }

  /** start of a substep: how far the body moved since the last one */
  begin() {
    this.sub++;
    if (this.body.thickness !== this.t0) { this.t0 = this.body.thickness; this.reset(); }
    this.moving = false;
    const M = this.body.M, Ml = this.Mlast, C = this.corners;
    if (!M || !Ml || !C) return;
    let maxD = 0, changed = false;
    for (let e = 0; e < M.length; e++) if (M[e] !== Ml[e]) { changed = true; break; }
    if (!changed) return;
    for (let b = 0; b < M.length / 12; b++) {
      const o = b * 12;
      for (let c = 0; c < 8; c++) {
        const x = C[b * 24 + c * 3], y = C[b * 24 + c * 3 + 1], z = C[b * 24 + c * 3 + 2];
        const dx = (M[o] - Ml[o]) * x + (M[o + 1] - Ml[o + 1]) * y + (M[o + 2] - Ml[o + 2]) * z + (M[o + 3] - Ml[o + 3]);
        const dy = (M[o + 4] - Ml[o + 4]) * x + (M[o + 5] - Ml[o + 5]) * y + (M[o + 6] - Ml[o + 6]) * z + (M[o + 7] - Ml[o + 7]);
        const dz = (M[o + 8] - Ml[o + 8]) * x + (M[o + 9] - Ml[o + 9]) * y + (M[o + 10] - Ml[o + 10]) * z + (M[o + 11] - Ml[o + 11]);
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (d > maxD) maxD = d;
      }
    }
    this.travel += maxD * 1.01 + 1e-4;
    this.moving = true;
    Ml.set(M);
  }

  private thick(i: number) {
    const b = this.body;
    let t = b.thickness + (this.extra ? Math.max(0, this.extra[i]) : 0);
    const S = b.soft;
    if (S && S.dent.length > i) t -= Math.min(0, S.dent[i]);
    return t;
  }

  /** true: particle i (pos at j = 3i) can not touch the body this substep, its query is not needed */
  skip(p: Float32Array, i: number): boolean {
    const c = this.clear[i];
    if (c < 0 || this.body.skinning) return false;
    const j = i * 3, C = this.chk;
    const dx = p[j] - C[j], dy = p[j + 1] - C[j + 1], dz = p[j + 2] - C[j + 2];
    const moved = Math.sqrt(dx * dx + dy * dy + dz * dz) + this.travel - this.travelAt[i];
    if (moved < c) { this.skipped++; return true; }
    this.clear[i] = -1;
    return false;
  }

  /** after a query of particle i: hit or not; a miss on a still body works out the clearance for the next ones */
  after(p: Float32Array, i: number, hit: boolean) {
    this.made++;
    if (hit) { this.clear[i] = -1; this.retry[i] = this.sub + 4; return; }
    if (this.moving || this.body.skinning || this.sub < this.retry[i] || (this.none && this.none[i])) return;
    const j = i * 3, x = p[j], y = p[j + 1], z = p[j + 2], g = this.body.grid, Mi = this.body.Minv;
    const t = this.thick(i);
    let cl = Infinity;
    const nb = Mi ? Mi.length / 12 : 1;
    for (let b = 0; b < nb && cl > 0.05; b++) {
      let qx = x, qy = y, qz = z;
      if (Mi) {
        const o = b * 12;
        qx = Mi[o] * x + Mi[o + 1] * y + Mi[o + 2] * z + Mi[o + 3];
        qy = Mi[o + 4] * x + Mi[o + 5] * y + Mi[o + 6] * z + Mi[o + 7];
        qz = Mi[o + 8] * x + Mi[o + 9] * y + Mi[o + 10] * z + Mi[o + 11];
      }
      const c = clearance(g, this.S, qx, qy, qz, t);
      if (c < cl) cl = c;
    }
    if (this.body.useCaps !== false) for (const c of this.caps) {
      const d = Math.hypot(x - c.pos[0], y - c.pos[1], z - c.pos[2]) - c.r - t;
      if (d < cl) cl = d;
    }
    // hugging the skin: not worth a clearance every substep
    if (cl < 0.05) { this.retry[i] = this.sub + 8; return; }
    this.clear[i] = cl;
    this.chk[j] = x; this.chk[j + 1] = y; this.chk[j + 2] = z;
    this.travelAt[i] = this.travel;
  }

  /** forget every clearance (the body or the collider changed) */
  reset() { this.clear.fill(-1); }
}

/** per bone, the corners of the box of standing grid points labelled with it, grown by 15 cm (cloth reach) */
function boneBoxes(g: SDFGrid, nb: number): Float64Array {
  const lo = new Float64Array(nb * 3).fill(Infinity), hi = new Float64Array(nb * 3).fill(-Infinity);
  const L = g.labels;
  const all = !L;
  for (let k = 0; k < g.nz; k++) for (let j = 0; j < g.ny; j++) for (let i = 0; i < g.nx; i++) {
    const l = all ? 0 : L![i + j * g.nx + k * g.nx * g.ny];
    if (l === 255 || l >= nb) continue;
    const p = [g.ox + i * g.res, g.oy + j * g.res, g.oz + k * g.res];
    for (let a = 0; a < 3; a++) { lo[l * 3 + a] = Math.min(lo[l * 3 + a], p[a]); hi[l * 3 + a] = Math.max(hi[l * 3 + a], p[a]); }
  }
  const out = new Float64Array(nb * 24);
  for (let b = 0; b < nb; b++) {
    // a bone with no labelled voxels: the whole grid
    const has = lo[b * 3] <= hi[b * 3];
    for (let c = 0; c < 8; c++) for (let a = 0; a < 3; a++) {
      const l0 = has ? lo[b * 3 + a] : [g.ox, g.oy, g.oz][a], h0 = has ? hi[b * 3 + a] : l0 + [g.nx, g.ny, g.nz][a] * g.res;
      out[b * 24 + c * 3 + a] = (c >> a) & 1 ? h0 + 15 : l0 - 15;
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
