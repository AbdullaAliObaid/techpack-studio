// Pattern drafting from body measurements, the way a tailor drafts a block:
// every key point is body measurement + ease, so the 2D numbers always trace back to the body.
// All values in cm. Tops are drawn as full front / full back pieces (centre line at x = 0).
// Pants are drawn as single leg pieces with the grainline (crease) at x = 0.
// Hats are drawn as one crown panel (cut 6) and a brim, sized from the head circumference. A five panel cap has one
// wide front panel (two panel widths, no centre seam) and four crown panels; a beanie is one rib knit piece with six
// crown darts and a turned-back cuff; a visor is a peak on a front band closed by a back strap.
//
// Every style in src/data/catalog.ts is drafted from one of the family blocks below. Points carry
// stable keys (`role.index`) so a regrade (new body or new fit) keeps the user's edits as offsets.

import { bezAt, outlineLength, toBeziers, type PPoint } from '../lib/geometry';
import { bodyFrame, limbGirths, type Body, type BodyFrame } from '../three/body';
import { isHatFamily, migrateGarment, styleById, type Family, type StyleId } from './catalog';

const TAU = Math.PI * 2;

/** Rib trims are cut shorter than the edge they are sewn to and stretched on while sewing. */
export const RIB = {
  /** neckband length / neckline length */
  neckband: 0.9,
  /** ankle cuff length / leg opening */
  cuff: 0.72,
};

/** How far a collar's outer tip runs out past the end of its sewn edge (cm, pattern x): woven point collar, knit collar. */
export const COLLAR_TIP = { woven: 0.8, knit: 1.5 };

/** Ease = how much bigger the garment is than the body, in cm of circumference (or length). */
export type Ease = Record<string, number>;

// knit tops: neck ease is over the base of the neck (where the neckline sits), see neckBase()
const TEE: Ease = {
  chest: 12, waist: 20, hem: 10, neck: 5, armhole: 3, bicep: 9, opening: 7, sleeveRatio: 0.33, length: 5, shoulder: 1, capEase: 0.5,
  band: 2,
};
const JEANS: Ease = { waist: 2, hip: 6, thigh: 0, knee: 12, legOpening: 16, waistband: 4 };

// buttonExt: how far each front runs past centre front (cm). The two fronts overlap by twice that when buttoned; the
// overlap is not ease: chest and waist are measured centre front to side on each front (the extension is left out).
export const EASE: Record<StyleId, Ease> = {
  jacket: { chest: 10, waist: 14, hem: 8, neck: 4, armhole: 6, bicep: 12, cuff: 14, sleeve: 3, length: 3, shoulder: 1, capEase: 2.5, buttonExt: 2.75, facing: 7 },
  'button-up': { chest: 10, waist: 12, hem: 6, neck: 2, armhole: 4, bicep: 9, cuff: 8, sleeve: 1, length: 5, shoulder: 0, capEase: 1, pleat: 6, buttonExt: 1.75, facing: 4 },
  'basic-tee': TEE,
  // boxy: much wider, cropped, the shoulder seam drops 5 cm down the arm, flatter cap, heavier neckband
  'boxy-tee': { ...TEE, chest: 32, waist: 46, hem: 30, neck: 7, armhole: 7, bicep: 16, opening: 12, sleeveRatio: 0.3, length: 1, drop: 5, band: 2.8 },
  polo: { ...TEE, chest: 14, waist: 22, hem: 12, neck: 1, bicep: 10, opening: 8, sleeveRatio: 0.36, length: 7, collar: 7.5, placket: 3, placketDepth: 14 },
  'collared-tee': { ...TEE, neck: 1, collar: 7 },
  jeans: JEANS,
  'straight-jeans': { ...JEANS, hip: 8, knee: 14, flare: 0 },
  'bootcut-jeans': { ...JEANS, knee: 10, flare: 5 },
  'flared-jeans': { ...JEANS, knee: 6, flare: 14 },
  'baggy-jeans': { ...JEANS, waist: 5, hip: 18, knee: 26, flare: 0, riseDrop: 3, inseam: 4, ext: 1.25 },
  sweatpants: { waist: 20, hip: 14, thigh: 0, knee: 18, legOpening: 12, waistband: 4.5, elastic: -4, cuffH: 7, blouse: 3 },
  shorts: { waist: 2, hip: 8, thigh: 0, legOpening: 0, waistband: 4, inseamLen: 18 },
  'bucket-hat': { head: 1.5, depth: 1, brim: 6.5, slope: 32 },
  cap: { head: 1, depth: 2, brim: 7 },
  // soft five panel: the wide front panel has no centre seam; a slightly shorter, softer peak
  'five-panel': { head: 1, depth: 1.5, brim: 6.5 },
  // rib knit: negative ease, the knit is stretched round the head (about 15%) and holds itself on. darts: share of the
  // crown depth taken up by the six crown darts; cuff: turned-back cuff height (finished, single layer); depth: how far
  // the body runs on below the band line, over the tops of the ears, where the head narrows again and holds it on
  beanie: { head: -9, depth: 7, darts: 0.36, cuff: 7 },
  // tennis visor: woven front band (head + ease over its share), elastic back strap cut short and stretched on
  visor: { head: 1, brim: 7, band: 4.5, bandEnd: 2.5, front: 0.66, strap: -3 },
};

export type Fit = 'slim' | 'regular' | 'relaxed';
export const FITS: Fit[] = ['slim', 'regular', 'relaxed'];

const TOP_FIT: Record<string, [number, number]> = { chest: [-4, 8], waist: [-6, 8], hem: [-2, 8], bicep: [-4, 5], armhole: [-1, 1.5] };
const KNIT_FIT: Record<string, [number, number]> = { chest: [-4, 8], waist: [-6, 8], hem: [-2, 8], bicep: [-3, 4], opening: [-3, 4], armhole: [-1, 1.5] };
const FIT_ADJ: Record<Family, Record<string, [number, number]>> = {
  jacket: { ...TOP_FIT, cuff: [-3, 2] },
  shirt: { ...TOP_FIT, cuff: [0, 0] },
  tee: KNIT_FIT,
  polo: KNIT_FIT,
  pants: { hip: [-2, 4], knee: [-5, 6], legOpening: [-5, 6] },
  bucket: { head: [-0.5, 1] },
  cap: { head: [-0.5, 1] },
  beanie: { head: [-2, 3] },
  visor: { head: [-0.5, 1], strap: [-1, 1] },
};

/** Ease for a style in a given fit. Regular is the base table; slim and relaxed take room out or add it. */
export function easeFor(style: StyleId, fit: Fit = 'regular'): Ease {
  const id = migrateGarment(style);
  const base = { ...EASE[id] };
  if (fit === 'regular') return base;
  const slim = fit === 'slim';
  for (const [k, [s, r]] of Object.entries(FIT_ADJ[styleById(id).family])) if (k in base) base[k] += slim ? s : r;
  return base;
}

/** Body girths that are not typed in but estimated from the typed ones (same formulas the 3D body uses). */
export function derivedGirths(b: Body) {
  const l = limbGirths(b);
  return { bicep: l.bicep, wrist: l.wrist, thigh: l.thigh, knee: l.knee, ankle: l.ankle, head: l.head };
}

type P = [number, number, boolean?, string?, string?]; // x, y, smooth, tag, key/pair

export interface DraftPiece {
  role: string;
  points: PPoint[];
  /** relaxed elastic length inside a waistband (cm) */
  elastic?: number;
}

let seq = 0;
const nid = () => 'p' + (++seq).toString(36) + Math.random().toString(36).slice(2, 6);

/** Symmetric piece from its right half: first and last points sit on the centre line. */
function half(role: string, pts: P[]): PPoint[] {
  const right: PPoint[] = pts.map(([x, y, s, tag], i) => ({ id: nid(), key: `${role}.${i}`, x, y, smooth: !!s, mirror: null, tag }));
  const out = [...right];
  for (let i = pts.length - 2; i >= 1; i--) {
    const r = right[i];
    const m: PPoint = { id: nid(), key: `${role}.${i}m`, x: -r.x, y: r.y, smooth: r.smooth, mirror: r.id, tag: r.tag };
    r.mirror = m.id;
    out.push(m);
  }
  right[0].mirror = right[0].id;
  right[right.length - 1].mirror = right[right.length - 1].id;
  return out;
}

/** Free outline (pants legs); points sharing a pair name mirror across the grainline. */
function free(role: string, pts: P[]): PPoint[] {
  const out: PPoint[] = pts.map(([x, y, s, tag], i) => ({ id: nid(), key: `${role}.${i}`, x, y, smooth: !!s, mirror: null, tag }));
  const pairs: Record<string, PPoint[]> = {};
  pts.forEach((p, i) => p[4] && (pairs[p[4]] ??= []).push(out[i]));
  for (const [a, c] of Object.values(pairs)) if (a && c) { a.mirror = c.id; c.mirror = a.id; }
  return out;
}

/** Edge length between two keyed points (shorter way round the outline). */
export const edge = (pts: PPoint[], a: string, b: string) => {
  const pa = pts.find((p) => p.key === a), pb = pts.find((p) => p.key === b);
  return pa && pb ? outlineLength(pts, pa.id, pb.id) : 0;
};

/** Bisect x in [lo, hi] so that fn(x) = target (fn increasing in x). */
function solve(fn: (x: number) => number, target: number, lo: number, hi: number) {
  for (let it = 0; it < 50; it++) {
    const mid = (lo + hi) / 2;
    if (fn(mid) < target) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}

/** Girth at the base of the neck (high point shoulder level), where a knit neckline sits: about 1.3 x the neck measurement. */
// (the round of the base of the neck where it meets the shoulders and the top of the chest and back; it runs down to
// the hollow of the throat in front, so it is much longer than a level tape at the side neck point)
export const neckBase = (b: Body) => b.neck * 1.307;

/** Index offset of the front outline: the polo front starts with its placket opening (2 extra points). */
export const frontOffset = (style: StyleId) => (style === 'polo' ? 2 : 0);

/**
 * Styles that button down the front (shirt and jacket families) are drafted with split fronts: one front piece cut
 * twice (copy 0 the wearer's left, copy 1 the mirrored right), each running past centre front by the button extension.
 */
export const splitFrontStyle = (style: StyleId) => { const f = styleById(migrateGarment(style)).family; return f === 'shirt' || f === 'jacket'; };
/** A front piece drafted split (its own front edge past centre front, keys front.ext0 / front.ext1). Old saves have one closed front. */
export const isSplitFront = (p: { role: string; points: { key?: string }[] }) => p.role === 'front' && p.points.some((q) => q.key === 'front.ext1');

/** x where the outline, walked forward from point index i0, first crosses height y (sampled beziers); NaN if it never does. */
export function xAtY(points: PPoint[], i0: number, y: number, maxSegs = 4): number {
  const bz = toBeziers(points);
  for (let s = 0; s < maxSegs; s++) {
    const b = bz[(i0 + s) % bz.length];
    let prev = bezAt(b, 0);
    for (let k = 1; k <= 48; k++) {
      const q = bezAt(b, k / 48);
      if ((prev.y - y) * (q.y - y) <= 0 && q.y !== prev.y) return prev.x + ((y - prev.y) / (q.y - prev.y)) * (q.x - prev.x);
      prev = q;
    }
  }
  return NaN;
}
/** y where the outline, walked forward from point index i0, first crosses x; NaN if it never does. */
export function yAtX(points: PPoint[], i0: number, x: number, maxSegs = 4): number {
  const sw = points.map((q) => ({ ...q, x: q.y, y: q.x }));
  return xAtY(sw, i0, x, maxSegs);
}

function tops(style: StyleId, b: Body, f: BodyFrame, fit: Fit): DraftPiece[] {
  const fam = styleById(style).family;
  const woven = fam === 'jacket' || fam === 'shirt';
  const shirt = fam === 'shirt';
  const polo = style === 'polo';
  const split = splitFrontStyle(style);
  const fo = frontOffset(style);
  const E = easeFor(style, fit);
  const g = derivedGirths(b);
  const hps = f.neckH; // high point shoulder height on the body; pattern y = 0 sits here
  const uaY = hps - f.chestH + E.armhole; // chest line, a little below the armpit
  const waistY = hps - f.waistH;
  const len = hps - f.crotchH + E.length;
  const xC = (b.chest + E.chest) / 4;
  const xW = (b.waist + E.waist) / 4;
  const xH = (b.hips + E.hem) / 4;
  let xN = (b.neck + E.neck) / TAU + 0.9;
  const drop = E.drop ?? 0; // dropped shoulder: the shoulder seam carries on down the arm
  const build = (xN: number) => {
    const xS0 = b.shoulder / 2 + E.shoulder / 2;
    const xS = xS0 + drop;
    // the shoulder seam follows the body's shoulder line: it falls at the shoulder slope from the side neck point
    // (f.snpX at the high point height) to the shoulder point, so it lies on the shoulder instead of tenting
    const slope0 = Math.max(1, (xS0 - f.snpX) * Math.tan(f.slope));
    const slope = drop ? slope0 * 0.8 * (xS - xN) / (xS0 - xN) : slope0;
    const midY = (slope + uaY) / 2 + 1;
    const fND = woven || fam === 'tee' ? xN + 1.5 : xN; // front neck depth (collared knits sit closer to the neck)
    const bND = 2; // back neck depth
    const inF = drop ? 0.6 : 1.8, inB = drop ? 0.3 : 1; // armhole shape (a dropped armhole is straighter)

    const tail: P[] = shirt ? [[xH * 0.5, len + 4.5, true], [0, len + 6, true]] : [[0, len]];
    const tailB: P[] = shirt ? [[xH * 0.5, len + 6.5, true], [0, len + 8, true]] : [[0, len]];

    const pw2 = (E.placket ?? 0) / 2;
    const yN0 = fND * Math.sqrt(Math.max(0, 1 - (pw2 / xN) ** 2)); // neckline height at the placket edge
    const plB = yN0 + (E.placketDepth ?? 0);
    const neckF: P[] = woven
      ? [[0, fND, true], [xN * 0.55, fND * 0.8, true], [xN, 0, false, 'hps']]
      : polo
        ? [[0, plB, false, 'placket'], [pw2, plB], [pw2, yN0], [xN * 0.62, fND * 0.78, true], [xN, 0, false, 'hps']]
        : [[0, fND, true], [xN * 0.62, fND * 0.78, true], [xN, 0, false, 'hps']];

    const fpts: P[] = [
      ...neckF, [xS, slope, false, 'shoulder'],
      [xS - inF, midY, true], [xC, uaY, false, 'underarm'], [xW, waistY, true, 'waist'], [xH, len, false, 'hem'], ...tail,
    ];
    let front: PPoint[];
    if (split) {
      // one front (the wearer's left as drafted, +x), centre front at x = 0, the button extension past it to -buttonExt.
      // The centre front neck is a corner: the extension's top edge runs straight out from it.
      fpts[0] = [0, fND, false, 'cfNeck'];
      const last = fpts.length - 1;
      fpts[last] = [fpts[last][0], fpts[last][1], fpts[last][2], 'cfHem'];
      front = free('front', fpts);
      // the neck is squared at centre front (as on a closed front, where it runs straight across): a short level run
      // before the curve, so the two fronts meet without a notch
      front.splice(1, 0, { id: nid(), key: 'front.0a', x: Math.min(1.2, xN * 0.2), y: fND, smooth: true, mirror: null });
      const yHem = fpts[last][1], e = E.buttonExt;
      front.push(
        { id: nid(), key: 'front.ext0', x: -e, y: yHem, smooth: false, mirror: null, tag: 'edgeHem' },
        { id: nid(), key: 'front.ext1', x: -e, y: fND, smooth: false, mirror: null, tag: 'edgeNeck' },
      );
    } else front = half('front', fpts);
    const back = half('back', [
      [0, bND, true], [xN * 0.55, bND * 0.8, true], [xN, 0, false, 'hps'], [xS, slope, false, 'shoulder'],
      [xS - inB, midY, true], [xC, uaY, false, 'underarm'], [xW, waistY, true, 'waist'], [xH, len, false, 'hem'], ...tailB,
    ]);
    return { front, back, slope, pw2, yN0, plB };
  };
  let { front, back, slope, pw2, yN0, plB } = build(xN);
  if (!woven) {
    // knit necklines: walk the neck width until the neckline is the base of the neck + ease
    const target = neckBase(b) + E.neck;
    const neckOf = (x: number) => { const r = build(x); return 2 * (edge(r.front, `front.${fo}`, `front.${fo + 2}`) + edge(r.back, 'back.0', 'back.2')) + 2 * r.pw2; };
    xN = solve(neckOf, target, 4, 14);
    ({ front, back, slope, pw2, yN0, plB } = build(xN));
  }
  const F = (i: number, m = '') => `front.${i + fo}${m}`;

  // sleeve: cap top sits on the shoulder point (acromion, or the dropped shoulder point); length = arm length + ease
  const short = !woven;
  const cuffH = shirt ? 6 : 0;
  const sLen = short ? b.arm * E.sleeveRatio : b.arm + E.sleeve - cuffH;
  const xB = (g.bicep + E.bicep) / 2;
  const cuffLen = short ? g.bicep + E.opening : g.wrist + E.cuff;
  const xCuff = (shirt ? cuffLen + EASE['button-up'].pleat : cuffLen) / 2; // shirt sleeve end is pleated into the cuff
  const armhole = edge(front, F(3), F(5)) + edge(back, 'back.3', 'back.5');
  const target = armhole / 2 + E.capEase / 2; // per half of the cap
  const makeSleeve = (capH: number, xb = xB) =>
    half('sleeve', [[0, 0, true], [xb * 0.38, capH * 0.12, true], [xb * 0.75, capH * 0.55, true], [xb, capH, false, 'underarm'], [xCuff, sLen, false, 'cuff'], [0, sLen]]);
  const capLen = (sv: PPoint[]) => edge(sv, 'sleeve.0', 'sleeve.3');
  // walk the cap: bisect the cap height until the cap is exactly armhole + ease
  const depth = uaY - slope;
  const hMin = depth * (woven ? 0.4 : drop ? 0.2 : 0.3), hMax = depth * 1.0;
  let sleeve = makeSleeve(hMin);
  if (capLen(sleeve) > target) {
    // even the flattest cap is too long for this armhole: narrow the bicep until it fits
    const xb = solve((x) => capLen(makeSleeve(hMin, x)), target, xB * 0.6, xB);
    sleeve = makeSleeve(hMin, xb);
  } else {
    const h = solve((x) => capLen(makeSleeve(x)), target, hMin, hMax);
    sleeve = makeSleeve(h);
  }

  // neckline the trim is sewn to (front + back, both sides, plus the placket top on a polo)
  const neckLen = 2 * (edge(front, F(0), F(2)) + edge(back, 'back.0', 'back.2')) + 2 * pw2;

  const out: DraftPiece[] = [
    { role: 'front', points: front },
    { role: 'back', points: back },
    { role: 'sleeve', points: sleeve },
  ];
  if (fam === 'tee') {
    // rib neckband: shorter than the neckline, stretched on while sewing so the neck lies flat
    const L = RIB.neckband * neckLen;
    out.push({ role: 'neckband', points: half('neckband', [[0, 0], [L / 2, 0, false, 'nb'], [L / 2, E.band], [0, E.band]]) });
  } else {
    // collar: the sewn edge (tip to tip) is walked to exactly the neckline length
    const cH = E.collar ?? (shirt ? 5.5 : 7);
    const make = (x: number) => woven
      ? half('collar', [[0, 0, true], [x, 1.2, false, 'tip'], [x + COLLAR_TIP.woven, cH + 0.8], [0, cH, true]])
      : half('collar', [[0, 0], [x, 0, false, 'tip'], [x + COLLAR_TIP.knit, cH], [0, cH]]); // knit collar: outer edge a little longer so the fall lies flat
    const x = solve((v) => edge(make(v), 'collar.1', 'collar.1m'), neckLen, neckLen * 0.3, neckLen * 0.6);
    out.push({ role: 'collar', points: make(x) });
  }
  if (polo) {
    out.push({ role: 'placket', points: half('placket', [[0, 0], [pw2, 0, false, 'pl'], [pw2, plB - yN0], [0, plB - yN0]]) });
  }
  if (shirt) {
    out.push({ role: 'cuff', points: half('cuff', [[0, 0], [cuffLen / 2, 0, false, 'c'], [cuffLen / 2, 6], [0, 6]]) });
  }
  if (split) out.push({ role: 'facing', points: facingOf(front, E.buttonExt, E.facing) });
  return out;
}

/**
 * Front facing of a split front, in the front's own coords: the strip behind the front edge, `width` from the edge,
 * following the neckline and the hem of the front. Its front edge is the front's edge exactly (the seam walks).
 */
function facingOf(front: PPoint[], ext: number, width: number): PPoint[] {
  const k = (key: string) => front.findIndex((q) => q.key === key);
  const cfN = front[k('front.0')], cfH = front.find((q) => q.tag === 'cfHem')!, iH = front.indexOf(cfH);
  const xi = width - ext;
  // neckline from centre front to the facing's inner edge (two straight runs over the drafted curve), the hem back
  const yN = (x: number) => { const y = yAtX(front, 0, x, 3); return Number.isFinite(y) ? y : cfN.y; };
  const yH = (x: number) => { const y = yAtX(front, iH - 2, x, 2); return Number.isFinite(y) ? y : cfH.y; };
  return free('facing', [
    [-ext, cfN.y, false, 'edgeNeck'], [0, cfN.y], [xi / 2, yN(xi / 2)], [xi, yN(xi), false, 'inner'],
    [xi, yH(xi)], [0, cfH.y], [-ext, cfH.y, false, 'edgeHem'],
  ]);
}

/** Jeans and chinos close with a zip fly; jeans also have front pockets cut behind a scooped opening. */
export const flyStyle = (style: StyleId) => { const s = styleById(migrateGarment(style)); return s.family === 'pants' && !s.details.drawcord; };
export const frontPocketStyle = (style: StyleId) => !!styleById(migrateGarment(style)).details.rivets;

/**
 * Front pocket opening on a front leg (front coords): from the waist, POCKET.mouth cm in from the side, curving down to
 * the side seam POCKET.depth cm below the waist. Returns the three points of the quadratic curve (waist end, control, side end).
 */
export const POCKET = { mouth: 7.5, depth: 13.5, facing: 10, facingDepth: 18 };
export function pocketOpening(front: PPoint[]): { A: { x: number; y: number }; C: { x: number; y: number }; B: { x: number; y: number } } | null {
  const ws = front.findIndex((q) => q.key === 'front.1');
  if (ws < 0) return null;
  const w = front[ws];
  const sx = xAtY(front, ws, w.y + POCKET.depth);
  if (!Number.isFinite(sx)) return null;
  const A = { x: w.x - POCKET.mouth, y: w.y }, B = { x: sx, y: w.y + POCKET.depth };
  return { A, C: { x: B.x - 6.5, y: w.y + 10.7 }, B };
}


function pants(style: StyleId, b: Body, f: BodyFrame, fit: Fit): DraftPiece[] {
  const E = easeFor(style, fit);
  const g = derivedGirths(b);
  // the waistband (E.waistband tall) sits on the natural waist (lower on a low rise), so the leg pieces start below it
  const wbH = E.waistband;
  const top = f.waistH - (E.riseDrop ?? 0) - wbH; // body height of the top edge of the leg pieces
  const rise = top - f.crotchH; // top of the leg piece to the crotch
  const hipD = top - f.hipH; // top of the leg piece to the hip line
  const kneeY = top - f.kneeH;
  const cuffH = E.cuffH ?? 0;
  const shorts = E.inseamLen !== undefined;
  // hem: 3 cm off the floor for jeans (+ extra length that stacks), at the ankle above a rib cuff, or a fixed inseam for shorts
  const hemY = shorts ? rise + E.inseamLen
    : cuffH ? rise + (f.crotchH - (f.ankleH - 1 + cuffH)) + (E.blouse ?? 0)
      : rise + b.inseam - 3 + (E.inseam ?? 0);
  const wF = (b.waist + E.waist) / 4 - 1, wB = (b.waist + E.waist) / 4 + 1;
  const hF = (b.hips + E.hip) / 4 - 1, hB = (b.hips + E.hip) / 4 + 1;
  const ext = E.ext ?? 1;
  const extF = (b.hips / 16) * ext, extB = (b.hips / 10) * ext;
  const kneeTot = g.knee + (E.knee ?? 0);
  const hemTot = shorts ? g.thigh + E.legOpening
    : E.flare !== undefined ? kneeTot + E.flare
      : cuffH ? g.ankle + E.legOpening
        : Math.max(g.ankle + E.legOpening, 36);
  const kF = kneeTot / 2 - 2, kB = kneeTot / 2 + 2;
  const oF = hemTot / 2 - 2, oB = hemTot / 2 + 2;

  /** knee outer, hem outer, hem inner, knee inner. Shorts end above the knee, so the knee points become mid-leg points. */
  const leg = (k: number, o: number, side: [number, number], crotch: [number, number]): P[] => {
    if (!shorts) return [[k / 2, kneeY, true, 'knee', 'k'], [o / 2, hemY, false, 'hem', 'h'], [-o / 2, hemY, false, undefined, 'h'], [-k / 2, kneeY, true, undefined, 'k']];
    const mid = (a: [number, number], c: [number, number]): [number, number] => [(a[0] + c[0]) / 2, (a[1] + c[1]) / 2];
    const mo = mid(side, [o / 2, hemY]), mi = mid(crotch, [-o / 2, hemY]);
    return [[mo[0], mo[1], true], [o / 2, hemY, false, 'hem', 'h'], [-o / 2, hemY, false, undefined, 'h'], [mi[0], mi[1], true]];
  };

  const sxF = hF * 0.55, cfX = sxF - hF;
  const front = free('front', [
    [cfX + 0.8, 0, false, 'waistC'], [cfX + 0.8 + wF, 0, false, 'waistS'], [sxF, hipD, true, 'hip'], [sxF + 0.3, rise, true],
    ...leg(kF, oF, [sxF + 0.3, rise], [cfX - extF, rise]),
    [cfX - extF, rise, false, 'crotch'], [cfX - extF * 0.45, rise - extF * 0.55, true],
    [cfX, Math.min(hipD + 1.5, (hipD + rise - extF * 0.55) / 2)], [cfX, hipD - 1.5],
  ]);
  const sxB = hB * 0.45, cbX = sxB - hB;
  // u shifts the back seat (waist, hip, crotch) sideways relative to the leg; dWaist raises or lowers the
  // waist side point. Both are walked so the back inseam and outseam equal the front ones exactly.
  const makeBack = (u: number, dWaist: number) => {
    const vy = dWaist + 3; // waist side point height relative to the raised centre back
    return free('back', [
      [cbX + 2.2 + u, -3, false, 'waistC'], [cbX + 2.2 + u + Math.sqrt(Math.max(1, wB * wB - vy * vy)), dWaist, false, 'waistS'], [sxB + u, hipD, true, 'hip'], [sxB + 0.3 + u * 0.7, rise, true],
      ...leg(kB, oB, [sxB + 0.3 + u * 0.7, rise], [cbX - extB + u, rise + 1]),
      [cbX - extB + u, rise + 1, false, 'crotch'], [cbX - extB * 0.4 + u, rise - extB * 0.35 + 0.5, true],
      [cbX + u, Math.min(hipD + 1.5, (hipD + rise - extB * 0.35) / 2)], [cbX + u, hipD - 1.5],
    ]);
  };
  const fIn = edge(front, 'front.6', 'front.8'), fOut = edge(front, 'front.1', 'front.5');
  let u = 0, dW = 0, back = makeBack(0, 0);
  for (let pass = 0; pass < 6; pass++) {
    // moving the seat toward the leg shortens the inseam; lowering the waist side point shortens the outseam
    u = -solve((x) => edge(makeBack(-x, dW), 'back.6', 'back.8'), fIn, -14, 6);
    dW = -solve((x) => edge(makeBack(u, -x), 'back.1', 'back.5'), fOut, -10, 10);
  }
  back = makeBack(u, dW);
  const wb = b.waist + E.waist;
  const band = half('waistband', [[0, 0], [wb / 2, 0, false, 'wb'], [wb / 2, wbH], [0, wbH]]);
  const out: DraftPiece[] = [
    { role: 'front', points: front },
    { role: 'back', points: back },
    { role: 'waistband', points: band, ...(E.elastic !== undefined ? { elastic: b.waist + E.elastic } : {}) },
  ];
  if (cuffH) {
    const c = RIB.cuff * hemTot;
    out.push({ role: 'cuff', points: half('cuff', [[0, 0], [c / 2, 0, false, 'c'], [c / 2, cuffH], [0, cuffH]]) });
  }
  if (frontPocketStyle(style)) {
    // pocket facing (self fabric, seen through the opening) and pocket bag (pocketing), in front leg coords with the
    // waist side point at x = 0: the facing's waist and side edges are the leg's own (they are sewn into the waistband
    // and the outseam with it)
    const ws = front.findIndex((q) => q.key === 'front.1'), w = front[ws];
    const sx = (y: number) => xAtY(front, ws, w.y + y) - w.x;
    const fd = POCKET.facingDepth;
    out.push({ role: 'pocketFacing', points: free('pocketFacing', [
      [-POCKET.facing, 0, false, 'pfWaist'], [0, 0, false, 'pfSide'], [sx(fd / 3), fd / 3, true], [sx((2 * fd) / 3), (2 * fd) / 3, true], [sx(fd), fd, false, 'pfBottom'], [-POCKET.facing, fd],
    ]) });
    out.push({ role: 'pocketBag', points: free('pocketBag', [
      [-POCKET.facing - 1.5, 0, false, 'bagMouth'], [0, 0, false, 'bagSide'], [sx(fd / 3), fd / 3, true], [sx((2 * fd) / 3), (2 * fd) / 3, true], [sx(fd), fd, false, 'bagSideEnd'],
      [sx(18) - 2, 25, true], [-7, 28.5, true, 'bagBottom'], [-POCKET.facing - 3, 24, true], [-POCKET.facing - 2.5, 10, true],
    ]) });
  }
  if (flyStyle(style)) {
    // zip fly: the fly facing is sewn to the front edge of the overlapping front, the fly shield (cut folded) behind the
    // other one; both run the straight front edge from the waist down (front.0 to front.11)
    const L = edge(front, 'front.0', 'front.11');
    out.push({ role: 'flyFacing', points: free('flyFacing', [[0, 0, false, 'fly'], [3.8, 0], [3.8, L - 3.5, true], [2.2, L - 0.6, true], [0, L, false, 'flyEnd']]) });
    out.push({ role: 'flyShield', points: free('flyShield', [[0, 0, false, 'fly'], [9, 0], [9, L - 3, true], [6, L, true], [0, L, false, 'flyEnd']]) });
  }
  return out;
}

/** Crown depth from the hat band over the top of the head, along the surface (cm). */
export const crownArc = (head: number) => 0.26 * head;

/** Panel side profile from the top (s = 0) to the band (s = 1): half width as a share of half the panel base. */
const goreProfile = (p: number) => (s: number) => Math.sin((Math.PI / 2) * s) ** p;

/** Cap visor: the inner edge follows the front half of the head (an ellipse as deep as the head), walked to `inner`. */
function visorPiece(inner: number, k: number, D: number): PPoint[] {
  const s30 = 0.5, c30 = Math.sqrt(3) / 2;
  const visor = (A: number) => {
    const B = A * k;
    return half('brim', [
      [0, B, true, 'visorIn'], [A * s30, B * c30, true], [A * c30, B * s30, true], [A, 0, false, 'visorEnd'],
      [A + 1, -0.2], [(A + 1) * c30, (B + D) * s30, true], [(A + 1) * s30, (B + D) * c30, true], [0, B + D, true, 'visorOut'],
    ]);
  };
  const A = solve((a) => 2 * edge(visor(a), 'brim.0', 'brim.3'), inner, 2, inner / 2);
  return visor(A);
}

function hat(style: StyleId, b: Body, f: BodyFrame, fit: Fit): DraftPiece[] {
  const E = easeFor(style, fit);
  const head = derivedGirths(b).head;
  const band = head + E.head; // the band is the head circumference plus ease
  const fam = styleById(style).family;
  if (fam === 'beanie') return beanie(E, head, band);
  if (fam === 'visor') return visorHat(E, band, f);
  const w = band / 6; // six crown panel widths (a five panel front is two of them)
  const cap = fam === 'cap';
  const prof = goreProfile(cap ? 0.8 : 0.65); // a cap crown is rounder, a bucket crown has steeper sides
  const gore = (role: string, base: number, pr = prof) => (H: number) =>
    half(role, [[0, 0], [(base / 2) * pr(0.3), 0.3 * H, true], [(base / 2) * pr(0.65), 0.65 * H, true], [base / 2, H, false, 'band'], [0, H]]);
  const arc = crownArc(head) + E.depth;
  // every panel's side seam is walked to the crown depth, so a wide front panel meets the panels beside it exactly
  const height = (g: (H: number) => PPoint[], role: string) => solve((h) => edge(g(h), `${role}.0`, `${role}.3`), arc, arc * 0.6, arc);
  const crown = gore('crown', w);
  const out: DraftPiece[] = [{ role: 'crown', points: crown(height(crown, 'crown')) }];
  if (style === 'five-panel') {
    const front = gore('crownFront', 2 * w);
    out.unshift({ role: 'crownFront', points: front(height(front, 'crownFront')) });
  }

  if (!cap) {
    // bucket brim: a flat cone development. The sector angle sets the slope, the inner edge is walked to the band.
    const alpha = (E.slope * Math.PI) / 180;
    const phi = TAU * Math.cos(alpha);
    const N = 6;
    const brim = (r1: number) => {
      const r2 = r1 + E.brim;
      const pts: P[] = [];
      for (let i = 0; i <= N; i++) { const ps = (i / N) * (phi / 2); pts.push([r1 * Math.sin(ps), r1 * Math.cos(ps), i < N, i === 0 ? 'brimIn' : undefined]); }
      for (let i = N; i >= 0; i--) { const ps = (i / N) * (phi / 2); pts.push([r2 * Math.sin(ps), r2 * Math.cos(ps), i < N, i === 0 ? 'brimOut' : i === N ? 'brimEnd' : undefined]); }
      return half('brim', pts);
    };
    const r1 = solve((r) => 2 * edge(brim(r), 'brim.0', `brim.${N}`), band, band / TAU, band / 2);
    out.push({ role: 'brim', points: brim(r1) });
  } else {
    // cap visor: the inner edge follows the front half of the head, walked to half the band
    out.push({ role: 'brim', points: visorPiece(band / 2, f.headK, E.brim) });
  }
  return out;
}

/** Number of crown darts on a beanie. */
export const BEANIE_DARTS = 6;

/**
 * Beanie: one rib knit piece, as wide as the band (head + negative ease) and as long as the crown depth, with the top
 * cut into six points. Sewing each point's sides to its neighbours (five darts and the back seam) closes the crown.
 * Right half from centre front: dart point at CF (crown.0), then per point: two curve points up its left side, the
 * tip (crown.3, .9, .15), two down its right side and the next dart point (crown.6, .12; crown.18 is the back seam
 * corner); crown.19 the back seam at the band, crown.20 centre front at the band. The turned-back cuff is a separate
 * rib band as wide as the body edge, sewn to it and folded up over it.
 */
function beanie(E: Ease, head: number, band: number): DraftPiece[] {
  const W = band, w = W / BEANIE_DARTS;
  const H = crownArc(head) + E.depth;
  const Hd = E.darts * H;
  const prof = goreProfile(0.7);
  const pts: P[] = [[0, Hd]];
  for (let t = 0; t < BEANIE_DARTS / 2; t++) {
    const c = (t + 0.5) * w;
    pts.push(
      [c - (w / 2) * prof(0.65), 0.65 * Hd, true], [c - (w / 2) * prof(0.3), 0.3 * Hd, true], [c, 0, false, t === 0 ? 'apex' : undefined],
      [c + (w / 2) * prof(0.3), 0.3 * Hd, true], [c + (w / 2) * prof(0.65), 0.65 * Hd, true], [(t + 1) * w, Hd],
    );
  }
  pts.push([W / 2, H, false, 'band'], [0, H, false, 'bandCF']);
  const out: DraftPiece[] = [{ role: 'crown', points: half('crown', pts) }];
  if (E.cuff > 0) {
    // cuff: cuff.0 / cuff.1 the sewn edge (joined to the body edge), cuff.2 / cuff.3 the folded top edge when turned back
    out.push({ role: 'cuff', points: half('cuff', [[0, 0, false, 'cuffSeam'], [W / 2, 0, false, 'cuffEnd'], [W / 2, E.cuff], [0, E.cuff, false, 'cuffTop']]) });
  }
  return out;
}

/**
 * Tennis visor: a peak sewn to the bottom edge of a front band, the band closed at the back by an elastic strap.
 * Band (headband): headband.0 top centre front, .1 where the top starts to drop, .2 / .3 top and bottom of the end
 * (as tall as the strap), .4 the end of the peak, .5 bottom centre front. Strap: strap.1 / strap.2 its end, sewn to
 * the band end. The strap is cut short (negative ease) and stretched on, so it holds the visor on the head.
 */
function visorHat(E: Ease, band: number, f: BodyFrame): DraftPiece[] {
  const Lb = E.front * band; // front band length (bottom edge)
  const Ls = (1 - E.front) * band + E.strap; // strap, relaxed
  const inner = band / 2; // the peak covers the front half of the head
  const h = E.band, he = E.bandEnd;
  const headband = half('headband', [
    [0, 0, false, 'bandTop'], [inner / 2 - 1, 0, true], [Lb / 2, h - he, false], [Lb / 2, h, false, 'bandEnd'], [inner / 2, h, false, 'peakEnd'], [0, h, false, 'bandCF'],
  ]);
  const strap = half('strap', [[0, 0, false, 'strapTop'], [Ls / 2, 0], [Ls / 2, he, false, 'strapEnd'], [0, he]]);
  return [
    { role: 'headband', points: headband },
    { role: 'strap', points: strap },
    { role: 'brim', points: visorPiece(inner, f.headK, E.brim) },
  ];
}

export function draft(style: StyleId, b: Body, fit: Fit = 'regular'): DraftPiece[] {
  const id = migrateGarment(style);
  const f = bodyFrame(b);
  const fam = styleById(id).family;
  if (fam === 'pants') return pants(id, b, f, fit);
  if (isHatFamily(fam)) return hat(id, b, f, fit);
  return tops(id, b, f, fit);
}

/**
 * Move an edited pattern from one body to another. Drafted points move by exactly their own draft delta,
 * so user tweaks are kept as offsets; points the user added follow their nearest drafted neighbours.
 */
export function regradePoints(points: PPoint[], from: PPoint[], to: PPoint[]): PPoint[] {
  const toByKey = new Map(to.map((p) => [p.key, p]));
  const deltas = from
    .filter((p) => p.key && toByKey.has(p.key))
    .map((p) => {
      const q = toByKey.get(p.key)!;
      return { x: p.x, y: p.y, dx: q.x - p.x, dy: q.y - p.y, key: p.key };
    });
  const byKey = new Map(deltas.map((d) => [d.key, d]));
  return points.map((p) => {
    const own = p.key ? byKey.get(p.key) : undefined;
    if (own) return { ...p, x: p.x + own.dx, y: p.y + own.dy };
    let wx = 0, wy = 0, ws = 0;
    for (const d of deltas) {
      const dist2 = (p.x - d.x) ** 2 + (p.y - d.y) ** 2 + 1e-6;
      const w = 1 / (dist2 * dist2);
      wx += d.dx * w; wy += d.dy * w; ws += w;
    }
    return ws ? { ...p, x: p.x + wx / ws, y: p.y + wy / ws } : p;
  });
}

