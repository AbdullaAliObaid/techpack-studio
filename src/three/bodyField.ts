// The whole body as one smooth implicit surface (signed distance field). Anatomical parts
// (torso, neck, head, arms, legs, hands, feet) are distance fields built from the same rings as the
// measurements, joined with a smooth union so limbs flow into the torso like a real mannequin.
// The field is used twice: meshed into the body you see, and sampled as the cloth collision surface.
// A calibration pass measures the final surface like a tape and corrects it to the exact girths.

import { bodyFrame, hullLength, limbGirths, makeCurve, type Body, type BodyFrame, type BRing, type Shape } from './body';

const TAU = Math.PI * 2;
const NA = 72;

interface Row { a: number; b: number; cx: number; cz: number; m: Float32Array }

interface Tube {
  kind: 'tube';
  chain?: number;
  y0: number;
  rows: Row[];
  /** world point -> [radial x, axial, radial z] in the tube's frame */
  map: (x: number, y: number, z: number, o: Float64Array) => void;
  box: number[];
  group: number;
  scale?: (ax: number) => number;
}
interface Capsule { chain?: number; kind: 'cap'; a: number[]; b: number[]; r0: number; r1: number; box: number[]; group: number }
interface Ellipsoid { chain?: number; kind: 'ell'; c: number[]; r: number[]; box: number[]; group: number }
type Part = Tube | Capsule | Ellipsoid;

function rowsFrom(y0: number, y1: number, step: number, ring: (y: number) => BRing & { cx?: number }): Row[] {
  const rows: Row[] = [];
  for (let y = y0; y <= y1 + 1e-6; y += step) {
    const r = ring(y);
    const m = new Float32Array(NA + 1);
    for (let j = 0; j <= NA; j++) m[j] = r.shape(((j % NA) / NA) * TAU);
    rows.push({ a: r.a, b: r.b, cx: r.cx ?? 0, cz: r.cz ?? 0, m });
  }
  return rows;
}

const smin = (a: number, b: number, k: number) => {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
};

// head profile, same as the old mannequin head
const HEAD = makeCurve(
  [
    { k: 0, v: [0.05, 0.05, 0.2] }, { k: 0.04, v: [0.15, 0.13, 0.15] }, { k: 0.12, v: [0.22, 0.22, 0.09] },
    { k: 0.24, v: [0.27, 0.32, 0.04] }, { k: 0.4, v: [0.31, 0.39, 0.015] }, { k: 0.58, v: [0.335, 0.425, 0] },
    { k: 0.75, v: [0.34, 0.435, -0.012] }, { k: 0.88, v: [0.3, 0.385, -0.02] }, { k: 0.96, v: [0.2, 0.25, -0.02] },
    { k: 1, v: [0.04, 0.05, -0.02] },
  ],
  -1,
);
function headShape(t: number): Shape {
  const g = (x: number, mu: number, s: number) => Math.exp(-0.5 * ((x - mu) / s) ** 2);
  const ga = (th: number, mu: number, s: number) => {
    let d = (th - mu) % TAU;
    if (d > Math.PI) d -= TAU;
    if (d < -Math.PI) d += TAU;
    return Math.exp(-0.5 * (d / s) ** 2);
  };
  const F = Math.PI / 2, B = (3 * Math.PI) / 2;
  const nose = 0.085 * g(t, 0.42, 0.07) + 0.03 * g(t, 0.36, 0.03);
  const brow = 0.025 * g(t, 0.62, 0.05), eyes = 0.022 * g(t, 0.55, 0.04), cheek = 0.03 * g(t, 0.42, 0.07);
  const lips = 0.012 * g(t, 0.25, 0.04), chin = 0.05 * g(t, 0.08, 0.05), occ = 0.04 * g(t, 0.55, 0.12);
  return (th) =>
    1 + nose * ga(th, F, 0.13) + brow * ga(th, F, 0.7) - eyes * (ga(th, F - 0.38, 0.16) + ga(th, F + 0.38, 0.16)) +
    cheek * (ga(th, F - 0.7, 0.35) + ga(th, F + 0.7, 0.35)) + lips * ga(th, F, 0.3) + chin * ga(th, F, 0.35) + occ * ga(th, B, 0.8);
}

export interface Calibration { torso: [number, number][]; neck: number; head?: number; leg?: [number, number][]; arm?: [number, number][] }

/**
 * Smooth (C1) scale through landmark [position, scale] pairs (Catmull-Rom), easing back to 1 over `fade` cm past the
 * ends, so calibration never leaves a kink (a shading band) on the skin.
 */
function scaleAt(t: [number, number][] | undefined, h: number, fade = 8) {
  if (!t || !t.length) return 1;
  const ease = (u: number) => { const v = Math.max(0, Math.min(1, u)); return v * v * (3 - 2 * v); };
  if (h <= t[0][0]) return 1 + (t[0][1] - 1) * (1 - ease((t[0][0] - h) / fade));
  const l = t[t.length - 1];
  if (h >= l[0]) return 1 + (l[1] - 1) * (1 - ease((h - l[0]) / fade));
  let i = 0;
  while (h > t[i + 1][0]) i++;
  const p1 = t[i], p2 = t[i + 1], w = p2[0] - p1[0], u = (h - p1[0]) / w;
  // tangents: zero at the ends (they ease out to 1), central differences inside
  const m = (k: number) => (k <= 0 || k >= t.length - 1 ? 0 : ((t[k + 1][1] - t[k - 1][1]) / (t[k + 1][0] - t[k - 1][0])) * w);
  const m1 = m(i), m2 = m(i + 1), u2 = u * u, u3 = u2 * u;
  return (2 * u3 - 3 * u2 + 1) * p1[1] + (u3 - 2 * u2 + u) * m1 + (-2 * u3 + 3 * u2) * p2[1] + (u3 - u2) * m2;
}

export class BodyField {
  f: BodyFrame;
  parts: Part[] = [];
  box: number[];
  private o = new Float64Array(3);
  cal: Calibration = { torso: [], neck: 1 };
  armMaps: Record<number, (x: number, y: number, z: number, o: Float64Array) => void> = {};

  constructor(public body: Body, cal?: Calibration) {
    this.f = bodyFrame(body);
    if (cal) this.cal = cal;
    this.build();
    this.box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    for (const p of this.parts) for (let i = 0; i < 3; i++) {
      this.box[i] = Math.min(this.box[i], p.box[i]);
      this.box[i + 3] = Math.max(this.box[i + 3], p.box[i + 3]);
    }
  }

  private torsoScale(h: number) { return scaleAt(this.cal.torso, h); }

  private build() {
    const f = this.f, H = f.H;
    const P = this.parts;
    const bx = (rows: Row[], pad = 2) => rows.reduce((m, r) => Math.max(m, Math.max(r.a, r.b) * 1.35 + Math.abs(r.cz) + pad), 0);

    // torso (group 0 = main body)
    const tr = rowsFrom(f.torsoBottom, f.neckH + 4.5, 0.5, (h) => {
      const r = f.torsoRing(h);
      const s = this.torsoScale(h);
      return { ...r, a: r.a * s, b: r.b * s };
    });
    const tR = bx(tr);
    P.push({ kind: 'tube', y0: f.torsoBottom, rows: tr, group: 0, box: [-tR, f.torsoBottom - 4, -tR, tR, f.neckH + 6.5, tR], map: (x, y, z, o) => { o[0] = x; o[1] = y; o[2] = z; } } as Tube);
    // stretch rows to 0.5 cm spacing
    (P[P.length - 1] as Tube & { dy?: number; slopeFix?: boolean }).dy = 0.5;

    const nk = rowsFrom(f.neckH - 4, f.neckTop, 0.5, (h) => {
      const r = f.neckRing(h);
      return { ...r, a: r.a * this.cal.neck, b: r.b * this.cal.neck };
    });
    P.push({ kind: 'tube', y0: f.neckH - 4, rows: nk, group: 0, box: [-12, f.neckH - 6, -12, 12, f.neckTop + 2, 14], map: (x, y, z, o) => { o[0] = x; o[1] = y; o[2] = z; } } as Tube);
    (P[P.length - 1] as Tube & { dy?: number; slopeFix?: boolean }).dy = 0.5;

    // head
    const Hh = f.headH, hy = f.headY, hz = 0.016 * H;
    const hs = this.cal.head ?? 1; // head width / depth scale, calibrated to the head circumference
    const hd = rowsFrom(0, Hh, Hh / 60, (y) => {
      const t = y / Hh;
      const [a, b, cz] = HEAD(t);
      return { a: a * Hh * hs, b: b * Hh * hs, shape: headShape(t), C: 0, cz: cz * Hh };
    });
    P.push({ kind: 'tube', head: true, y0: 0, rows: hd, group: 0, box: [-0.45 * Hh, hy - 1, hz - 0.6 * Hh, 0.45 * Hh, hy + Hh + 1, hz + 0.65 * Hh], map: (x, y, z, o) => { o[0] = x; o[1] = y - hy; o[2] = z - hz; } } as Tube);
    (P[P.length - 1] as Tube & { dy?: number }).dy = Hh / 60;
    for (const side of [1, -1]) {
      const ex = side * 0.325 * Hh * hs;
      P.push({ kind: 'ell', c: [ex, hy + 0.5 * Hh, hz - 0.03 * Hh], r: [0.032 * Hh, 0.1 * Hh, 0.062 * Hh], group: 3, box: [ex - 2, hy + 0.35 * Hh, hz - 3, ex + 2, hy + 0.65 * Hh, hz + 3] });
    }

    for (const side of [1, -1]) {
      const armChain = side > 0 ? 1 : 2, legChain = side > 0 ? 3 : 4;
      const first = P.length;
      // arm: one tube from the shoulder dome to just past the wrist, in the arm's own frame
      const jx = side * f.shoulderJoint.x, jy = f.shoulderJoint.y, ang = side * f.armAngle;
      const ca = Math.cos(-ang), sa = Math.sin(-ang);
      const s0 = -f.armDome * 0.995;
      const ar = rowsFrom(s0, f.armSeg + 1.5, 0.5, (s) => { const r = f.armRing(s, side), k = scaleAt(this.cal.arm, s, 6); return { ...r, a: r.a * k, b: r.b * k }; });
      const armMap = (x: number, y: number, z: number, o: Float64Array) => {
        const dx = x - jx, dy = y - jy;
        o[0] = dx * ca - dy * sa;
        o[1] = -(dx * sa + dy * ca);
        o[2] = z;
      };
      const wx = jx + Math.sin(ang) * f.armSeg, wy = jy - Math.cos(ang) * f.armSeg;
      P.push({ kind: 'tube', y0: s0, rows: ar, group: 4, map: armMap, box: [Math.min(jx, wx) - 12, wy - 3, -14, Math.max(jx, wx) + 12, jy + 13, 14] } as Tube);
      (P[P.length - 1] as Tube & { dy?: number; slopeFix?: boolean }).dy = 0.5;
  
      // hand: palm tube + finger capsules (group 1 = hands, finer blend)
      const sc = H / 175, palmL = 9.8 * sc;
      const toWorld = (lx: number, ly: number, lz: number) => {
        // hand local: origin at the wrist, -y down the arm
        const c = Math.cos(ang), s = Math.sin(ang);
        const ax = lx, ay = ly - f.armSeg;
        return [jx + ax * c - ay * s, jy + ax * s + ay * c, lz];
      };
      const pr: Row[] = [];
      const w0 = f.wristR * 1.05;
      for (let i = 0; i <= 12; i++) {
        const t = i / 12;
        const b = w0 + (4.3 * sc - w0) * Math.min(1, t * 1.6);
        const a = (1.75 - 0.35 * t) * sc;
        const m = new Float32Array(NA + 1).fill(1);
        pr.push({ a, b, cx: -side * 0.2 * sc * t, cz: 0, m });
      }
      const palmMap = (x: number, y: number, z: number, o: Float64Array) => {
        armMap(x, y, z, o);
        o[1] = (o[1] - f.armSeg) / (palmL / 12); // axial in row units
      };
      const hb = toWorld(0, -palmL - 9 * sc, 0);
      const wpt = toWorld(0, 0, 0);
      const hbox = [Math.min(hb[0], wpt[0]) - 7, Math.min(hb[1], wpt[1]) - 4, -7, Math.max(hb[0], wpt[0]) + 7, Math.max(hb[1], wpt[1]) + 3, 8];
      P.push({ kind: 'tube', y0: 0, rows: pr, group: 1, map: palmMap, box: hbox } as Tube);
      (P[P.length - 1] as Tube & { dy?: number }).dy = 1;
      const fingers: [number, number, number][] = [[2.55, 7.0, 0.86], [0.85, 7.8, 0.9], [-0.85, 7.3, 0.85], [-2.45, 5.9, 0.76]];
      const curl = -side;
      for (const [zf, len, r] of fingers) {
        const L1 = len * sc * 0.55, L2 = len * sc * 0.45, R = r * sc;
        const base = [-side * 0.25 * sc, -palmL + 0.4 * sc, zf * sc];
        const a1 = curl * 0.12, a2 = curl * 0.3;
        const k1 = [base[0] + Math.sin(a1) * L1, base[1] - Math.cos(a1) * L1, base[2]];
        const k2 = [k1[0] + Math.sin(a2) * L2, k1[1] - Math.cos(a2) * L2, k1[2]];
        const A = toWorld(base[0], base[1], base[2]), Bp = toWorld(k1[0], k1[1], k1[2]), C = toWorld(k2[0], k2[1], k2[2]);
        P.push({ kind: 'cap', a: A, b: Bp, r0: R, r1: R * 0.95, group: 1, box: hbox });
        P.push({ kind: 'cap', a: Bp, b: C, r0: R * 0.95, r1: R * 0.82, group: 1, box: hbox });
      }
      {
        const t0 = [-side * 0.7 * sc, -2.6 * sc, 3.4 * sc];
        const t1 = [t0[0] - side * 1.5 * sc, t0[1] - 3.4 * sc, t0[2] + 2.2 * sc];
        const t2 = [t1[0] - side * 0.9 * sc, t1[1] - 2.2 * sc, t1[2] + 0.9 * sc];
        P.push({ kind: 'cap', a: toWorld(t0[0], t0[1], t0[2]), b: toWorld(t1[0], t1[1], t1[2]), r0: 1.1 * sc, r1: 1.0 * sc, group: 1, box: hbox });
        P.push({ kind: 'cap', a: toWorld(t1[0], t1[1], t1[2]), b: toWorld(t2[0], t2[1], t2[2]), r0: 1.0 * sc, r1: 0.85 * sc, group: 1, box: hbox });
      }

      // leg (group 2 = legs: smaller blend into the torso so the hip girth stays exact)
      const lx = side * f.legX;
      const lg = rowsFrom(f.ankleH - 5, f.hipJointH + 4, 0.5, (h) => { const r = f.legRing(h, side), k = scaleAt(this.cal.leg, h, 6); return { ...r, a: r.a * k, b: r.b * k }; });
      const lR = bx(lg, 1);
      for (let q = first; q < P.length; q++) P[q].chain = armChain;
      const legFirst = P.length;
      this.armMaps[side] = armMap;
      P.push({ kind: 'tube', y0: f.ankleH - 5, rows: lg, group: 2, box: [lx - lR, f.ankleH - 7, -lR, lx + lR, f.hipJointH + 6, lR], map: (x, y, z, o) => { o[0] = x - lx; o[1] = y; o[2] = z; } } as Tube);
      (P[P.length - 1] as Tube & { dy?: number }).dy = 0.5;

      // foot: rings along its length, flat sole on the floor
      const FL = f.footLen;
      const fc = makeCurve([
        { k: 0, v: [0.1, 0.1] }, { k: 0.06, v: [0.15, 0.15] }, { k: 0.2, v: [0.16, 0.18] }, { k: 0.42, v: [0.165, 0.13] },
        { k: 0.68, v: [0.19, 0.085] }, { k: 0.86, v: [0.18, 0.065] }, { k: 0.97, v: [0.12, 0.045] }, { k: 1, v: [0.05, 0.03] },
      ], 0.01);
      const fr: Row[] = [];
      for (let i = 0; i <= 40; i++) {
        const [a, b] = fc(i / 40);
        fr.push({ a: a * FL, b: b * FL, cx: 0, cz: b * FL, m: new Float32Array(NA + 1).fill(1) });
      }
      const yaw = side * 0.1, cy = Math.cos(-yaw), sy = Math.sin(-yaw);
      const hz0 = -0.24 * FL;
      const footMap = (x: number, y: number, z: number, o: Float64Array) => {
        const dx = x - lx, dz = z - hz0;
        const rx = dx * cy + dz * sy, rz = -dx * sy + dz * cy; // undo the toe-out yaw
        o[0] = rx; o[1] = rz / (FL / 40); o[2] = y; // ring "z" is height above the floor
      };
      P.push({ kind: 'tube', y0: 0, rows: fr, group: 0, map: footMap, box: [lx - 8, -1, hz0 - 2, lx + 8, 0.4 * FL, hz0 + FL + 3] } as Tube);
      (P[P.length - 1] as Tube & { dy?: number }).dy = 1;
      for (let q = legFirst; q < P.length; q++) P[q].chain = legChain;
    }
  }

  partDist(p: Part, x: number, y: number, z: number): number {
    if (p.kind === 'cap') {
      const [ax, ay, az] = p.a, [bx, by, bz] = p.b;
      const vx = bx - ax, vy = by - ay, vz = bz - az;
      const t = Math.max(0, Math.min(1, ((x - ax) * vx + (y - ay) * vy + (z - az) * vz) / (vx * vx + vy * vy + vz * vz)));
      return Math.hypot(x - ax - vx * t, y - ay - vy * t, z - az - vz * t) - (p.r0 + (p.r1 - p.r0) * t);
    }
    if (p.kind === 'ell') {
      const q = Math.hypot((x - p.c[0]) / p.r[0], (y - p.c[1]) / p.r[1], (z - p.c[2]) / p.r[2]);
      return (q - 1) * Math.min(p.r[0], p.r[1], p.r[2]);
    }
    const o = this.o;
    p.map(x, y, z, o);
    const dy = (p as Tube & { dy: number }).dy;
    const fRow = (o[1] - p.y0) / dy;
    const last = p.rows.length - 1;
    const fc = Math.max(0, Math.min(last, fRow));
    const k = Math.min(last - 1, Math.floor(fc));
    const t = fc - k;
    // cubic (Catmull-Rom) across rows so the surface normal turns smoothly from row to row (no shading steps)
    const R = p.rows, r0 = R[Math.max(0, k - 1)], r1 = R[k], r2 = R[k + 1], r3 = R[Math.min(last, k + 2)];
    const t2 = t * t, t3 = t2 * t;
    const w0 = -0.5 * t3 + t2 - 0.5 * t, w1 = 1.5 * t3 - 2.5 * t2 + 1, w2 = -1.5 * t3 + 2 * t2 + 0.5 * t, w3 = 0.5 * t3 - 0.5 * t2;
    const a = Math.max(0.05, w0 * r0.a + w1 * r1.a + w2 * r2.a + w3 * r3.a), b = Math.max(0.05, w0 * r0.b + w1 * r1.b + w2 * r2.b + w3 * r3.b);
    const dx = o[0] - (w0 * r0.cx + w1 * r1.cx + w2 * r2.cx + w3 * r3.cx), dz = o[2] - (w0 * r0.cz + w1 * r1.cz + w2 * r2.cz + w3 * r3.cz);
    let th = Math.atan2(dz / b, dx / a);
    if (th < 0) th += TAU;
    const jf = (th / TAU) * NA;
    const j = Math.min(NA - 1, Math.floor(jf));
    const u = jf - j;
    const mr = (r: Row) => r.m[j] + (r.m[j + 1] - r.m[j]) * u;
    const m = w0 * mr(r0) + w1 * mr(r1) + w2 * mr(r2) + w3 * mr(r3);
    const ct = Math.cos(th), st = Math.sin(th);
    const rs = Math.hypot(a * m * ct, b * m * st);
    const rr = Math.hypot(dx, dz);
    let radial = rr - rs;
    // turn the horizontal (radial) distance into a distance along the surface normal where the surface slopes
    // (shoulders, neck, seat): smooth blends then have the same width everywhere, so joins leave no crease
    if ((p as Tube & { slopeFix?: boolean }).slopeFix) {
      const d0 = 1.5 * t2 - 2 * t + 0.5, d1 = 4.5 * t2 - 5 * t, d2 = -4.5 * t2 + 4 * t + 0.5, d3 = 1.5 * t2 - t;
      const da = -d0 * r0.a + d1 * r1.a + d2 * r2.a + d3 * r3.a, db = -d0 * r0.b + d1 * r1.b + d2 * r2.b + d3 * r3.b;
      const dm = -d0 * mr(r0) + d1 * mr(r1) + d2 * mr(r2) + d3 * mr(r3);
      const dcx = -d0 * r0.cx + d1 * r1.cx + d2 * r2.cx + d3 * r3.cx, dcz = -d0 * r0.cz + d1 * r1.cz + d2 * r2.cz + d3 * r3.cz;
      const ex = a * m * ct, ez = b * m * st;
      const drs = rs > 1e-6 ? (ex * (da * m + a * dm) * ct + ez * (db * m + b * dm) * st) / rs : 0;
      const drr = rr > 1e-6 ? -(dx * dcx + dz * dcz) / rr : 0;
      const gy = (drr - drs) / dy;
      radial /= Math.sqrt(1 + Math.min(6.25, gy * gy));
    }
    const over = fRow < 0 ? -fRow * dy : fRow > last ? (fRow - last) * dy : 0;
    return over > 0 ? Math.hypot(Math.max(radial, 0), over) : radial;
  }

  /** leave the arms and hands out of eval (a tape round the chest goes under the arms) */
  noArms = false;
  /** leave the head out of eval (a tape round the neck goes under the jaw) */
  noHead = false;

  /** Signed distance (negative inside). */
  eval(x: number, y: number, z: number, band = 6): number {
    let main = 1e9, hand = 1e9, legA = 1e9, legB = 1e9, ear = 1e9, arm = 1e9;
    for (const p of this.parts) {
      if (this.noArms && (p.group === 4 || p.group === 1)) continue;
      if (this.noHead && ((p as Tube & { head?: boolean }).head || p.group === 3)) continue;
      const bb = p.box;
      if (x < bb[0] - band || x > bb[3] + band || y < bb[1] - band || y > bb[4] + band || z < bb[2] - band || z > bb[5] + band) continue;
      const d = this.partDist(p, x, y, z);
      if (p.group === 0) main = smin(main, d, 2.4);
      else if (p.group === 1) hand = smin(hand, d, 0.5);
      else if (p.group === 2) { if (p.chain === 4) legB = smin(legB, d, 2.0); else legA = smin(legA, d, 2.0); }
      else if (p.group === 4) arm = Math.min(arm, d);
      else ear = Math.min(ear, d);
    }
    // the two legs only touch (no blend between them), so the crotch stays at the inseam
    // a wide blend round the outside of the hips (thighs flow into the hips), a tight one at the crotch
    const fr = this.f, side = Math.max(0, Math.min(1, (Math.abs(x) - 4) / 6));
    const kl = 1.6 + 1.0 * side * side * Math.exp(-0.5 * ((y - (fr.crotchH + 3)) / 5) ** 2);
    let d = smin(main, Math.min(legA, legB), kl);
    // the arm flows into the shoulder (deltoid into trapezius and chest) but stays apart from the side under the arm
    const f = fr, ka = 1.1 + 3.4 * Math.max(0, Math.min(1, (y - (f.shoulderH - 12)) / 10)) ** 2;
    d = smin(d, arm, ka);
    d = smin(d, hand, 0.9);
    d = smin(d, ear, 0.35);
    return d;
  }

  /** Which chain (torso, arms, legs) owns the surface nearest this point. */
  chainAt(x: number, y: number, z: number): number {
    const best = [1e9, 1e9, 1e9, 1e9, 1e9];
    for (const p of this.parts) {
      const bb = p.box;
      if (x < bb[0] - 8 || x > bb[3] + 8 || y < bb[1] - 8 || y > bb[4] + 8 || z < bb[2] - 8 || z > bb[5] + 8) continue;
      const c = p.chain ?? 0;
      best[c] = Math.min(best[c], this.partDist(p, x, y, z));
    }
    let c = 0;
    for (let i = 1; i < 5; i++) if (best[i] < best[c]) c = i;
    return c;
  }

  /** Arm axial coordinate (distance down the arm from the shoulder joint). */
  armS(side: number, x: number, y: number, z: number) {
    const o = new Float64Array(3);
    this.armMaps[side](x, y, z, o);
    return o[1];
  }

  /** Bone that owns this point (0 pelvis, 1/2 arm +x, 3/4 arm -x, 5/6 leg +x, 7/8 leg -x, 9 chest, 10 head). */
  boneAt(x: number, y: number, z: number): number {
    const c = this.chainAt(x, y, z);
    if (c === 0) return y >= this.f.headY - 1 ? 10 : y >= this.f.waistH ? 9 : 0;
    if (c <= 2) {
      const side = c === 1 ? 1 : -1;
      return (side > 0 ? 1 : 3) + (this.armS(side, x, y, z) >= this.f.upperArm ? 1 : 0);
    }
    return (c === 3 ? 5 : 7) + (y < this.f.kneeH ? 1 : 0);
  }

  /** Smooth skin weights for a surface vertex: up to 3 bones, blended across the joints. */
  skin(x: number, y: number, z: number): [number[], number[]] {
    const c = this.chainAt(x, y, z);
    const s = c === 1 || c === 2 ? this.armS(c === 1 ? 1 : -1, x, y, z) : 0;
    const bones = [0, 0, 0], w = [0, 0, 0];
    chainWeights(this.f, c, y, s, bones, w);
    return [bones, w];
  }

  grad(x: number, y: number, z: number, out: Float64Array) {
    const e = 0.05;
    out[0] = (this.eval(x + e, y, z) - this.eval(x - e, y, z)) / (2 * e);
    out[1] = (this.eval(x, y + e, z) - this.eval(x, y - e, z)) / (2 * e);
    out[2] = (this.eval(x, y, z + e) - this.eval(x, y, z - e)) / (2 * e);
  }

  /**
   * Tape reading around a limb section: rays from the centre c in the plane spanned by e1, e2 (unit vectors) out to the
   * surface. With clipX, rays stop at the body's centre line x = 0 (where thighs touch, the tape runs between them).
   */
  tapeAround(c: number[], e1: number[], e2: number[], maxR: number, clipX = false): number {
    const pts: [number, number][] = [];
    for (let i = 0; i < 144; i++) {
      const th = (i / 144) * TAU, ct = Math.cos(th), st = Math.sin(th);
      const dx = e1[0] * ct + e2[0] * st, dy = e1[1] * ct + e2[1] * st, dz = e1[2] * ct + e2[2] * st;
      let lim = maxR;
      if (clipX && Math.abs(dx) > 1e-9 && (0 - c[0]) / dx > 0) lim = Math.min(lim, (0 - c[0]) / dx);
      let lo = 0, hi = 0;
      for (let r = 0.25; r <= lim + 1e-9; r += 0.25) {
        if (this.eval(c[0] + dx * r, c[1] + dy * r, c[2] + dz * r) > 0) { hi = r; break; }
        lo = r;
      }
      let r = lim;
      if (hi) {
        for (let it = 0; it < 18; it++) {
          const mid = (lo + hi) / 2;
          if (this.eval(c[0] + dx * mid, c[1] + dy * mid, c[2] + dz * mid) > 0) hi = mid; else lo = mid;
        }
        r = (lo + hi) / 2;
      }
      pts.push([ct * r, st * r]);
    }
    return hullLength(pts);
  }

  /** Tape around one leg at height h (side +1 = +x). */
  legGirth(h: number, side: number) {
    const r = this.f.legAt(h) * 2;
    return this.tapeAround([side * this.f.legX, h, 0], [1, 0, 0], [0, 0, 1], r, true);
  }

  /** Point on the arm axis at distance s below the shoulder joint, and the plane across the arm there. */
  armSection(s: number, side: number) {
    const f = this.f, ang = side * f.armAngle;
    const c = [side * f.shoulderJoint.x + Math.sin(ang) * s, f.shoulderJoint.y - Math.cos(ang) * s, 0];
    return { c, e1: [Math.cos(ang), Math.sin(ang), 0], e2: [0, 0, 1] };
  }

  /** Tape around the arm at distance s below the shoulder joint, square to the arm. */
  armGirth(s: number, side: number) {
    const { c, e1, e2 } = this.armSection(s, side);
    return this.tapeAround(c, e1, e2, this.f.armAt(s) * 1.8);
  }

  /** Tape round the torso at height h, under the arms (they are left out, as when a tailor lifts them). */
  torsoGirth(h: number): number {
    this.noArms = true;
    try { return this.girthAt(h); } finally { this.noArms = false; }
  }

  /** Tape round the neck at height h, under the jaw (the head is left out). */
  neckGirth(h: number): number {
    this.noHead = true;
    try { return this.girthAt(h, 0, this.f.neckRing(h).cz ?? 0, 12); } finally { this.noHead = false; }
  }

  /** Tape reading around the body at height h (convex hull of the surface section), from a centre point. */
  girthAt(h: number, cx = 0, cz = 0, maxR = 30): number {
    const pts: [number, number][] = [];
    for (let i = 0; i < 180; i++) {
      const th = (i / 180) * TAU;
      const dx = Math.cos(th), dz = Math.sin(th);
      // march out to the first sign change, then bisect
      let lo = 0, hi = 0;
      for (let r = 0.5; r <= maxR; r += 0.5) {
        if (this.eval(cx + dx * r, h, cz + dz * r) > 0) { hi = r; break; }
        lo = r;
      }
      if (!hi) continue;
      for (let it = 0; it < 22; it++) {
        const mid = (lo + hi) / 2;
        if (this.eval(cx + dx * mid, h, cz + dz * mid) > 0) hi = mid; else lo = mid;
      }
      const r = (lo + hi) / 2;
      pts.push([dx * r, dz * r]);
    }
    return hullLength(pts);
  }
}

const smooth = (a: number, b: number, v: number) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
/**
 * Skin weights of a point on a chain (0 torso, 1 / 2 arm +x / -x, 3 / 4 leg +x / -x): 3 bones and weights.
 * y is the height, s the distance down the arm from the shoulder joint (arms only). Shared by the body mesh
 * (BodyField.skin) and the posed collider, so the cloth collides with exactly the surface that is drawn.
 */
export function chainWeights(f: BodyFrame, c: number, y: number, s: number, bones: number[] | Uint8Array, w: number[] | Float64Array) {
  const sm = smooth;
  if (c === 0) {
    // the spine bends over the lumbar region, the head turns over the upper neck
    const chest = sm(f.waistH - 0.04 * f.H, f.waistH + 0.05 * f.H, y), head = sm(f.neckH + 0.004 * f.H, f.headY + 0.01 * f.H, y);
    bones[0] = 0; bones[1] = 9; bones[2] = 10;
    w[0] = 1 - chest; w[1] = chest * (1 - head); w[2] = chest * head;
    return;
  }
  if (c <= 2) {
    const up = c === 1 ? 1 : 3;
    const root = sm(-f.armDome - 1, 4, s), fore = sm(f.upperArm - 3, f.upperArm + 3, s);
    bones[0] = 9; bones[1] = up; bones[2] = up + 1;
    w[0] = 1 - root; w[1] = root * (1 - fore); w[2] = root * fore;
    return;
  }
  const th = c === 3 ? 5 : 7;
  const root = sm(f.hipJointH + 4, f.crotchH - 3, y), shin = sm(f.kneeH + 3, f.kneeH - 3, y);
  bones[0] = 0; bones[1] = th; bones[2] = th + 1;
  w[0] = 1 - root; w[1] = root * (1 - shin); w[2] = root * shin;
}

/** Landmark girths of a body (cm): the torso marks bottom to top, the leg marks ankle to thigh, the arm marks. */
export function bodyMarks(body: Body) {
  const f = bodyFrame(body), g = limbGirths(body);
  return {
    torso: [[f.hipH, body.hips], [f.highHipH, g.highHip], [f.waistH, body.waist], [f.underbustH, g.underbust], [f.chestH, body.chest]] as [number, number][],
    leg: [[f.ankleTapeH, g.ankle], [f.calfH, g.calf], [f.kneeH, g.knee], [f.thighH, g.thigh]] as [number, number][],
    arm: [[f.bicepS, g.bicep], [f.armSeg, g.wrist]] as [number, number][],
    neck: body.neck,
    head: g.head,
  };
}

/** Build a field whose surface tape-measures exactly to the body's girths. */
export function calibratedField(body: Body): BodyField {
  const f = bodyFrame(body);
  const M = bodyMarks(body);
  let cal: Calibration = { torso: M.torso.map(([h]) => [h, 1]), neck: 1, head: 1, leg: M.leg.map(([h]) => [h, 1]), arm: M.arm.map(([s]) => [s, 1]) };
  let field = new BodyField(body, cal);
  for (let it = 0; it < 4; it++) {
    cal = {
      torso: cal.torso.map(([h, s], i) => [h, s * (M.torso[i][1] / field.torsoGirth(h))]),
      neck: cal.neck * (body.neck / field.neckGirth(f.neckMeasureH)),
      head: (cal.head ?? 1) * (M.head / field.girthAt(f.headBandH, 0, f.headCz, 16)),
      leg: cal.leg!.map(([h, s], i) => [h, s * (M.leg[i][1] / field.legGirth(h, 1))]),
      arm: cal.arm!.map(([v, s], i) => [v, s * (M.arm[i][1] / field.armGirth(v, 1))]),
    };
    field = new BodyField(body, cal);
  }
  return field;
}
