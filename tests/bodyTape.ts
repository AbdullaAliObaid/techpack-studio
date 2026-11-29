// Tape measure of the rendered body: girths at every landmark and the lengths, taken on the calibrated surface the
// way a tailor would (a tape bridges hollows). Used by tests/accuracy.ts; run alone for a table:
//   npx tsx tests/bodyTape.ts
import { bodyFrame, limbGirths, DEFAULT_BODY, FEMALE_BODY, type Body } from '../src/three/body';
import { calibratedField, type BodyField } from '../src/three/bodyField';

export interface TapeRow { name: string; got: number; want: number; tol: number }

/** Highest surface point over (x, z in [-14, 14]) on the plane through x; NaN if none. */
export function topAt(field: BodyField, x: number, yHi: number, yLo: number) {
  for (let y = yHi; y >= yLo; y -= 0.05) {
    for (let z = -14; z <= 14; z += 0.25) if (field.eval(x, y, z) < 0) return y;
  }
  return NaN;
}

/** Length of the back profile at x = 0 between two heights, as a tape laid down the spine (it bridges the groove and small bumps: 2 cm steps). */
export function backProfile(field: BodyField, y0: number, y1: number) {
  const pts: [number, number][] = [];
  const n = Math.max(8, Math.round((y1 - y0) / 2));
  for (let i = 0; i <= n; i++) {
    const y = y0 + ((y1 - y0) * i) / n;
    let z = 0;
    for (const dx of [-1.2, 0, 1.2]) {
      let zz = 0;
      for (let q = 0; q > -30; q -= 0.05) { if (field.eval(dx, y, q) > 0) { zz = q; break; } }
      z = Math.min(z, zz);
    }
    pts.push([y, z]);
  }
  let L = 0;
  for (let i = 1; i < pts.length; i++) L += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  return L;
}

export function tapeBody(b: Body, field = calibratedField(b)): TapeRow[] {
  const f = bodyFrame(b), g = limbGirths(b);
  const rows: TapeRow[] = [];
  const add = (name: string, got: number, want: number, tol = 0.5) => rows.push({ name, got, want, tol });
  add('neck (under the jaw)', field.neckGirth(f.neckMeasureH), b.neck);
  add('chest / bust', field.torsoGirth(f.chestH), b.chest);
  add('underbust', field.torsoGirth(f.underbustH), g.underbust);
  add('waist', field.torsoGirth(f.waistH), b.waist);
  add('high hip', field.torsoGirth(f.highHipH), g.highHip);
  add('hips', field.torsoGirth(f.hipH), b.hips);
  add('head', field.girthAt(f.headBandH, 0, f.headCz, 16), g.head);
  for (const side of [1, -1]) {
    const s = side > 0 ? 'left' : 'right';
    add(`thigh ${s}`, field.legGirth(f.thighH, side), g.thigh);
    add(`knee ${s}`, field.legGirth(f.kneeH, side), g.knee);
    add(`calf ${s}`, field.legGirth(f.calfH, side), g.calf);
    add(`ankle ${s}`, field.legGirth(f.ankleTapeH, side), g.ankle);
    add(`bicep ${s}`, field.armGirth(f.bicepS, side), g.bicep);
    add(`wrist ${s}`, field.armGirth(f.armSeg, side), g.wrist);
  }
  // lengths
  add('height (crown)', topAt(field, 0, b.height + 2, b.height - 3), b.height);
  let crotch = Infinity;
  for (let z = -6; z <= 6; z += 0.5) for (let y = f.crotchH - 8; y <= f.crotchH + 4; y += 0.05) if (field.eval(0, y, z) < 0) { crotch = Math.min(crotch, y); break; }
  add('inseam (crotch to floor)', crotch, b.inseam);
  const ax = f.acromion.x;
  const yL = topAt(field, ax, f.shoulderH + 4, f.shoulderH - 6), yR = topAt(field, -ax, f.shoulderH + 4, f.shoulderH - 6);
  // (a landmark check, not a typed measurement: the round of the deltoid can rise a little over the bone)
  add('shoulder point height (left)', yL, f.shoulderH, 0.8);
  add('shoulder point height (right)', yR, f.shoulderH, 0.8);
  add('shoulder width, point to point', Math.hypot(2 * ax, yL - yR), b.shoulder);
  // the shoulder turns down into the arm past the shoulder point
  // past the point the shoulder rounds off over the deltoid: never higher than the point, never a cliff
  add('shoulder drop 2 cm past the point (cm)', f.shoulderH - topAt(field, ax + 2, f.shoulderH + 4, f.shoulderH - 8), 1.5, 2.5);
  // slope: straight line fit of the top of the shoulder between the neck and the shoulder point
  const run = ax - f.snpX, X: number[] = [], Y: number[] = [];
  for (let t = 0.3; t <= 0.85 + 1e-9; t += 0.05) { const x = f.snpX + t * run; X.push(x); Y.push(topAt(field, x, f.neckH + 4, f.shoulderH - 4)); }
  const mx = X.reduce((s, v) => s + v, 0) / X.length, my = Y.reduce((s, v) => s + v, 0) / Y.length;
  let sxy = 0, sxx = 0;
  for (let i = 0; i < X.length; i++) { sxy += (X[i] - mx) * (Y[i] - my); sxx += (X[i] - mx) ** 2; }
  add('shoulder slope (degrees)', (-Math.atan(sxy / sxx) * 180) / Math.PI, g.shoulderSlope, 1.5);
  add('arm (shoulder point to wrist)', Math.hypot(f.wrist.x - ax, f.wrist.y - yL), b.arm);
  add('back length (nape to waist, down the back)', backProfile(field, f.waistH, f.napeH), g.backLength);
  return rows;
}

/** Bodies the tape is checked on: the two fit models and four quite different builds, some details typed. */
export const TAPE_BODIES: [string, Body][] = [
  ['male', { ...DEFAULT_BODY, sex: 'male' }],
  ['female', FEMALE_BODY],
  ['tall slim', { sex: 'male', height: 196, chest: 92, waist: 76, hips: 94, shoulder: 47, arm: 70, inseam: 92, neck: 37, bicep: 27, thigh: 52 }],
  ['short heavy', { sex: 'male', height: 160, chest: 118, waist: 110, hips: 114, shoulder: 44, arm: 55, inseam: 70, neck: 44, calf: 42, backLength: 40 }],
  ['athletic broad shoulders', { sex: 'male', height: 183, chest: 112, waist: 80, hips: 98, shoulder: 52, arm: 64, inseam: 84, neck: 41, bicep: 38, shoulderSlope: 23, thigh: 60 }],
  ['curvy', { sex: 'female', height: 168, chest: 102, waist: 72, hips: 110, shoulder: 39, arm: 58, inseam: 77, neck: 34, underbust: 78, highHip: 96, shoulderSlope: 16 }],
];

if (process.argv[1]?.endsWith('bodyTape.ts')) {
  const list = TAPE_BODIES;
  for (const [n, b] of list) {
    const t0 = Date.now();
    const field = calibratedField(b);
    const ms = Date.now() - t0;
    console.log(`\n== ${n} (calibrated in ${ms} ms) ==`);
    for (const r of tapeBody(b, field)) console.log(`${Math.abs(r.got - r.want) <= r.tol ? 'ok  ' : 'FAIL'} ${r.name.padEnd(44)} got ${r.got.toFixed(2).padStart(7)} want ${r.want.toFixed(2).padStart(7)}`);
  }
}
