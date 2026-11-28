// Cleaning and fit of the secondary body measurement source (716 people, Africans and Asians, from "Intelligent
// Automatic Door System based on Supervised Learning", 2020; inches). The raw CSV is not committed; run with its path:
//   npx tsx tests/fixtures/bodyFit.ts /path/to/Body_Measurements.csv
// It is only used to cross-check the standard proportions in src/data/bodyEstimate.ts (ISO 8559 / ANSUR II style).
//
// Cleaning: adults (Age >= 18) with a gender, heights 147 to 200 cm, each measure kept when its ratio to height is
// within 3.5 MAD of that sex's median ratio. Chest, belly, waist and hips are bimodal in this file: most adult rows read
// like flat widths or half girths (10 to 22 in), a minority like full girths (28 to 45 in), so they are split by the
// value against height and only the girth-like rows are used for girth ratios.
//
// Result of the last run (2026-11-29): rows 716, adults with gender 242, plausible adult height 95.
// Fit y = a + b * height (cm), n kept rows, median ratio y / height; compared with the standard proportions used in
// src/data/bodyEstimate.ts:
//   ShoulderWidth      male n 59 a 62.1 b -0.093 ratio 0.281   female n 36 a 23.9 b 0.133 ratio 0.284
//     reads like a width over the deltoids (about 49 cm at 175), wider than the shoulder point to point width the
//     drafts use (0.26 x height at 175, 46 cm); not used, the standard stays.
//   ArmLength          male n 59 a -4.3 b 0.380 ratio 0.357   female n 36 a 2.3 b 0.337 ratio 0.339
//     agrees with the estimate (0.354 male, 0.345 female) within 1 cm.
//   HeadCircumference  male n 58 ratio 0.344, female n 35 ratio 0.356: 60 cm at 175, 3 cm over the standard 57; the head
//     is measured lower here (over the ears). Not used.
//   ShoulderToWaist    male ratio 0.361, female 0.338: much longer than a nape to waist back length (0.25 x height), so it
//     was taken from the shoulder top over the front or to a lower waist. Not used.
//   WaistToKnee        male ratio 0.338, female 0.317: agrees with waist height minus knee height in the body (0.32 to 0.33).
//   LegLength          male ratio 0.583, female 0.559: reads as waist to floor (outside leg), consistent with the body.
//   Girth-like rows (value over 0.4 x height): male waist n 28 ratio 0.576, belly n 27 ratio 0.569, hips n 29 ratio 0.6;
//   female under 25 rows each. Too few and too scattered for a girth model: girths come from the standard ratios.
// Outcome: the standard proportions are kept; the sample confirms the arm length and the waist to knee proportion.

import { readFileSync } from 'node:fs';

const path = process.argv[2];
if (!path) { console.log('usage: npx tsx tests/fixtures/bodyFit.ts <csv>'); process.exit(0); }
const IN = 2.54;
const lines = readFileSync(path, 'utf8').trim().split(/\r?\n/);
const head = lines[0].split(',').map((s) => s.trim());
const col = (n: string) => head.indexOf(n);
const rows = lines.slice(1).map((l) => l.split(',').map(Number)).filter((r) => r.every((v) => Number.isFinite(v)));
const adults = rows.filter((r) => r[col('Age')] >= 18 && (r[col('Gender')] === 1 || r[col('Gender')] === 2));
const tall = adults.filter((r) => { const h = r[col('TotalHeight')] * IN; return h >= 147 && h <= 200; });
console.log(`rows ${rows.length}, adults with gender ${adults.length}, plausible adult height ${tall.length}`);

const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : NaN; };
function fit(sex: number, name: string, girth = false) {
  const H: number[] = [], Y: number[] = [];
  for (const r of tall) {
    if (r[col('Gender')] !== sex) continue;
    const h = r[col('TotalHeight')] * IN, y = r[col(name)] * IN;
    if (girth && y < 0.4 * h) continue; // a flat width or half girth, not a girth
    H.push(h); Y.push(y);
  }
  const ratio = Y.map((y, i) => y / H[i]), m = median(ratio), mad = median(ratio.map((q) => Math.abs(q - m))) || 1e-3;
  const keep = ratio.map((q) => Math.abs(q - m) <= 3.5 * mad * 1.4826);
  const h = H.filter((_, i) => keep[i]), y = Y.filter((_, i) => keep[i]), n = h.length;
  if (n < 25) return console.log(`${sex === 1 ? 'male  ' : 'female'} ${name.padEnd(16)} n ${n} (too few)`);
  const mh = h.reduce((s, v) => s + v, 0) / n, my = y.reduce((s, v) => s + v, 0) / n;
  let sxy = 0, sxx = 0;
  for (let i = 0; i < n; i++) { sxy += (h[i] - mh) * (y[i] - my); sxx += (h[i] - mh) ** 2; }
  const b = sxy / sxx, a = my - b * mh;
  console.log(`${sex === 1 ? 'male  ' : 'female'} ${name.padEnd(16)} n ${n} a ${a.toFixed(1)} b ${b.toFixed(3)} ratio ${median(y.map((v, i) => v / h[i])).toFixed(3)}`);
}
for (const sex of [1, 2]) {
  for (const n of ['ShoulderWidth', 'ArmLength', 'HeadCircumference', 'ShoulderToWaist', 'WaistToKnee', 'LegLength']) fit(sex, n);
  for (const n of ['ChestWidth', 'Belly', 'Waist', 'Hips']) fit(sex, n, true);
}
