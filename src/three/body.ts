// Parametric human driven by tailor measurements (all cm). Y is up, the body faces +Z.
// Cross sections are ellipses shaped by anatomical "bumps" (pecs, shoulder blades, glutes, calves...).
// Ring angle convention: 0 = +X (body's left side on screen right), PI/2 = front (+Z), 3PI/2 = back.

import { estimateDetail, type MainEstimated } from '../data/bodyEstimate';

export interface Body {
  /** body shape preset; female shaping uses chest as the bust measurement */
  sex?: 'male' | 'female';
  height: number;
  chest: number;
  waist: number;
  hips: number;
  shoulder: number;
  arm: number;
  inseam: number;
  neck: number;
  /** main measurements above that are estimates from height, chest, waist and hips (not typed); absent = all typed */
  est?: MainEstimated[];
  // optional: when left empty they are estimated from the main measurements (src/data/bodyEstimate.ts)
  thigh?: number;
  knee?: number;
  calf?: number;
  bicep?: number;
  wrist?: number;
  ankle?: number;
  head?: number; // head circumference at the hat band (just above the brow and ears)
  underbust?: number;
  highHip?: number;
  /** degrees the shoulder line falls from the side of the neck to the shoulder point */
  shoulderSlope?: number;
  /** nape (base of the neck at the back) to the natural waist */
  backLength?: number;
}

/** Every detail measurement: typed, or estimated from the main measurements. */
export function limbGirths(b: Body) {
  const e = estimateDetail(b);
  return {
    thigh: b.thigh ?? e.thigh,
    knee: b.knee ?? e.knee,
    calf: b.calf ?? e.calf,
    bicep: b.bicep ?? e.bicep,
    wrist: b.wrist ?? e.wrist,
    ankle: b.ankle ?? e.ankle,
    head: b.head ?? e.head,
    underbust: b.underbust ?? e.underbust,
    highHip: b.highHip ?? e.highHip,
    shoulderSlope: b.shoulderSlope ?? e.shoulderSlope,
    backLength: b.backLength ?? e.backLength,
  };
}

export const DEFAULT_BODY: Body = { height: 175, chest: 100, waist: 84, hips: 100, shoulder: 46, arm: 62, inseam: 80, neck: 39 };
/** Preset fit models: shoulder, arm, inseam and neck are the estimates from height, chest, waist and hips (marked so). */
export const MALE_BODY: Body = { ...DEFAULT_BODY, sex: 'male', est: ['shoulder', 'arm', 'inseam', 'neck'] };
/** Preset female fit model (chest = bust). */
export const FEMALE_BODY: Body = { sex: 'female', height: 165, chest: 90, waist: 70, hips: 98, shoulder: 39, arm: 57, inseam: 76, neck: 33, est: ['shoulder', 'arm', 'inseam', 'neck'] };

export interface BodyFieldInfo { key: keyof Body; label: string; min: number; max: number; advanced?: boolean; deg?: boolean; sex?: 'female' }
export const BODY_FIELDS: BodyFieldInfo[] = [
  { key: 'height', label: 'Height', min: 140, max: 210 },
  { key: 'chest', label: 'Chest', min: 70, max: 150 },
  { key: 'waist', label: 'Waist', min: 55, max: 150 },
  { key: 'hips', label: 'Hips', min: 70, max: 150 },
  { key: 'shoulder', label: 'Shoulder width', min: 34, max: 60 },
  { key: 'arm', label: 'Arm length', min: 45, max: 80 },
  { key: 'inseam', label: 'Inseam', min: 60, max: 100 },
  { key: 'neck', label: 'Neck', min: 30, max: 50 },
  { key: 'shoulderSlope', label: 'Shoulder slope', min: 10, max: 30, advanced: true, deg: true },
  { key: 'backLength', label: 'Back length (nape to waist)', min: 32, max: 56, advanced: true },
  { key: 'underbust', label: 'Underbust', min: 60, max: 130, advanced: true, sex: 'female' },
  { key: 'highHip', label: 'High hip', min: 60, max: 150, advanced: true },
  { key: 'thigh', label: 'Thigh', min: 40, max: 85, advanced: true },
  { key: 'knee', label: 'Knee', min: 28, max: 55, advanced: true },
  { key: 'calf', label: 'Calf', min: 28, max: 55, advanced: true },
  { key: 'ankle', label: 'Ankle', min: 17, max: 32, advanced: true },
  { key: 'bicep', label: 'Bicep', min: 22, max: 50, advanced: true },
  { key: 'wrist', label: 'Wrist', min: 13, max: 22, advanced: true },
  { key: 'head', label: 'Head', min: 48, max: 66, advanced: true },
];

export const SKIN_TONES = [
  { name: 'Mannequin', hex: '#d9dce2' },
  { name: 'Light', hex: '#f0d2bd' },
  { name: 'Medium', hex: '#d4a483' },
  { name: 'Tan', hex: '#b5805b' },
  { name: 'Deep', hex: '#7d5238' },
  { name: 'Dark', hex: '#4e3325' },
];

export interface Ell {
  a: number; // half width (x)
  b: number; // half depth (z)
}

export type Shape = (theta: number) => number;

const TAU = Math.PI * 2;
const F = Math.PI / 2; // front
const B = (3 * Math.PI) / 2; // back

const g = (x: number, mu: number, s: number) => Math.exp(-0.5 * ((x - mu) / s) ** 2);
const angDiff = (a: number, b: number) => {
  let d = (a - b) % TAU;
  if (d > Math.PI) d -= TAU;
  if (d < -Math.PI) d += TAU;
  return d;
};
const ga = (th: number, mu: number, s: number) => Math.exp(-0.5 * (angDiff(th, mu) / s) ** 2);

export function maxOf(shape: Shape): number {
  let m = 0;
  for (let i = 0; i < 48; i++) m = Math.max(m, shape((i / 48) * TAU));
  return m;
}

/** Measured perimeter of a shaped ellipse ring (what a tape measure would read). */
export function perimeter(a: number, b: number, shape?: Shape, n = 160): number {
  let P = 0, px = 0, pz = 0;
  for (let i = 0; i <= n; i++) {
    const th = (i / n) * TAU;
    const m = shape ? shape(th) : 1;
    const x = a * m * Math.cos(th), z = b * m * Math.sin(th);
    if (i) P += Math.hypot(x - px, z - pz);
    px = x; pz = z;
  }
  return P;
}

/** A body cross section whose shaped perimeter equals C exactly. */
export interface BRing {
  a: number;
  b: number;
  shape: Shape;
  C: number;
  cz?: number;
}

/** What a tape measure reads around a shaped ring: it bridges hollows, so this is the convex hull perimeter. */
export function tapePerimeter(a: number, b: number, shape?: Shape, n = 180): number {
  const pts: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    const th = (i / n) * TAU;
    const m = shape ? shape(th) : 1;
    pts.push([a * m * Math.cos(th), b * m * Math.sin(th)]);
  }
  return hullLength(pts);
}

/** Perimeter of the convex hull of 2D points (monotone chain). */
export function hullLength(pts: [number, number][]): number {
  if (pts.length < 3) return 0;
  const p = [...pts].sort((u, v) => u[0] - v[0] || u[1] - v[1]);
  const cross = (o: number[], a: number[], b: number[]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: [number, number][] = [], upper: [number, number][] = [];
  for (const q of p) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop();
    lower.push(q);
  }
  for (let i = p.length - 1; i >= 0; i--) {
    const q = p[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop();
    upper.push(q);
  }
  const h = lower.slice(0, -1).concat(upper.slice(0, -1));
  let L = 0;
  for (let i = 0; i < h.length; i++) {
    const a = h[i], b = h[(i + 1) % h.length];
    L += Math.hypot(a[0] - b[0], a[1] - b[1]);
  }
  return L;
}

/** A body cross section scaled so a tape around it reads exactly C. */
export function normRing(a: number, b: number, shape: Shape, C: number): BRing {
  const s = C / tapePerimeter(a, b, shape);
  return { a: a * s, b: b * s, shape, C };
}

/** Ellipse half-axes from a circumference and a depth/width ratio (Ramanujan approximation). */
export function ellipseFromCirc(C: number, k: number): Ell {
  const f = 3 * (1 + k) - Math.sqrt((3 + k) * (1 + 3 * k));
  const a = C / (Math.PI * f);
  return { a, b: a * k };
}

export function ellipseCirc(e: Ell): number {
  const { a, b } = e;
  return Math.PI * (3 * (a + b) - Math.sqrt((3 * a + b) * (a + 3 * b)));
}

/** Smooth (C1) interpolation through keyframes sorted by key ascending: cubic Hermite with tangents from the
 * neighbouring keys, scaled to each segment's length (uneven key spacing leaves no kinks, so no shading bands). */
export function makeCurve(keys: { k: number; v: number[] }[], floor = 0.2) {
  const n = keys.length;
  const tan = keys.map((_, i) => keys[0].v.map((__, j) => {
    if (i === 0 || i === n - 1) return 0;
    const a = keys[i - 1], c = keys[i + 1];
    const dl = (keys[i].v[j] - a.v[j]) / (keys[i].k - a.k), dr = (c.v[j] - keys[i].v[j]) / (c.k - keys[i].k);
    // harmonic-style limiter keeps the curve from overshooting next to a sharp change
    return dl * dr <= 0 ? 0 : (2 * dl * dr) / (dl + dr);
  }));
  return (k: number): number[] => {
    if (k <= keys[0].k) return keys[0].v;
    const last = keys[n - 1];
    if (k >= last.k) return last.v;
    let i = 0;
    while (keys[i + 1].k < k) i++;
    const k1 = keys[i], k2 = keys[i + 1], w = k2.k - k1.k;
    const t = (k - k1.k) / w, t2 = t * t, t3 = t2 * t;
    const h00 = 2 * t3 - 3 * t2 + 1, h10 = t3 - 2 * t2 + t, h01 = -2 * t3 + 3 * t2, h11 = t3 - t2;
    return k1.v.map((_, j) => Math.max(floor, h00 * k1.v[j] + h10 * w * tan[i][j] + h01 * k2.v[j] + h11 * w * tan[i + 1][j]));
  };
}

export interface BodyFrame {
  b: Body;
  H: number;
  /** side neck point height (high point shoulder): where the shoulder line meets the neck */
  neckH: number;
  /** shoulder point (acromion) height */
  shoulderH: number;
  chestH: number;
  waistH: number;
  hipH: number;
  crotchH: number;
  hipJointH: number;
  kneeH: number;
  ankleH: number;
  torsoBottom: number;
  torsoTop: number;
  torsoAt: (h: number) => Ell;
  torsoShape: (h: number, cloth?: boolean) => Shape;
  legAt: (h: number) => number;
  legShape: (h: number, side: number) => Shape;
  legMaxAt: (h: number) => number;
  armAt: (s: number) => number;
  armShape: (s: number, side: number) => Shape;
  armMaxAt: (s: number) => number;
  armFlat: (s: number) => [number, number];
  torsoRing: (h: number) => BRing;
  legRing: (h: number, side: number) => BRing;
  armRing: (s: number, side: number) => BRing;
  neckRing: (h: number) => BRing;
  neckMeasureH: number;
  neckTop: number;
  acromion: { x: number; y: number };
  acromionS: number;
  wrist: { x: number; y: number };
  armSeg: number;
  legX: number;
  shoulderJoint: { x: number; y: number };
  armAngle: number;
  armholeDepth: number;
  armDome: number;
  upperArm: number;
  foreArm: number;
  footLen: number;
  headH: number;
  /** bottom of the head (chin level) */
  headY: number;
  /** height where a hat band sits and the head circumference is taped (just above the brow and the ears) */
  headBandH: number;
  /** centre of the head section at the band (z), and its depth / width ratio */
  headCz: number;
  headK: number;
  wristR: number;
  kneeR: number;
  ankleR: number;
  /** half width of the neck at the side neck point (x of the high point shoulder) */
  snpX: number;
  /** shoulder slope (radians), side neck point down to the shoulder point */
  slope: number;
  /** nape (base of the neck at the back) height: back length runs from here to the waist */
  napeH: number;
  underbustH: number;
  highHipH: number;
  /** landmark heights where the leg girths are taped */
  thighH: number;
  calfH: number;
  ankleTapeH: number;
  /** distance down the arm from the shoulder joint where the bicep is taped */
  bicepS: number;
}

/** Hat band height as a fraction of the head (chin = 0, crown = 1). */
export const HEAD_BAND_T = 0.645;

const smoothstep = (a: number, b: number, v: number) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };

const frameCache = new Map<string, BodyFrame>();

export function bodyFrame(b: Body): BodyFrame {
  const key = JSON.stringify(b);
  const hit = frameCache.get(key);
  if (hit) return hit;
  // the waist sits a back length (taped down the curve of the back) below the nape: solve its height
  const BL = limbGirths(b).backLength;
  let f = frameAt(b);
  for (let it = 0; it < 3; it++) {
    const err = BL - backTape(f);
    if (Math.abs(err) < 0.05) break;
    f = frameAt(b, f.waistH - err);
  }
  if (frameCache.size > 64) frameCache.clear();
  frameCache.set(key, f);
  return f;
}

/** Tape down the centre back from the waist to the nape (over the back, bridging the spine groove). */
export function backTape(f: BodyFrame): number {
  let L = 0, py = 0, pz = 0;
  const n = Math.max(8, Math.round((f.napeH - f.waistH) / 2));
  for (let i = 0; i <= n; i++) {
    const h = f.waistH + ((f.napeH - f.waistH) * i) / n;
    const r = f.torsoRing(h), sh = f.torsoShape(h, true);
    let z = (r.cz ?? 0) - r.b * sh(B);
    if (h > f.neckH - 4) { const nr = f.neckRing(h); z = Math.min(z, (nr.cz ?? 0) - nr.b * nr.shape(B)); }
    if (i) L += Math.hypot(h - py, z - pz);
    py = h; pz = z;
  }
  return L;
}

function frameAt(b: Body, waistAt?: number): BodyFrame {
  const H = b.height;
  // female fit model: chest is the bust (taped over the apex), shaped with breasts, a defined waist and fuller hips
  const fem = b.sex === 'female';
  const lg = limbGirths(b);

  // ---------------- landmarks ----------------
  // shoulder point (acromion) and the shoulder line: it falls at the shoulder slope from the side of the neck
  const shoulderH = 0.81 * H;
  const acromion = { x: b.shoulder / 2, y: shoulderH };
  const neckBaseC = b.neck * 1.18;
  const neck0 = ellipseFromCirc(neckBaseC, 0.9);
  const snpX = Math.min(neck0.a, acromion.x - 6);
  const slope = (Math.max(5, Math.min(35, lg.shoulderSlope)) * Math.PI) / 180;
  const run = acromion.x - snpX;
  const drop = Math.tan(slope) * run;
  const neckH = shoulderH + drop;
  const napeH = neckH + 0.01 * H;
  const crotchH = Math.min(b.inseam, 0.5 * H);
  // the natural waist sits a back length below the nape
  // (a tape down the back follows its curve, about 2 % longer than the straight drop)
  const waistH = Math.max(crotchH + 0.1 * H, Math.min(shoulderH - 0.14 * H, waistAt ?? napeH - lg.backLength / 1.025));
  const hipH = Math.max(crotchH + 0.03 * H, Math.min(0.52 * H, waistH - 0.085 * H));
  const highHipH = hipH + 0.55 * (waistH - hipH);
  const chestH = Math.min(shoulderH - 0.075 * H, Math.max(0.72 * H, waistH + 0.08 * H));
  const underbustH = chestH - (fem ? 0.05 : 0.045) * H;
  const hipJointH = crotchH + 0.05 * H;
  const kneeH = Math.min(0.285 * H, crotchH - 15);
  const ankleH = 0.045 * H;
  // the head keeps its size and place (hats are drafted to it); the neck shows between the shoulder line and the chin
  const headY = Math.max(0.858 * H, neckH + 0.012 * H);
  const headH = H - headY;

  // ---------------- torso ----------------
  const chest = fem ? ellipseFromCirc(b.chest, 0.54) : ellipseFromCirc(b.chest, 0.68);
  const upperChest = ellipseFromCirc(lg.underbust + (b.chest - lg.underbust) * 0.5, 0.58); // female only
  // female: the underbust is the rib cage under the breasts, much smaller than the bust
  const under = fem ? ellipseFromCirc(lg.underbust, 0.66) : ellipseFromCirc(lg.underbust, 0.7);
  const waist = ellipseFromCirc(b.waist, 0.72);
  const highHip = ellipseFromCirc(lg.highHip, fem ? 0.72 : 0.74);
  const hip = fem ? ellipseFromCirc(b.hips, 0.72) : ellipseFromCirc(b.hips, 0.76);
  const seat = fem ? ellipseFromCirc(b.hips * 0.985, 0.76) : ellipseFromCirc(b.hips * 0.97, 0.78);
  const crotch = ellipseFromCirc(b.hips * 0.86, 0.8);
  const ax = acromion.x;
  const thighRv = limbGirths(b).thigh / TAU;
  const legXv = hip.a * 0.46;
  // upper body depth at the shoulder line (chest to shoulder blades); the shoulder line itself is a slope
  const topB = (fem ? upperChest.b * 1.05 : chest.b) * 0.72;
  const trapAt = (t: number) => ({ k: shoulderH + t * drop, v: [ax - t * run, topB + (neck0.b * 1.02 - topB) * t] });
  const armpitH = chestH + (fem ? 0.5 : 0.35) * (shoulderH - chestH);
  const upA = fem ? Math.max(upperChest.a, chest.a * 0.94) : chest.a;

  // the torso ends at the crotch (inseam height); below it only the legs carry on
  const torsoBottom = crotchH + 0.3; // (the blend into the legs fills the last few millimetres)
  const torsoTop = neckH;
  const torso = makeCurve([
    // below the seat the torso narrows front to back into the tops of the thighs (no ledge over them)
    { k: torsoBottom - 6, v: [crotch.a * 0.3, crotch.b * 0.25] },
    { k: torsoBottom, v: [crotch.a * 0.4, thighRv * 0.5] },
    { k: crotchH + 0.25 * (hipH - crotchH), v: [Math.max(seat.a * 0.94, (legXv + thighRv) * 0.97), Math.min(crotch.b, thighRv * 0.95 + (seat.b - thighRv * 0.95) * 0.3)] },
    { k: (hipH + crotchH) / 2, v: [seat.a, seat.b] },
    { k: hipH, v: [hip.a, hip.b] },
    { k: highHipH, v: [highHip.a, highHip.b] },
    { k: waistH, v: [waist.a, waist.b] },
    { k: underbustH, v: [under.a, under.b] },
    { k: chestH, v: [chest.a, chest.b] },
    ...(fem ? [{ k: chestH + 0.55 * (armpitH - chestH), v: [upperChest.a, upperChest.b] }] : []),
    { k: armpitH, v: [Math.max(upA, fem ? 0 : chest.a), (fem ? upperChest.b : chest.b) * 0.97] },
    { k: shoulderH - 4.5, v: [Math.max(upA, ax - 3.6), topB / 0.72 * 0.9] },
    { k: shoulderH - 2, v: [Math.max(upA, ax - 1.1), topB / 0.72 * 0.82] },
    // the shoulder line ends at the shoulder point itself
    { k: shoulderH, v: [ax - (fem ? 1.1 : 0.4 + 0.35 * Math.max(0, lg.bicep / TAU * 1.2 - 5.5)), topB] },
    trapAt(0.25), trapAt(0.5), trapAt(0.75),
    { k: neckH, v: [snpX, neck0.b * 1.02] },
    // behind the neck the trapezius carries on up into the nape
    { k: neckH + 1.2, v: [snpX * 0.76, neck0.b * 0.92] },
    { k: neckH + 2.6, v: [snpX * 0.52, neck0.b * 0.75] },
    { k: neckH + 4, v: [snpX * 0.36, neck0.b * 0.5] },
  ]);
  // above the shoulder line the mass of the trapezius sits behind the neck
  const trapT = (h: number) => smoothstep(shoulderH - 3.5, neckH, h);
  const torsoAt = (h: number): Ell => {
    const [a, bb] = torso(h);
    return { a, b: bb };
  };

  const pecAmp = 0.085 + 0.14 * Math.max(0, b.chest / b.waist - 1.08);
  const gluteAmp = 0.07 + 0.18 * Math.max(0, b.hips / b.waist - 1.08);
  // breasts: two rounded mounds whose apex sits on the bust line; the lower pole ends at the underbust fold
  const bustAmp = 0.4 + 1.2 * Math.max(0, Math.min(0.6, b.chest / lg.underbust - 1));
  const bustAt = (h: number) => {
    const d = h - chestH;
    return Math.exp(-0.5 * (d / ((d < 0 ? 0.021 : 0.026) * H)) ** 2);
  };
  // shared by both shapes: the neck and shoulder region, the spine and the back
  const upper = (h: number, cloth: boolean, k: number) => {
    const t = trapT(h);
    const wNotch = 0.3 * t; // the front of the shoulder line drops away behind the collar bones into the neck
    const wTrap = (0.05 + 0.04 * k) * t; // trapezius: the back of the slope from the neck to the shoulder
    const wClav = (0.02 + 0.015 * k) * g(h, shoulderH - 0.01 * H, 0.012 * H); // collar bones
    const wFoss = 0.02 * g(h, shoulderH - 0.022 * H, 0.01 * H); // hollow under the collar bones
    const wScap = (0.035 + 0.02 * k) * g(h, chestH + 0.03 * H, 0.032 * H); // shoulder blades
    const wSpine = (0.03 + 0.008 * k) * g(h, waistH + 0.06 * H, 0.1 * H); // groove down the spine between the back muscles
    const wErect = (0.02 + 0.015 * k) * g(h, waistH + 0.01 * H, 0.05 * H); // the long back muscles either side of it
    const wLat = (0.02 + 0.035 * k) * g(h, chestH - 0.025 * H, 0.04 * H); // lats: the V of the back under the arms
    return (th: number) => {
      let m = 0;
      m -= wNotch * ga(th, F, 0.55);
      m += wTrap * ga(th, B, 0.85);
      m += wClav * (ga(th, F - 0.8, 0.35) + ga(th, F + 0.8, 0.35));
      m -= wFoss * (ga(th, F - 0.95, 0.22) + ga(th, F + 0.95, 0.22));
      m += wScap * (ga(th, B - 0.62, 0.42) + ga(th, B + 0.62, 0.42));
      m += wLat * (ga(th, B - 1.05, 0.38) + ga(th, B + 1.05, 0.38));
      m += wErect * (ga(th, B - 0.22, 0.14) + ga(th, B + 0.22, 0.14));
      if (!cloth) m -= wSpine * ga(th, B, 0.1);
      return m;
    };
  };
  const femShape = (h: number, cloth: boolean): Shape => {
    const wBust = bustAmp * bustAt(h);
    const wGlute = gluteAmp * g(h, (hipH + crotchH) / 2 - 0.002 * H, 0.036 * H);
    const wHip = 0.04 * g(h, hipH + 0.005 * H, 0.04 * H); // trochanter width over the hips
    const wCleft = 0.06 * g(h, crotchH + 0.025 * H, 0.03 * H);
    const wBelly = 0.025 * g(h, (waistH + hipH) / 2, 0.04 * H); // soft lower belly
    const wObl = 0.015 * g(h, highHipH + 0.01 * H, 0.03 * H);
    const up = upper(h, cloth, 0);
    return (th) => {
      let m = 1 + up(th);
      m += wBust * (ga(th, F - 0.44, 0.27) + ga(th, F + 0.44, 0.27));
      m += wGlute * (ga(th, B - 0.5, 0.45) + ga(th, B + 0.5, 0.45));
      m += wHip * (ga(th, 0, 0.45) + ga(th, Math.PI, 0.45));
      m += wBelly * ga(th, F, 0.55);
      m += wObl * (ga(th, 0.35, 0.4) + ga(th, Math.PI - 0.35, 0.4));
      if (!cloth) m -= wCleft * ga(th, B, 0.09);
      return m;
    };
  };
  const torsoShape = (h: number, cloth = false): Shape => {
    if (fem) return femShape(h, cloth);
    const wPec = pecAmp * g(h, chestH - 0.012 * H, 0.026 * H);
    const wPecLow = 0.035 * g(h, chestH - 0.028 * H, 0.009 * H); // the lower edge of the chest muscles
    const wStern = 0.02 * g(h, chestH - 0.01 * H, 0.04 * H);
    const wGlute = gluteAmp * g(h, (hipH + crotchH) / 2 - 0.004 * H, 0.032 * H);
    const wCleft = 0.06 * g(h, crotchH + 0.025 * H, 0.03 * H);
    const wAbs = 0.024 * g(h, waistH - 0.02 * H, 0.045 * H); // soft abdominals
    const wAlba = 0.008 * g(h, waistH + 0.02 * H, 0.05 * H); // the line down the middle of them
    const wSerr = 0.012 * g(h, chestH - 0.04 * H, 0.025 * H); // serratus over the ribs under the arms
    const wObl = 0.022 * g(h, highHipH + 0.012 * H, 0.03 * H); // obliques just over the hip bones
    const up = upper(h, cloth, 1);
    return (th) => {
      let m = 1 + up(th);
      m += wPec * (ga(th, F - 0.5, 0.36) + ga(th, F + 0.5, 0.36));
      m += wPecLow * (ga(th, F - 0.55, 0.3) + ga(th, F + 0.55, 0.3));
      m += wGlute * (ga(th, B - 0.48, 0.42) + ga(th, B + 0.48, 0.42));
      m += wAbs * ga(th, F, 0.6);
      m += wSerr * (ga(th, F - 1.15, 0.2) + ga(th, F + 1.15, 0.2));
      m += wObl * (ga(th, 0.3, 0.45) + ga(th, Math.PI - 0.3, 0.45));
      if (!cloth) {
        m -= wStern * ga(th, F, 0.13);
        m -= wAlba * ga(th, F, 0.06);
        m -= wCleft * ga(th, B, 0.09);
      }
      return m;
    };
  };

  // ---------------- legs ----------------
  const thighR = lg.thigh / TAU;
  const kneeR = lg.knee / TAU;
  const calfR = lg.calf / TAU;
  const ankleR = lg.ankle / TAU;
  const thighH = crotchH - 2.5;
  const calfH = kneeH - 0.068 * H;
  const ankleTapeH = ankleH + 0.028 * H;
  const leg = makeCurve([
    { k: ankleH - 5, v: [ankleR * 0.98] },
    { k: ankleH, v: [ankleR * 1.04] },
    { k: ankleTapeH, v: [ankleR] },
    { k: ankleTapeH + 0.04 * H, v: [ankleR * 1.08 + (calfR - ankleR) * 0.15] },
    { k: calfH, v: [calfR * 0.92] },
    { k: kneeH - 0.02 * H, v: [kneeR * 0.98] },
    { k: kneeH, v: [kneeR * 0.98] },
    { k: kneeH + 0.06 * H, v: [kneeR * 0.98 + (thighR - kneeR) * 0.45] },
    { k: (kneeH + crotchH) / 2 + 0.03 * H, v: [thighR * 0.9] },
    { k: thighH, v: [thighR] },
    { k: crotchH, v: [thighR * 0.99] },
    // above the crotch the thigh tapers away inside the hips (the torso carries the outline)
    { k: crotchH + 4, v: [thighR * 0.9] },
    { k: crotchH + 7, v: [thighR * 0.74] },
    { k: hipJointH + 4, v: [thighR * 0.6] },
  ]);
  const legAt = (h: number) => leg(h)[0];
  // the top of the thigh flares out over the hip joint so its outer line carries on from the hips without a ledge
  const trochW = 0.02;
  const thighMid = (crotchH + kneeH) / 2;
  const legShape = (h: number, side: number): Shape => {
    const outer = side > 0 ? 0 : Math.PI;
    const inner = side > 0 ? Math.PI : 0;
    const toIn = side > 0 ? 1 : -1; // angle step from the front towards the inner leg
    const calfIn = side > 0 ? (5 * Math.PI) / 4 : (7 * Math.PI) / 4, calfOut = side > 0 ? (7 * Math.PI) / 4 : (5 * Math.PI) / 4;
    // female thigh: softer front, fuller outer and inner thigh
    const wQuad = (fem ? 0.03 : 0.06) * g(h, thighMid + 0.03 * H, 0.08 * H);
    const wVM = (fem ? 0.03 : 0.065) * g(h, kneeH + 0.04 * H, 0.022 * H); // the teardrop muscle above the inner knee
    const wHam = (fem ? 0.03 : 0.04) * g(h, thighMid + 0.02 * H, 0.08 * H); // hamstrings
    const wOut = (fem ? 0.05 : 0.03) * g(h, thighMid + (fem ? 0.05 : 0.02) * H, 0.1 * H);
    const wTroch = trochW * g(h, crotchH + 1, 3);
    const wAdd = (fem ? 0.065 : 0.05) * g(h, crotchH - 0.02 * H, 0.045 * H);
    const wCap = 0.09 * g(h, kneeH + 0.004 * H, 0.014 * H); // knee cap
    const wKneeSide = 0.05 * g(h, kneeH - 0.012 * H, 0.014 * H); // the knee narrows under the cap
    const wPop = 0.035 * g(h, kneeH, 0.02 * H); // hollow behind the knee
    const wCalf = (fem ? 0.11 : 0.15) * g(h, calfH, 0.045 * H);
    const wCalfIn = (fem ? 0.04 : 0.07) * g(h, calfH - 0.01 * H, 0.03 * H);
    const wVL = (fem ? 0.015 : 0.035) * g(h, thighMid + 0.01 * H, 0.06 * H); // outer quad // the inner head of the calf sits lower
    const wShin = 0.03 * g(h, (kneeH + ankleH) / 2, 0.06 * H);
    const wMall = 0.08 * g(h, ankleH + 0.004 * H, 0.01 * H);
    const wAch = 0.05 * g(h, ankleH + 0.02 * H, 0.03 * H);
    return (th) =>
      1 +
      wQuad * ga(th, F, 0.75) +
      wVM * ga(th, F + toIn * 0.9, 0.35) +
      wHam * ga(th, B, 0.7) +
      wOut * ga(th, outer, 0.8) +
      wTroch * (0.7 * ga(th, outer, 0.7) + 0.3 * ga(th, B + (side > 0 ? 0.6 : -0.6), 0.6)) +
      wAdd * ga(th, inner, 0.65) +
      wCap * ga(th, F, 0.42) -
      wKneeSide * (ga(th, outer, 0.5) + ga(th, inner, 0.5)) +
      wVL * ga(th, F - toIn * 0.8, 0.45) -
      wPop * ga(th, B, 0.5) +
      wCalf * (0.6 * ga(th, calfIn, 0.6) + 0.4 * ga(th, calfOut, 0.55)) +
      wCalfIn * ga(th, calfIn, 0.4) -
      wShin * ga(th, F, 0.5) +
      wMall * (ga(th, 0, 0.3) + ga(th, Math.PI, 0.3)) -
      wAch * (ga(th, B - 0.5, 0.25) + ga(th, B + 0.5, 0.25));
  };
  const legMaxAt = (h: number) => legAt(h) * Math.max(maxOf(legShape(h, 1)), 1);

  // ---------------- arms ----------------
  const bicep = lg.bicep / TAU;
  const R0 = bicep * (fem ? 1.14 : 1.2);
  // the head of the upper arm bone sits under the shoulder point; the deltoid rounds over it

  // relaxed A-pose: open the arms just enough that they clear the torso at the chest line (like a fitting stance)
  // (the torso's widest point at the chest line, muscles included, against the inside of the arm with its biceps)
  const shChest = torsoShape(chestH);
  let sideM = 1;
  for (let i = -6; i <= 6; i++) { const th = i * 0.1; sideM = Math.max(sideM, shChest(th), shChest(Math.PI + th)); }
  const chestSide = chest.a * sideM * 1.02;
  // a heavy chest pushes the shoulder joint (and the deltoid over it) out past the shoulder point, and down so the
  // shoulder still rounds off past the shoulder point
  const jx0 = acromion.x - 0.6 * R0, jx = Math.max(jx0, chestSide - 0.1 * R0);
  // its height: the round of the deltoid (about R0 plus the muscle) passes just under the shoulder point
  const Rd = R0 * (fem ? 1.08 : 1.1), ox = Math.min(Rd * 0.95, Math.abs(acromion.x - jx));
  const joint = { x: jx, y: shoulderH - (fem ? -0.9 : 0.35) - Math.sqrt(Rd * Rd - ox * ox) + 0.08 * (jx - jx0) };
  let armAngle = (20 * Math.PI) / 180;
  for (let deg = 20; deg <= 50; deg++) {
    armAngle = (deg * Math.PI) / 180;
    const sc = (joint.y - chestH) / Math.cos(armAngle);
    const inner = joint.x + sc * Math.sin(armAngle) - bicep * 1.2;
    if (inner >= chestSide + 2) break;
  }
  // a wide-open arm tips its shoulder end over, which lowers the deltoid's top: lift the joint to match
  joint.y += 0.2 * Math.max(0, (armAngle * 180) / Math.PI - 45);
  const u = { x: Math.sin(armAngle), y: -Math.cos(armAngle) }; // down the arm
  const d = { x: acromion.x - joint.x, y: acromion.y - joint.y };
  const du = d.x * u.x + d.y * u.y;
  const L = du + Math.sqrt(du * du - (d.x * d.x + d.y * d.y) + b.arm * b.arm); // joint to wrist along the arm
  const wrist = { x: joint.x + L * u.x, y: joint.y + L * u.y };
  const upperArm = 0.56 * L;
  const foreArm = L - upperArm;
  const wristR = lg.wrist / TAU;
  const bicepS = 0.45 * upperArm;
  const arm = makeCurve([
    { k: 0, v: [R0] },
    { k: bicepS, v: [bicep] },
    { k: upperArm - 0.03 * L, v: [bicep * 0.84] },
    { k: upperArm + 0.08 * L, v: [bicep * 0.86] },
    { k: L - 0.12 * L, v: [wristR * 1.12] },
    { k: L, v: [wristR] },
    { k: L + 3, v: [wristR * 0.95] },
  ]);
  // shoulder end of the arm is a rounded dome (the deltoid cap) instead of a cone
  const dome = R0 * 0.8;
  const armAt = (s: number) => (s < 0 ? R0 * Math.sqrt(Math.max(0.005, 1 - (s / dome) ** 2)) : arm(s)[0]);
  const armShape = (s: number, side: number): Shape => {
    const outer = side > 0 ? 0 : Math.PI;
    const of = side > 0 ? Math.PI / 4 : (3 * Math.PI) / 4;
    const wDelt = (fem ? 0.15 : 0.19) * g(s, 0.04 * L, 0.1 * L); // the outer head, round over the shoulder
    const wDeltFB = (fem ? 0.05 : 0.09) * g(s, 0.03 * L, 0.09 * L); // front and back heads
    const wDeltIns = 0.03 * g(s, 0.24 * L, 0.04 * L); // where it narrows into the arm
    const wBi = (fem ? 0.04 : 0.08) * g(s, 0.34 * L, 0.09 * L);
    const wTri = (fem ? 0.05 : 0.07) * g(s, 0.24 * L, 0.11 * L);
    const wElb = 0.08 * g(s, upperArm, 0.022 * L);
    const wFore = 0.09 * g(s, upperArm + 0.1 * L, 0.07 * L);
    return (th) =>
      1 + wDelt * ga(th, outer, 0.95) + wDeltFB * (ga(th, F, 0.6) + ga(th, B, 0.6)) - wDeltIns * ga(th, outer, 0.5) +
      wBi * ga(th, F, 0.6) + wTri * ga(th, B, 0.7) + wElb * ga(th, B, 0.35) + wFore * ga(th, of, 0.6);
  };
  const armMaxAt = (s: number) => armAt(s) * Math.max(maxOf(armShape(s, 1)), 1);
  /** forearm flattens toward the wrist: [x scale, z scale] */
  const armFlat = (s: number): [number, number] => {
    const t = Math.min(1, Math.max(0, (s - upperArm) / foreArm));
    return [1 - 0.2 * t, 1 + 0.16 * t];
  };

  const torsoRing = (h: number): BRing => {
    const e = torsoAt(h);
    const r = normRing(e.a, e.b, torsoShape(h), ellipseCirc(e));
    // above the shoulder line the trapezius sits behind the neck; round the seat the buttocks push the centre back
    const t = trapT(h), seatBack = (fem ? 1.4 : 1.1) * g(h, (hipH + crotchH) / 2, 0.035 * H);
    return { ...r, cz: -1.6 * t - seatBack };
  };
  // where the thighs meet they press flat against each other: the inner side never crosses the centre line
  const legX = hip.a * 0.46;
  const legRing = (h: number, side: number): BRing => {
    const r = legAt(h);
    const sh = legShape(h, side), lim = legX - 1.1; // a slit between the thighs that trouser legs can pass through
    const shape: Shape = (th) => {
      const m = sh(th), c = -side * Math.cos(th); // c > 0 towards the other leg
      if (c <= 0.05) return m;
      const cap = lim / (r * c);
      // smooth minimum of m and cap
      const k = 0.06, hh = Math.max(k - Math.abs(m - cap), 0) / k;
      return Math.min(m, cap) - hh * hh * k * 0.25;
    };
    return normRing(r, r, shape, TAU * r);
  };
  const armRing = (s: number, side: number): BRing => {
    const r = armAt(s);
    const [fx, fz] = armFlat(s);
    return normRing(r * fx, r * fz, armShape(s, side), ellipseCirc({ a: r * fx, b: r * fz }));
  };
  // neck: the tape reading at neckMeasureH (half way up the neck, under the larynx) equals the neck measurement
  const neckTop = neckH + 0.06 * H;
  const neckMeasureH = neckH + 0.022 * H; // (taped under the jaw: the head is left out of the tape)
  const neckRing = (h: number): BRing => {
    const t = Math.max(0, (h - neckH) / (neckTop - neckH));
    // the base flares into the shoulders below the tape line
    const flare = 0.18 * (1 - smoothstep(neckH - 3, neckMeasureH, h));
    const C = b.neck * (1 + flare - 0.05 * Math.max(0, t - (neckMeasureH - neckH) / (neckTop - neckH)));
    const e = ellipseFromCirc(C, 0.92 + flare * 0.2);
    // sternocleidomastoids: from behind the ears down to the top of the breast bone, a throat between them
    const tt = Math.min(1, Math.max(0, (h - neckH + 3) / (neckTop - neckH + 3)));
    const phi = 0.45 + 0.9 * tt;
    const wScm = 0.045 * (1 - flare / 0.18 * 0.6);
    const wAdam = fem ? 0 : 0.03 * g(h, neckMeasureH + 0.6, 1.2);
    const shape: Shape = (th) => 1 + wScm * (ga(th, F - phi, 0.28) + ga(th, F + phi, 0.28)) + wAdam * ga(th, F, 0.18) - 0.02 * ga(th, B, 0.5);
    return { ...normRing(e.a, e.b, shape, C), cz: 0.012 * H * t - 0.6 - flare * 2.5 };
  };

  return {
    torsoRing, legRing, armRing, neckRing, neckMeasureH, neckTop, acromion, acromionS: du, wrist, armSeg: L,
    b, H, neckH, shoulderH, chestH, waistH, hipH, crotchH, hipJointH, kneeH, ankleH, torsoBottom, torsoTop,
    torsoAt, torsoShape, legAt, legShape, legMaxAt, armAt, armShape, armMaxAt, armFlat,
    legX,
    shoulderJoint: joint,
    armAngle,
    armholeDepth: (shoulderH - chestH) * 0.85,
    armDome: dome,
    upperArm, foreArm,
    footLen: 0.152 * H,
    headH,
    headY,
    headBandH: headY + HEAD_BAND_T * headH,
    headCz: 0.016 * H - 0.0046 * headH,
    headK: 1.273,
    wristR, kneeR, ankleR,
    snpX, slope, napeH, underbustH, highHipH, thighH, calfH, ankleTapeH, bicepS,
  };
}

/** Rough "hull" around the hips and thighs below the crotch, used for long tops. */
export function hullAt(f: BodyFrame, h: number): Ell {
  const base = f.torsoAt(f.crotchH + 3.5);
  if (h >= f.crotchH + 3.5) return f.torsoAt(h);
  const t = Math.min(1, (f.torsoBottom - h) / 30);
  return { a: base.a * (1 - 0.04 * t), b: base.b * (1 - 0.04 * t) };
}
