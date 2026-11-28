// Cloth solver: XPBD with "small steps" (many substeps, one constraint pass each), which is stable
// and fast enough for real time in the browser. Units: cm, seconds.
//
// Constraints
//   stretch: every mesh edge keeps its 2D pattern length (so the cloth is exactly the drawn size)
//   bend:    the two vertices across each interior edge keep their flat distance (fabric stiffness)
//   sew:     seam vertices on two pieces are pulled together (zero length), like CLO's sewing lines

import type { ColliderCull } from './cull';

/** settleWindow: mean move per window (cm) under which the cloth is still, or at most shivering in place */
const SETTLE_STILL = 0.02, SETTLE_SHIVER = 0.12;

/** the own cell, then the 13 neighbour cells after it (lexicographic): every adjacent pair of cells once */
const HALF_STENCIL = (() => {
  const o = [0, 0, 0];
  for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
    if (dx > 0 || (dx === 0 && (dy > 0 || (dy === 0 && dz > 0)))) o.push(dx, dy, dz);
  }
  return Int32Array.from(o);
})();

export interface ClothParams {
  sewCompliance: number;
  friction: number;
  damping: number;
}

export class ClothSim {
  n: number;
  pos: Float32Array;
  prev: Float32Array;
  vel: Float32Array;
  invMass: Float32Array;
  // constraint storage: pairs + rest + compliance index
  ca: Uint32Array;
  cb: Uint32Array;
  rest: Float32Array;
  comp: Float32Array;
  /** max strain per stretch edge before it is clamped (strain limiting) */
  maxStrain: Float32Array;
  limitPasses = 3;
  nStretch: number;
  gravity = -981;
  substeps = 10;
  staticFriction = 0.5;
  maxMove = 1.2; // cm per substep, keeps early sewing from exploding
  /**
   * Blow-up guards. No cloth point moves faster than maxSpeed (cm/s, about 17 cm per substep) between substeps: a drape, a seam closing (peaks about 6000 cm/s on baggy jeans) or a
   * running body stays well under it, so it only acts on a point that something is throwing (a constraint fight).
   * Once sewn, a cloth layer (attachment on its host, the fall of a collar on its stand) is pushed back out by at most
   * layerStep per substep: a host triangle that twists can not fling the point lying on it. If a frame still ends with a
   * position that is not a finite number or is absurdly far off (any coordinate past maxCoord cm), the cloth is put
   * back where it was at the end of the last good frame, at rest (recoveries counts how often).
   */
  maxSpeed = 10000;
  layerStep = 0.1;
  maxCoord = 2000;
  recoveries = 0;
  private good: Float32Array | null = null;
  /** skips body queries that can not hit (src/sim/cull.ts); set by setup / outfit next to the collider */
  cull: ColliderCull | null = null;
  collider: { project(p: Float32Array, i: number, out: { nx: number; ny: number; nz: number; depth: number; vx?: number; vy?: number; vz?: number }): boolean } | null = null;
  // self collision
  selfRadius = 0;
  panelOf: Uint16Array | null = null;
  uv: Float32Array | null = null; // 2D pattern coords, to skip neighbours on the same piece
  seamGroup: Int32Array | null = null; // vertices sewn together share a group
  nearSeam: Uint8Array | null = null; // within a few cm of a seam on its own piece
  /** per particle: a panel it never self collides with (an attachment and its host lie flat on each other), -1 none */
  skipPanel: Int32Array | null = null;
  /**
   * cloth layers (attachments on their host): particle a stays at least `gap` on the outer side of the host
   * triangle h0 h1 h2 at barycentric w0 w1 w2. idx: a, h0, h1, h2 per entry; w: w0, w1, w2, gap, sign per entry
   * (sign turns the triangle's winding normal outward).
   */
  layerIdx: Int32Array | null = null;
  layerW: Float32Array | null = null;
  private hashStart = new Int32Array(0);
  private hashItems = new Int32Array(0);
  private hashFill = new Int32Array(0);
  private hashKey = new Int32Array(0);
  private hashCell = new Int32Array(0);
  /** per constraint compliance / h^2 for the current substep length (worked out once per comp array: give sim.comp a
   *  new array to change compliances) */
  private alpha = new Float64Array(0);
  private alphaH2 = 0;
  private alphaComp: Float32Array | null = null;
  /** strain limiting: when each particle was last moved and each edge last looked at (one running clock) */
  private moved = new Float64Array(0);
  private seen = new Float64Array(0);
  private clock = 0;
  params: ClothParams;
  sleeping = false;
  /** keep simulating (body is moving) */
  awake = false;
  /** called before each substep (k of n), e.g. to move the body smoothly between frames */
  substepHook: ((k: number, n: number) => void) | null = null;
  frames = 0;
  /**
   * Cloth that rides on a body part, like a hat on the head: every substep each particle in from..to is moved with the
   * rigid motion of `bone` (carrySource.M against carrySource.Mprev, 3x4 rows per bone, src/sim/pose.ts), so the cloth
   * is simulated in that bone's frame. Gravity, the body and the seams still act on it; a head that drops faster than
   * gravity (the bob of a walk) no longer throws the hat up and off. Velocities stay relative to the bone. Set by
   * setup for hats when the collider is posed (PosedCollider); empty otherwise.
   */
  carry: { from: number; to: number; bone: number }[] = [];
  carrySource: { M: Float64Array; Mprev: Float64Array } | null = null;
  private carryD: Float32Array | null = null;
  /**
   * Outfits (src/sim/outfit.ts): per particle the garment it belongs to. Particles of different garments always
   * collide (the "two sides of a seam" skip only applies within one garment) and keep crossRadius apart.
   */
  garmentOf: Uint8Array | null = null;
  crossRadius = 0;
  /**
   * Outfit layer contacts, rebuilt every frame by contactHook: particle a keeps at least gap on the sign side of the
   * triangle h0 h1 h2 (same packing as layerIdx / layerW), with friction against that triangle.
   */
  contactIdx: Int32Array | null = null;
  contactW: Float32Array | null = null;
  contactCount = 0;
  /** friction between garments (0 slides freely, 1 sticks) */
  contactFriction = 0.25;
  /**
   * While sewing (no gravity, no friction), no particle rises more than this above its start height (cm, 0 = off).
   * A tight band (a rib neckband cut short, a collar, an elastic waist) closing round a body that narrows upward
   * (shoulders into the neck) otherwise climbs it with the whole garment, and is left in the neck with a fold caught
   * at the waist once gravity comes on. Local moves of a few cm, which the seams need, stay free.
   */
  sewRise = 0;
  private startY: Float32Array | null = null;
  /**
   * Pulled by hand (the 3D view's Pull mode): particle grabV is drawn toward grabT every substep by grabK of the way
   * (a soft spring: the cloth round it follows through its own constraints, gravity and the body still act). -1 = none.
   */
  grabV = -1;
  grabT = new Float32Array(3);
  grabK = 0.5;
  /** pinned particles (held where they were pinned) and their own inverse mass, given back when unpinned */
  pins = new Map<number, number>();
  /** hold particle v where it is (true) or let it go (false) */
  pin(v: number, on: boolean) {
    if (v < 0 || v >= this.n) return;
    if (on && !this.pins.has(v)) { this.pins.set(v, this.invMass[v]); this.invMass[v] = 0; this.vel.fill(0, v * 3, v * 3 + 3); }
    if (!on && this.pins.has(v)) { this.invMass[v] = this.pins.get(v)!; this.pins.delete(v); }
  }
  /** called at the start of every frame (outfits rebind their layer contacts here) */
  frameHook: (() => void) | null = null;
  /** frames of the sewing phase: low gravity, no friction, so seams can close before the cloth settles */
  sewFrames = 45;

  /** stretch / bend entries: [a, b, rest, compliance] */
  constructor(n: number, stretch: [number, number, number, number][], bend: [number, number, number, number][], sew: [number, number][], params: ClothParams) {
    this.n = n;
    this.pos = new Float32Array(n * 3);
    this.prev = new Float32Array(n * 3);
    this.vel = new Float32Array(n * 3);
    this.invMass = new Float32Array(n).fill(1);
    const m = stretch.length + bend.length + sew.length;
    this.ca = new Uint32Array(m);
    this.cb = new Uint32Array(m);
    this.rest = new Float32Array(m);
    this.comp = new Float32Array(m);
    this.params = params;
    let k = 0;
    this.maxStrain = new Float32Array(stretch.length).fill(0.1);
    for (const [a, b, r, c] of stretch) { this.ca[k] = a; this.cb[k] = b; this.rest[k] = r; this.comp[k++] = c; }
    this.nStretch = k;
    for (const [a, b, r, c] of bend) { this.ca[k] = a; this.cb[k] = b; this.rest[k] = r; this.comp[k++] = c; }
    for (const [a, b] of sew) { this.ca[k] = a; this.cb[k] = b; this.rest[k] = 0; this.comp[k++] = params.sewCompliance; }
  }

  step(dt = 1 / 60) {
    if (this.sleeping) return;
    const h = dt / this.substeps;
    const { pos, prev, vel, invMass, ca, cb, rest, comp } = this;
    const n = this.n;
    const h2 = h * h;
    const damp = Math.pow(this.params.damping, 1 / this.substeps);
    const nrm = { nx: 0, ny: 0, nz: 0, depth: 0, vx: 0, vy: 0, vz: 0 };
    const sewing = this.frames < this.sewFrames;
    const fr = sewing ? 0 : this.params.friction;
    const grav = sewing ? 0 : this.gravity;
    const sfr = sewing ? 0 : this.staticFriction;
    let maxV = 0;
    const vMax = this.maxSpeed, vMax2 = vMax * vMax;
    if (!this.good) this.good = pos.slice();
    if (this.frameHook) this.frameHook();
    const carryD = this.carry.length && this.carrySource ? (this.carryD ??= new Float32Array(n * 3)) : null;
    // compliance over the substep squared, per constraint (the same every substep)
    const nc = ca.length, maxMove = this.maxMove;
    if (this.alpha.length !== nc || this.alphaH2 !== h2 || this.alphaComp !== comp) {
      this.alpha = new Float64Array(nc);
      for (let c = 0; c < nc; c++) this.alpha[c] = comp[c] / h2;
      this.alphaH2 = h2; this.alphaComp = comp;
    }
    const alpha = this.alpha;
    for (let s = 0; s < this.substeps; s++) {
      if (this.substepHook) this.substepHook(s, this.substeps);
      for (let i = 0; i < n; i++) {
        if (!invMass[i]) continue;
        const j = i * 3;
        vel[j + 1] += grav * h;
        prev[j] = pos[j]; prev[j + 1] = pos[j + 1]; prev[j + 2] = pos[j + 2];
        pos[j] += vel[j] * h; pos[j + 1] += vel[j + 1] * h; pos[j + 2] += vel[j + 2] * h;
      }
      if (carryD) this.carryStep(carryD);
      // one Gauss-Seidel pass over all constraints
      for (let c = 0; c < nc; c++) {
        const ia = ca[c], ib = cb[c], a = ia * 3, b = ib * 3;
        const wa = invMass[ia], wb = invMass[ib];
        const w = wa + wb;
        if (!w) continue;
        const dx = pos[b] - pos[a], dy = pos[b + 1] - pos[a + 1], dz = pos[b + 2] - pos[a + 2];
        const L = Math.sqrt(dx * dx + dy * dy + dz * dz);
        const C = L - rest[c];
        if (L < 1e-7) continue;
        let lam = -C / (w + alpha[c]);
        if (lam > maxMove) lam = maxMove; else if (lam < -maxMove) lam = -maxMove;
        const ix = (dx / L) * lam, iy = (dy / L) * lam, iz = (dz / L) * lam;
        pos[a] -= ix * wa; pos[a + 1] -= iy * wa; pos[a + 2] -= iz * wa;
        pos[b] += ix * wb; pos[b + 1] += iy * wb; pos[b + 2] += iz * wb;
      }
      // strain limiting: fabric can only stretch so far, clamp edges past their limit. After the first pass an edge is
      // only looked at again if one of its ends was moved since it was last looked at (it can not be past its limit
      // otherwise), which gives the same result for a fraction of the work.
      {
        const ms = this.maxStrain, ns = this.nStretch;
        if (this.moved.length !== n) this.moved = new Float64Array(n);
        if (this.seen.length !== ns) this.seen = new Float64Array(ns);
        const moved = this.moved, seen = this.seen;
        let clock = this.clock;
        for (let it = 0; it < this.limitPasses; it++) {
          let clamped = false;
          for (let c = 0; c < ns; c++) {
            const ia = ca[c], ib = cb[c];
            if (it > 0 && moved[ia] <= seen[c] && moved[ib] <= seen[c]) continue;
            seen[c] = ++clock;
            const a = ia * 3, b = ib * 3;
            const dx = pos[b] - pos[a], dy = pos[b + 1] - pos[a + 1], dz = pos[b + 2] - pos[a + 2];
            const L2 = dx * dx + dy * dy + dz * dz;
            const Lmax = rest[c] * (1 + ms[c]);
            if (L2 <= Lmax * Lmax) continue;
            const L = Math.sqrt(L2);
            const corr = (L - Lmax) / L / 2;
            pos[a] += dx * corr; pos[a + 1] += dy * corr; pos[a + 2] += dz * corr;
            pos[b] -= dx * corr; pos[b + 1] -= dy * corr; pos[b + 2] -= dz * corr;
            moved[ia] = moved[ib] = ++clock;
            clamped = true;
          }
          // nothing past its limit: the next passes would not change anything either
          if (!clamped) break;
        }
        this.clock = clock;
      }
      if (this.selfRadius > 0 && (s & 1) === 1) this.selfCollide();
      if (this.contactCount) this.contacts(sewing ? 0.6 : 0.15);
      // body collision with friction
      if (this.collider) {
        const cull = this.cull;
        if (cull) cull.begin();
        for (let i = 0; i < n; i++) {
          const j = i * 3;
          if (pos[j + 1] < 0.3) {
            // floor: cloth piles up instead of sinking
            pos[j + 1] = 0.3;
            pos[j] = prev[j] + (pos[j] - prev[j]) * 0.2;
            pos[j + 2] = prev[j + 2] + (pos[j + 2] - prev[j + 2]) * 0.2;
          }
          // a point that can not reach the skin this substep skips its query (exact, see src/sim/cull.ts)
          if (cull && cull.skip(pos, i)) continue;
          const hit = this.collider.project(pos, j, nrm);
          if (cull) cull.after(pos, i, hit);
          if (hit) {
            // slide relative to the skin underneath (the body may be moving)
            const mx = pos[j] - prev[j] - (nrm.vx ?? 0), my = pos[j + 1] - prev[j + 1] - (nrm.vy ?? 0), mz = pos[j + 2] - prev[j + 2] - (nrm.vz ?? 0);
            const dn = mx * nrm.nx + my * nrm.ny + mz * nrm.nz;
            const tx = mx - dn * nrm.nx, ty = my - dn * nrm.ny, tz = mz - dn * nrm.nz;
            const tl = Math.sqrt(tx * tx + ty * ty + tz * tz);
            // position based friction: stick if the slide is small compared with the contact push
            const k = tl < sfr * nrm.depth ? 1 : Math.min(1, (fr * nrm.depth) / (tl || 1));
            pos[j] -= tx * k; pos[j + 1] -= ty * k; pos[j + 2] -= tz * k;
          }
        }
      }
      if (sewing && this.sewRise > 0) {
        const sy = (this.startY ??= (() => { const a = new Float32Array(n); for (let i = 0; i < n; i++) a[i] = pos[i * 3 + 1]; return a; })());
        const cap = this.sewRise;
        for (let i = 0; i < n; i++) { const m = sy[i] + cap; if (pos[i * 3 + 1] > m) pos[i * 3 + 1] = m; }
      }
      // while sewing (no gravity) a layer may be put right in one go, so folds and pockets start on the right side
      if (this.layerIdx) this.layers(pos, sewing ? Infinity : this.layerStep);
      // pulled by hand: last in the substep, so the point is where the hand put it and the cloth follows next substep
      if (this.grabV >= 0 && this.invMass[this.grabV]) {
        const j = this.grabV * 3, k = this.grabK, T = this.grabT;
        pos[j] += (T[0] - pos[j]) * k; pos[j + 1] += (T[1] - pos[j + 1]) * k; pos[j + 2] += (T[2] - pos[j + 2]) * k;
      }
      for (let i = 0; i < n; i++) {
        const j = i * 3;
        // a point held in place (invMass 0) carries no speed: it starts from rest when it is let go
        if (!invMass[i]) { vel[j] = vel[j + 1] = vel[j + 2] = 0; continue; }
        let vx = (pos[j] - prev[j]) / h, vy = (pos[j + 1] - prev[j + 1]) / h, vz = (pos[j + 2] - prev[j + 2]) / h;
        if (carryD) { vx -= carryD[j] / h; vy -= carryD[j + 1] / h; vz -= carryD[j + 2] / h; }
        const v2 = vx * vx + vy * vy + vz * vz;
        if (v2 > vMax2) {
          // thrown: keep the direction, limit the step (and the speed it carries into the next substep)
          const k = vMax / Math.sqrt(v2);
          vx *= k; vy *= k; vz *= k;
          pos[j] = prev[j] + vx * h; pos[j + 1] = prev[j + 1] + vy * h; pos[j + 2] = prev[j + 2] + vz * h;
        }
        vel[j] = vx * damp;
        vel[j + 1] = vy * damp;
        vel[j + 2] = vz * damp;
        if (s === this.substeps - 1) maxV = Math.max(maxV, Math.abs(vel[j]) + Math.abs(vel[j + 1]) + Math.abs(vel[j + 2]));
      }
    }
    this.frames++;
    // a frame that went wrong (not a number, or flung absurdly far): back to the last good frame, at rest
    let ok = true;
    const M = this.maxCoord;
    for (let j = 0; j < pos.length; j++) { const p = pos[j]; if (!(p > -M && p < M)) { ok = false; break; } }
    if (ok) this.good!.set(pos);
    else {
      this.recoveries++;
      pos.set(this.good!); prev.set(pos); vel.fill(0);
      maxV = 0;
    }
    if (!this.awake && this.frames > this.sewFrames + 60 && maxV < 1.5) this.sleeping = true;
    if (this.settleWindow && !this.awake && !this.sleeping) this.settleCheck();
    if (!this.awake && this.frames > this.sewFrames + 330) this.sleeping = true;
    return maxV;
  }

  /**
   * Settled by its shape (outfits): every settleWindow frames, the mean distance the points moved over the last window
   * (m1) and over the last three (m3). Layers pressed together never get their speeds under the sleep limit: points
   * shiver in place by a fraction of a millimetre a frame while the drape no longer changes. The cloth sleeps once it
   * is still (m1 under SETTLE_STILL) or only shivering (m1 under SETTLE_SHIVER and m3 not growing with time, which a
   * garment still sliding would show).
   */
  settleWindow = 0;
  private settleSnap: Float32Array[] = [];
  private settleAt = 0;
  private settleCheck() {
    if (this.frames <= this.sewFrames + 30) { this.settleSnap.length = 0; this.settleAt = 0; return; }
    if (++this.settleAt < this.settleWindow) return;
    this.settleAt = 0;
    const S = this.settleSnap, pos = this.pos, n = this.n;
    const mean = (a: Float32Array) => { let s = 0; for (let i = 0; i < n * 3; i += 3) { const dx = pos[i] - a[i], dy = pos[i + 1] - a[i + 1], dz = pos[i + 2] - a[i + 2]; s += Math.sqrt(dx * dx + dy * dy + dz * dz); } return s / n; };
    if (S.length === 3 && this.frames > this.sewFrames + 60) {
      const m1 = mean(S[2]), m3 = mean(S[0]);
      if (m1 < SETTLE_STILL || (m1 < SETTLE_SHIVER && m3 < 1.5 * m1)) this.sleeping = true;
    }
    // keep the last three snapshots (oldest first), reusing their arrays
    const next = S.length === 3 ? S.shift()! : new Float32Array(n * 3);
    next.set(pos);
    S.push(next);
  }

  /**
   * Keep cloth layers from passing through each other: particles closer than selfRadius are pushed apart. Spatial hash
   * of cells selfRadius wide; each pair is looked at once, from the particle whose cell comes first (its own cell and
   * the 13 cells after it), so a pass reads half the cells a full 27 cell search would.
   */
  private selfCollide() {
    const { pos, n, panelOf, uv, seamGroup, invMass, garmentOf, nearSeam, skipPanel } = this;
    const r = this.selfRadius, r2 = r * r, skip2 = (r * 4) ** 2;
    const cr = Math.min(r, this.crossRadius), cr2 = cr * cr;
    const T = 1 << 15, mask = T - 1;
    const HX = 92837111, HY = 689287499, HZ = 283923481;
    if (this.hashStart.length !== T + 1) { this.hashStart = new Int32Array(T + 1); this.hashFill = new Int32Array(T); }
    if (this.hashItems.length !== n) { this.hashItems = new Int32Array(n); this.hashKey = new Int32Array(n); this.hashCell = new Int32Array(n * 3); }
    const start = this.hashStart.fill(0), items = this.hashItems, keys = this.hashKey, cell = this.hashCell;
    for (let i = 0; i < n; i++) {
      const cx = Math.floor(pos[i * 3] / r), cy = Math.floor(pos[i * 3 + 1] / r), cz = Math.floor(pos[i * 3 + 2] / r);
      cell[i * 3] = cx; cell[i * 3 + 1] = cy; cell[i * 3 + 2] = cz;
      const k = ((cx * HX) ^ (cy * HY) ^ (cz * HZ)) & mask;
      keys[i] = k; start[k]++;
    }
    let acc = 0;
    for (let c = 0; c <= T; c++) { const v = start[c]; start[c] = acc; acc += c < T ? v : 0; }
    start[T] = n;
    const fill = this.hashFill.fill(0);
    for (let i = 0; i < n; i++) items[start[keys[i]] + fill[keys[i]]++] = i;
    const OFF = HALF_STENCIL;
    for (let i = 0; i < n; i++) {
      const i3 = i * 3;
      const x = pos[i3], y = pos[i3 + 1], z = pos[i3 + 2];
      const cx = cell[i3], cy = cell[i3 + 1], cz = cell[i3 + 2];
      const gi = garmentOf ? garmentOf[i] : 0, sgi = seamGroup ? seamGroup[i] : -1, pi = panelOf ? panelOf[i] : -1;
      const nsi = nearSeam ? nearSeam[i] : 0, spi = skipPanel ? skipPanel[i] : -2, wi = invMass[i];
      const ui = uv ? uv[i * 2] : 0, vi = uv ? uv[i * 2 + 1] : 0;
      for (let o = 0; o < OFF.length; o += 3) {
        const ox = cx + OFF[o], oy = cy + OFF[o + 1], oz = cz + OFF[o + 2], own = o === 0;
        const h = ((ox * HX) ^ (oy * HY) ^ (oz * HZ)) & mask;
        const end = h + 1 < T ? start[h + 1] : n;
        for (let q = start[h]; q < end; q++) {
          const j = items[q], j3 = j * 3;
          // the bucket can hold other cells that hash the same: only this cell's points
          if (own ? j <= i || cell[j3] !== ox || cell[j3 + 1] !== oy || cell[j3 + 2] !== oz : cell[j3] !== ox || cell[j3 + 1] !== oy || cell[j3 + 2] !== oz) continue;
          const ex = pos[j3] - x, ey = pos[j3 + 1] - y, ez = pos[j3 + 2] - z;
          const d2 = ex * ex + ey * ey + ez * ez;
          if (d2 >= r2 || d2 < 1e-10) continue;
          const wj = invMass[j];
          if (garmentOf && gi !== garmentOf[j]) {
            // two garments of an outfit: the layer contacts keep them on the right side, this only keeps points apart
            if (d2 >= cr2) continue;
            const d = Math.sqrt(d2), w = wi + wj;
            if (!w) continue;
            const c = (cr - d) / d / w;
            pos[i3] -= ex * c * wi; pos[i3 + 1] -= ey * c * wi; pos[i3 + 2] -= ez * c * wi;
            pos[j3] += ex * c * wj; pos[j3 + 1] += ey * c * wj; pos[j3 + 2] += ez * c * wj;
            continue;
          }
          if (seamGroup && sgi === seamGroup[j]) continue;
          if (nsi && nearSeam![j] && panelOf && pi !== panelOf[j]) continue; // the two sides of a seam
          if (skipPanel && panelOf && (spi === panelOf[j] || skipPanel[j] === pi)) continue; // attachment on its host
          if (panelOf && uv && pi === panelOf[j]) {
            const du = ui - uv[j * 2], dv = vi - uv[j * 2 + 1];
            if (du * du + dv * dv < skip2) continue; // neighbours on the same piece
          }
          const d = Math.sqrt(d2), w = wi + wj;
          if (!w) continue; // both held in place (an outfit garment waiting to be dressed)
          const c = (r - d) / d / w;
          pos[i3] -= ex * c * wi; pos[i3 + 1] -= ey * c * wi; pos[i3 + 2] -= ez * c * wi;
          pos[j3] += ex * c * wj; pos[j3 + 1] += ey * c * wj; pos[j3 + 2] += ez * c * wj;
        }
      }
    }
  }

  /** move the carried particles with their bone's motion over the last substep (see carry) */
  private carryStep(d: Float32Array) {
    const { M, Mprev } = this.carrySource!;
    const pos = this.pos;
    for (const c of this.carry) {
      const o = c.bone * 12;
      // D = M * inverse(Mprev); Mprev is rigid, so its inverse is the transposed rotation
      const R = [0, 0, 0, 0, 0, 0, 0, 0, 0], t = [0, 0, 0];
      const P = (r: number, k: number) => Mprev[o + r * 4 + k];
      const pt = [P(0, 3), P(1, 3), P(2, 3)];
      let ok = true;
      for (let r = 0; r < 3; r++) {
        for (let k = 0; k < 3; k++) {
          let v = 0;
          for (let m = 0; m < 3; m++) v += M[o + r * 4 + m] * P(k, m);
          R[r * 3 + k] = v;
        }
      }
      for (let r = 0; r < 3; r++) t[r] = M[o + r * 4 + 3] - (R[r * 3] * pt[0] + R[r * 3 + 1] * pt[1] + R[r * 3 + 2] * pt[2]);
      // a pose that jumps (a rebuild after a movement) is not a motion to follow
      if (Math.abs(t[0]) + Math.abs(t[1]) + Math.abs(t[2]) > 30) ok = false;
      for (let i = c.from; i < c.to; i++) {
        const j = i * 3;
        if (!ok || !this.invMass[i]) { d[j] = d[j + 1] = d[j + 2] = 0; continue; }
        const x = pos[j], y = pos[j + 1], z = pos[j + 2];
        const nx = R[0] * x + R[1] * y + R[2] * z + t[0], ny = R[3] * x + R[4] * y + R[5] * z + t[1], nz = R[6] * x + R[7] * y + R[8] * z + t[2];
        d[j] = nx - x; d[j + 1] = ny - y; d[j + 2] = nz - z;
        pos[j] = nx; pos[j + 1] = ny; pos[j + 2] = nz;
      }
    }
  }

  /**
   * Outfit layer contacts (see contactIdx): the particle is pushed onto the right side of its triangle by at most step
   * cm, and its slide along the triangle is damped by contactFriction (relative to the triangle's own motion).
   */
  private contacts(step: number) {
    const I = this.contactIdx!, W = this.contactW!, pos = this.pos, prev = this.prev, fr = this.contactFriction;
    for (let e = 0, k = 0; e < this.contactCount * 4; e += 4, k += 5) {
      const a = I[e] * 3, h0 = I[e + 1] * 3, h1 = I[e + 2] * 3, h2 = I[e + 3] * 3;
      const ux = pos[h1] - pos[h0], uy = pos[h1 + 1] - pos[h0 + 1], uz = pos[h1 + 2] - pos[h0 + 2];
      const vx = pos[h2] - pos[h0], vy = pos[h2 + 1] - pos[h0 + 1], vz = pos[h2 + 2] - pos[h0 + 2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const l = Math.sqrt(nx * nx + ny * ny + nz * nz);
      if (l < 1e-9) continue;
      const sg = W[k + 4] / l;
      nx *= sg; ny *= sg; nz *= sg;
      const w0 = W[k], w1 = W[k + 1], w2 = W[k + 2];
      const px = pos[h0] * w0 + pos[h1] * w1 + pos[h2] * w2, py = pos[h0 + 1] * w0 + pos[h1 + 1] * w1 + pos[h2 + 1] * w2, pz = pos[h0 + 2] * w0 + pos[h1 + 2] * w1 + pos[h2 + 2] * w2;
      const d = (pos[a] - px) * nx + (pos[a + 1] - py) * ny + (pos[a + 2] - pz) * nz;
      let c = W[k + 3] - d;
      if (c <= 0) continue;
      if (c > step) c = step;
      // both layers give way, by mass: the point one way, the triangle under it the other
      const im = this.invMass, wa = im[I[e]], wt = im[I[e + 1]] * w0 * w0 + im[I[e + 2]] * w1 * w1 + im[I[e + 3]] * w2 * w2;
      const sum = wa + wt;
      if (!sum) continue;
      const ca = (c * wa) / sum, ct = (c * wt) / sum;
      pos[a] += nx * ca; pos[a + 1] += ny * ca; pos[a + 2] += nz * ca;
      if (ct > 0) {
        const l2 = w0 * w0 * im[I[e + 1]] + w1 * w1 * im[I[e + 2]] + w2 * w2 * im[I[e + 3]];
        let m = (ct * (w0 * im[I[e + 1]])) / l2;
        pos[h0] -= nx * m; pos[h0 + 1] -= ny * m; pos[h0 + 2] -= nz * m;
        m = (ct * (w1 * im[I[e + 2]])) / l2;
        pos[h1] -= nx * m; pos[h1 + 1] -= ny * m; pos[h1 + 2] -= nz * m;
        m = (ct * (w2 * im[I[e + 3]])) / l2;
        pos[h2] -= nx * m; pos[h2 + 1] -= ny * m; pos[h2 + 2] -= nz * m;
      }
      if (fr <= 0) continue;
      // friction: the slide of the particle relative to the triangle under it this substep, tangential part
      const mx = pos[a] - prev[a] - ((pos[h0] - prev[h0]) * w0 + (pos[h1] - prev[h1]) * w1 + (pos[h2] - prev[h2]) * w2);
      const my = pos[a + 1] - prev[a + 1] - ((pos[h0 + 1] - prev[h0 + 1]) * w0 + (pos[h1 + 1] - prev[h1 + 1]) * w1 + (pos[h2 + 1] - prev[h2 + 1]) * w2);
      const mz = pos[a + 2] - prev[a + 2] - ((pos[h0 + 2] - prev[h0 + 2]) * w0 + (pos[h1 + 2] - prev[h1 + 2]) * w1 + (pos[h2 + 2] - prev[h2 + 2]) * w2);
      const dn = mx * nx + my * ny + mz * nz;
      const tx = mx - dn * nx, ty = my - dn * ny, tz = mz - dn * nz;
      const tl = Math.sqrt(tx * tx + ty * ty + tz * tz);
      const f = tl < fr * c ? 1 : Math.min(1, (fr * c) / (tl || 1));
      pos[a] -= tx * f; pos[a + 1] -= ty * f; pos[a + 2] -= tz * f;
    }
  }

  /**
   * Keep every attachment particle on the outer side of its host cloth (moves the attachment only), by at most `step`
   * cm; entries from..to (default all).
   */
  layers(pos: Float32Array, step = Infinity, from = 0, to = Infinity) {
    const I = this.layerIdx!, W = this.layerW!;
    const end = Math.min(I.length, to * 4);
    for (let e = from * 4, k = from * 5; e < end; e += 4, k += 5) {
      const a = I[e] * 3, h0 = I[e + 1] * 3, h1 = I[e + 2] * 3, h2 = I[e + 3] * 3;
      const ux = pos[h1] - pos[h0], uy = pos[h1 + 1] - pos[h0 + 1], uz = pos[h1 + 2] - pos[h0 + 2];
      const vx = pos[h2] - pos[h0], vy = pos[h2 + 1] - pos[h0 + 1], vz = pos[h2 + 2] - pos[h0 + 2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const l = Math.sqrt(nx * nx + ny * ny + nz * nz);
      if (l < 1e-9) continue;
      const sg = W[k + 4] / l;
      nx *= sg; ny *= sg; nz *= sg;
      const w0 = W[k], w1 = W[k + 1], w2 = W[k + 2];
      const px = pos[h0] * w0 + pos[h1] * w1 + pos[h2] * w2, py = pos[h0 + 1] * w0 + pos[h1 + 1] * w1 + pos[h2 + 1] * w2, pz = pos[h0 + 2] * w0 + pos[h1 + 2] * w1 + pos[h2 + 2] * w2;
      const d = (pos[a] - px) * nx + (pos[a + 1] - py) * ny + (pos[a + 2] - pz) * nz;
      let c = W[k + 3] - d;
      if (c <= 0) continue;
      if (c > step) c = step;
      pos[a] += nx * c; pos[a + 1] += ny * c; pos[a + 2] += nz * c;
    }
  }

  /** Per-vertex stretch: average over incident edges of (length / rest - 1), compression ignored, then smoothed. */
  strain(out: Float32Array) {
    const { pos, ca, cb, rest, n } = this;
    const sum = new Float32Array(n), cnt = new Float32Array(n);
    for (let c = 0; c < this.nStretch; c++) {
      const a = ca[c] * 3, b = cb[c] * 3;
      const L = Math.hypot(pos[b] - pos[a], pos[b + 1] - pos[a + 1], pos[b + 2] - pos[a + 2]);
      const e = Math.max(0, L / rest[c] - 1);
      sum[ca[c]] += e; sum[cb[c]] += e; cnt[ca[c]]++; cnt[cb[c]]++;
    }
    for (let i = 0; i < n; i++) out[i] = cnt[i] ? sum[i] / cnt[i] : 0;
    // one smoothing pass over the mesh neighbourhood
    sum.fill(0); cnt.fill(0);
    for (let c = 0; c < this.nStretch; c++) {
      const a = ca[c], b = cb[c];
      sum[a] += out[b]; cnt[a]++; sum[b] += out[a]; cnt[b]++;
    }
    for (let i = 0; i < n; i++) out[i] = cnt[i] ? (out[i] + sum[i] / cnt[i]) / 2 : out[i];
  }

  /** Display copy with stitched seams closed exactly. */
  display(out: Float32Array) {
    out.set(this.pos);
    const { ca, cb, rest } = this;
    for (let c = this.nStretch; c < ca.length; c++) {
      if (rest[c] !== 0) continue;
      const a = ca[c] * 3, b = cb[c] * 3;
      for (let k = 0; k < 3; k++) {
        const m = (out[a + k] + out[b + k]) / 2;
        out[a + k] = m; out[b + k] = m;
      }
    }
  }
}
