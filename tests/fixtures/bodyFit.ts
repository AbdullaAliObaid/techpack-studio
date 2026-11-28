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
// Result of the last run (2026-11-29):
//   rows 716, adults with gender 242, plausible adult height 114 (male 74, female 40)
//   fit y = a + b * height (cm), with n and the median ratio y / height:
//   male   shoulder width  n 64  a 13.3 b 0.184  ratio 0.262  (standard 0.262 at 175: 46 cm)  agrees
//   female shoulder width  n 35  a 18.6 b 0.137  ratio 0.250  (standard 0.236 at 165: 39 cm)  within 1.5 cm
//   male   arm length      n 66  a 29.4 b 0.191  ratio 0.358  (standard 0.354)                agrees
//   female arm length      n 37  a 20.4 b 0.222  ratio 0.346  (standard 0.345)                agrees
//   male   head girth      n 72  a 47.6 b 0.045  ratio 0.317  (standard 57 cm at 175)         within 2 cm
//   male   shoulder to waist (back length) n 60  ratio 0.262 (standard 0.258)               agrees
//   leg length and waist to knee are too scattered (no clear landmark) and are not used.
//   girth columns: too few girth-like adult rows of each sex (under 25) for a usable fit; the girth ratios come from
//   the standard proportions only.
// So the standard proportions are kept; the female shoulder estimate was nudged from 0.234 to 0.236 x height.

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
