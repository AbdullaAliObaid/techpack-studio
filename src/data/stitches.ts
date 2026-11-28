// Stitch system: what each line of stitching on a garment is made with, what it looks like, and why it is there.
//
//  stitch types      ISO 4915: 301 lockstitch, 401 chainstitch, 504 / 514 / 516 overlock and safety stitch, 406 / 605
//                    coverstitch, 103 blind hem, 304 zigzag, 607 flatlock, bartack (StitchType in src/data/edits.ts)
//  defaultStitch     the style's own choice for a place (seam join, topstitch beside a seam, hem, trim edge, brim, pocket,
//                    fly, buttonhole, bartack): knits overlock and coverstitch, shirts felled or overlocked lockstitch,
//                    jeans chainstitch felled inseams with gold topstitch as design, trousers blind hems, hats taped
//  resolveStitch     the default with the designer's change from Edits.stitches laid over it (src/data/edits.ts)
//  stitchRows        what a spec draws: which look (straight stitches, chain loops, looper zigzag, ...) on which face, how
//                    wide, how far from the line. Used by the 3D view, the pattern chart and the tech pack alike.
//  threadColor       'match' is a tone of the fabric, close to it; a chosen colour is used as it is
//
// Purpose: 'construction' stitching holds the garment together and is tonal, so a maker never reads it as a design
// detail; only 'design' topstitching is meant to show.

import type { Style } from './catalog';
import { migrateGarment, styleById, type StyleId } from './catalog';
import type { Edits, SeamFinish, StitchSpec, StitchType, ThreadType } from './edits';

export const STITCH_TYPES: StitchType[] = ['301', '401', '504', '514', '516', '406', '605', '103', '304', '607', 'bartack'];
export const FINISHES: SeamFinish[] = ['overlocked', 'flat-felled', 'french', 'bound', 'hong-kong', 'pinked', 'raw'];
export const THREADS: ThreadType[] = ['poly-core', 'cotton', 'textured-nylon'];

export type StitchLook = 'lock' | 'chain' | 'zig' | 'ovl' | 'ovl4' | 'safety' | 'cover' | 'dot' | 'tack' | 'ladder' | 'flatloop' | 'satin' | 'bind' | 'pink';
export type StitchFace = 'outside' | 'inside';
/** looks in the order the 3D view numbers them */
export const LOOKS: StitchLook[] = ['lock', 'chain', 'zig', 'ovl', 'ovl4', 'safety', 'cover', 'dot', 'tack', 'ladder', 'flatloop', 'satin', 'bind', 'pink'];

export interface StitchInfo {
  iso: string;
  name: string;
  /** one line for a list */
  short: string;
  /** plain explanation for the designer, and for the maker reading it */
  explain: string;
  /** how it shows on each face, in plain words */
  outside: string;
  inside: string;
  /** stitches per inch the style uses unless told otherwise */
  spi: number;
  /** overlock and cover machines wrap loopers round the edge or across the line */
  loopers: boolean;
}

export const STITCH_INFO: Record<StitchType, StitchInfo> = {
  '301': { iso: '301', name: 'Lockstitch', short: 'Straight and firm, the same on both sides', spi: 12, loopers: false,
    explain: 'Two threads lock inside the fabric, so the line looks the same on both sides. It does not stretch much. The everyday seam and topstitch on woven cloth.',
    outside: 'A straight line of even stitches', inside: 'The same straight line' },
  '401': { iso: '401', name: 'Chainstitch', short: 'Straight on top, chain loops underneath', spi: 10, loopers: true,
    explain: 'A looper thread underneath chains the line together. It sews fast and gives a little, which is why jeans use it for felled seams and hems. It can run loose if a thread breaks.',
    outside: 'A straight line, like a lockstitch', inside: 'Small interlocked chain loops' },
  '504': { iso: '504', name: '3-thread overlock', short: 'Wraps the raw edge, shows inside only', spi: 12, loopers: true,
    explain: 'One needle and two loopers trim and wrap the raw edge in one pass. It stops fraying and finishes seams neatly. Nothing shows outside.',
    outside: 'Nothing, it is inside the seam', inside: 'A band of looped thread over the raw edge' },
  '514': { iso: '514', name: '4-thread overlock', short: 'Stronger overlock for knit seams', spi: 12, loopers: true,
    explain: 'Two needles and two loopers. Stronger and more secure than a 3-thread overlock, and it stretches with the knit. The usual seam on tees and sweats.',
    outside: 'Nothing, it is inside the seam', inside: 'A wider looped band with two straight lines in it' },
  '516': { iso: '516', name: 'Safety stitch', short: 'Chainstitch plus overlock in one pass', spi: 10, loopers: true,
    explain: 'A 401 chainstitch and a 504 overlock sewn together. Very strong, so it suits woven seams that take strain, like jeans rises and workwear.',
    outside: 'Nothing, it is inside the seam', inside: 'A looped band with a chain line beside it' },
  '406': { iso: '406', name: 'Coverstitch, 2 needle', short: 'Two lines outside, looper zigzag inside', spi: 12, loopers: true,
    explain: 'Two needles with a looper underneath. It stretches with knit fabric, so it is the standard hem and neckband stitch on tees and sweats.',
    outside: 'Two parallel straight lines', inside: 'A zigzag of looper thread across both lines' },
  '605': { iso: '605', name: 'Coverstitch, 3 needle', short: 'Three lines outside, wider looper inside', spi: 12, loopers: true,
    explain: 'Three needles and a looper. Wider and flatter than the 2 needle version. Used for flat seams and sportswear hems.',
    outside: 'Three parallel straight lines', inside: 'A zigzag of looper thread across all three' },
  '103': { iso: '103', name: 'Blind hem', short: 'Nearly invisible on the outside', spi: 8, loopers: false,
    explain: 'A single thread catches only a thread or two of the outside fabric, so the hem holds without a visible line. Used on trousers and tailored hems.',
    outside: 'Tiny pin dots that almost disappear', inside: 'Small slanted catches on the hem' },
  '304': { iso: '304', name: 'Zigzag', short: 'Side to side, gives with the fabric', spi: 12, loopers: false,
    explain: 'A lockstitch that swings from side to side. It stretches, so it joins elastic and lace, and finishes some edges.',
    outside: 'A zigzag line', inside: 'The same zigzag' },
  '607': { iso: '607', name: 'Flatlock', short: 'Flat seam with a ladder on one side', spi: 10, loopers: true,
    explain: 'The two edges butt together and are sewn flat, with no bulk. One side shows a ladder, the other loops. Used on sportswear and base layers.',
    outside: 'A ladder of short bars across the seam', inside: 'Loops of thread along the seam' },
  bartack: { iso: 'Bartack', name: 'Bartack', short: 'Dense short block that reinforces a stress point', spi: 40, loopers: false,
    explain: 'A short block of very close zigzag stitches that locks a spot that will be pulled, like a pocket corner or the base of a fly.',
    outside: 'A short dense bar', inside: 'The same bar' },
};

export const FINISH_INFO: Record<SeamFinish, { name: string; explain: string }> = {
  overlocked: { name: 'Overlocked', explain: 'The raw edges are trimmed and wrapped with an overlock stitch.' },
  'flat-felled': { name: 'Flat felled', explain: 'One edge is folded over the other and stitched flat, which hides every raw edge and shows two rows outside.' },
  french: { name: 'French seam', explain: 'The seam is sewn twice, once wrong sides together and once enclosing the raw edges. Clean inside, for light cloth.' },
  bound: { name: 'Bound or taped', explain: 'A strip of tape covers the raw edges. Used on unlined jackets and hats.' },
  'hong-kong': { name: 'Hong Kong', explain: 'Each raw edge is wrapped in a thin bias strip. Neat inside, for unlined tailoring.' },
  pinked: { name: 'Pinked', explain: 'The edges are cut with zigzag shears so they fray less. Quick and flat, for stable cloth.' },
  raw: { name: 'Raw or enclosed', explain: 'The edge is left as cut, usually because the seam is enclosed in a collar, cuff or band.' },
};

export const THREAD_INFO: Record<ThreadType, { name: string; construction: string; topstitch: string; explain: string }> = {
  'poly-core': { name: 'Polyester core spun', construction: 'Tex 27', topstitch: 'Tex 70', explain: 'A polyester core wrapped in polyester fibre. Strong, smooth to sew, the default for most seams.' },
  cotton: { name: 'Cotton', construction: 'Ne 50/3 (Tex 36)', topstitch: 'Ne 20/3 (Tex 90)', explain: 'Soft, matte and natural looking. It shrinks and fades like the cloth, so it suits washed denim and canvas.' },
  'textured-nylon': { name: 'Textured nylon', construction: '150 d (about Tex 17)', topstitch: '150 d, doubled', explain: 'Bulky, stretchy thread that fills a seam. The loopers of overlock and cover machines use it.' },
};

/** where a stitch can sit */
export type StitchKind = 'seam' | 'topstitch' | 'hem' | 'edge' | 'brim' | 'pocket' | 'fly' | 'buttonhole' | 'bartack';

/** what is known about a place when its stitch is chosen */
export interface StitchCtx {
  kind: StitchKind;
  /** seam id (seam, topstitch), piece role (hem, edge, brim) */
  id: string;
}

export const stitchOverlock = (t: StitchType) => t === '504' || t === '514' || t === '516';
export const stitchCover = (t: StitchType) => t === '406' || t === '605';

/** the stitches per inch a spec uses */
export const spiOf = (s: Pick<StitchSpec, 'type' | 'spi'>) => s.spi ?? STITCH_INFO[s.type].spi;
/** stitch length in cm from stitches per inch, held to a range the eye can read in 3D (2.0 to 4.2 mm) */
export const stitchLengthCm = (s: Pick<StitchSpec, 'type' | 'spi'>) => Math.max(0.2, Math.min(0.42, 2.54 / spiOf(s)));
/** needle rows drawn: the cover types fix theirs */
export const needlesOf = (s: Pick<StitchSpec, 'type' | 'needles'>): number => (s.type === '406' ? 2 : s.type === '605' ? 3 : s.type === 'bartack' ? 1 : s.needles ?? 1);

const defaultThread = (t: StitchType, knit: boolean): ThreadType => (knit && (stitchOverlock(t) || stitchCover(t) || t === '607') ? 'textured-nylon' : 'poly-core');

/** the thread of a spec as the tech pack words it: type and ticket */
export function threadTicket(s: StitchSpec): string {
  const th = THREAD_INFO[s.thread ?? 'poly-core'];
  const t = s.purpose === 'design' ? th.topstitch : th.construction;
  const loop = stitchOverlock(s.type) || stitchCover(s.type) || s.type === '607' || s.type === '401';
  if (loop && (s.thread ?? 'poly-core') === 'textured-nylon') return `${th.name} loopers (${t}), polyester core spun needles (Tex 27)`;
  return `${th.name}, ${t}`;
}

/* ---------- colour ---------- */

function rgb(h: string): [number, number, number] {
  const s = /^#[0-9a-f]{6}$/i.test(h) ? h.slice(1) : '808080';
  return [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16)];
}
const hex = (c: number[]) => '#' + c.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
const lum = (c: number[]) => (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) / 255;

/** A tone of the fabric that reads as thread without standing out: a little darker, or a little lighter on very dark cloth. */
export function tonalThread(fabricHex: string, amount = 0.12): string {
  const c = rgb(fabricHex);
  return lum(c) > 0.2 ? hex(c.map((v) => v * (1 - amount))) : hex(c.map((v) => v + (255 - v) * (amount + 0.04)));
}

/** CSS colour of a stitch's thread on a fabric colour: tonal for 'match', the chosen colour otherwise. */
export function threadColor(s: Pick<StitchSpec, 'colorMode' | 'color'>, fabricHex: string, face: StitchFace = 'outside'): string {
  if (s.colorMode === 'custom' && s.color) return s.color;
  return tonalThread(fabricHex, face === 'inside' ? 0.08 : 0.12);
}

/** how strongly a stitch is drawn: construction stitching sits back, design topstitching is meant to be seen */
export const stitchStrength = (s: Pick<StitchSpec, 'purpose'>) => (s.purpose === 'design' ? 1 : 0.7);

/** the colour as the tech pack words it */
export const colourWords = (s: Pick<StitchSpec, 'colorMode' | 'color'>) => (s.colorMode === 'custom' && s.color ? s.color.toUpperCase() : 'Matched to fabric');

/* ---------- what a spec looks like ---------- */

export interface StitchRow {
  look: StitchLook;
  face: StitchFace;
  /** distance from the line the stitch follows, into the piece (cm); the centre of the row */
  off: number;
  /** width of the drawn ribbon (cm) */
  width: number;
  /** length of one repeat of the look along the line (cm) */
  period: number;
  /** thread thickness (cm), 0.25 to 0.45 mm */
  thick: number;
}

/** repeats per stitch length of each look, or a fixed length in cm when negative */
const REPEAT: Record<StitchLook, number> = { lock: 1, chain: 1, zig: 2, ovl: 1, ovl4: 1, safety: 1.2, cover: 2, dot: 2.5, tack: 3, ladder: 1, flatloop: 1, satin: -0.06, bind: -1, pink: -0.5 };
export const lookPeriod = (look: StitchLook, len: number) => (REPEAT[look] < 0 ? -REPEAT[look] : REPEAT[look] * len);

/** thread thickness in cm */
export const threadThick = (s: Pick<StitchSpec, 'purpose' | 'thread'>) => (s.purpose === 'design' ? 0.045 : 0.03);

/**
 * The rows a spec draws, relative to the line it follows (off 0 is on the line). For a seam join the seam stitch itself
 * sits between the plies: only overlock, cover, flatlock, zigzag and bartack show, plus what the finish adds inside.
 */
export function stitchRows(s: StitchSpec, kind: StitchKind): StitchRow[] {
  const len = stitchLengthCm(s), th = threadThick(s), n = needlesOf(s);
  const row = (look: StitchLook, face: StitchFace, off: number, width: number): StitchRow => ({ look, face, off, width, period: lookPeriod(look, len), thick: th });
  const lockW = th / 0.38;
  const gauge = s.type === '605' ? 0.32 : 0.6;
  const spanN = (n - 1) * gauge;
  const needleRows = (look: StitchLook, face: StitchFace) => Array.from({ length: n }, (_, i) => row(look, face, i * gauge, look === 'chain' ? lockW * 1.7 : lockW));
  const out: StitchRow[] = [];
  const seam = kind === 'seam';
  // a buttonhole is a ring of dense satin stitches round the slot, the same on both faces
  if (kind === 'buttonhole') return [row('satin', 'outside', 0, 0.16), row('satin', 'inside', 0, 0.16)];
  switch (s.type) {
    case '301': if (!seam) out.push(...needleRows('lock', 'outside')); out.push(...(n > 1 && !seam ? [row('cover', 'inside', spanN / 2, spanN + 0.2)] : [row('lock', 'inside', 0, lockW)])); break;
    case '401': if (!seam) out.push(...needleRows('lock', 'outside')); out.push(...needleRows('chain', 'inside')); break;
    case '406': case '605': out.push(...needleRows('lock', 'outside'), row('cover', 'inside', spanN / 2, spanN + 0.22)); break;
    case '504': out.push(row('ovl', 'inside', 0.24, 0.4)); break;
    case '514': out.push(row('ovl4', 'inside', 0.32, 0.62)); break;
    case '516': out.push(row('safety', 'inside', 0.46, 0.88)); break;
    case '103': if (!seam) out.push(row('dot', 'outside', 0, lockW * 0.8)); out.push(row('tack', 'inside', 0, lockW * 1.4)); break;
    case '304': out.push(row('zig', 'outside', 0.17, 0.36), row('zig', 'inside', 0.17, 0.36)); break;
    case '607': out.push(row('ladder', 'outside', 0.2, 0.42), row('flatloop', 'inside', 0.2, 0.42)); break;
    case 'bartack': out.push(row('satin', 'outside', 0, 0.24), row('satin', 'inside', 0, 0.24)); break;
  }
  if (seam && !stitchOverlock(s.type) && !stitchCover(s.type) && s.type !== '607' && s.type !== '304' && s.type !== 'bartack') {
    // a plain lock or chain seam: the finish is what shows
    const f = s.finish ?? 'overlocked';
    if (f === 'flat-felled') {
      out.length = 0;
      out.push(row('lock', 'outside', 0.15, lockW), row('lock', 'outside', 0.75, lockW), row(s.type === '401' ? 'chain' : 'lock', 'inside', 0.45, s.type === '401' ? lockW * 1.7 : lockW));
    } else if (f === 'overlocked') out.push(row('ovl', 'inside', 0.38, 0.4));
    else if (f === 'bound' || f === 'hong-kong') out.push(row('bind', 'inside', 0.4, f === 'bound' ? 0.8 : 0.55));
    else if (f === 'pinked') out.push(row('pink', 'inside', 0.4, 0.26));
    else if (f === 'french') out.push(row('lock', 'inside', 0.28, lockW), row('lock', 'inside', 0.6, lockW));
  }
  return out;
}

/** true when a spec draws something on the outside face: what a maker would see on the finished garment */
export const showsOutside = (s: StitchSpec, kind: StitchKind) => stitchRows(s, kind).some((r) => r.face === 'outside');

/* ---------- the style's own choices ---------- */

const hasDenim = (st: Style) => st.family === 'pants' && !!st.details.topstitch && st.details.topstitch.color !== 'match';
const isKnit = (st: Style) => !!st.details.rib;
/** the contrast thread colour of a style (jeans gold), or undefined when its thread matches the cloth */
const contrastOf = (st: Style) => (st.details.topstitch && st.details.topstitch.color !== 'match' ? st.details.topstitch.color : undefined);

/** class of a seam from its id: 'shoulder', 'side', 'armhole', 'inseam', 'collar', 'neckband' and so on; 'custom' for a seam the designer sewed */
export function seamClass(id: string): string {
  if (/^sleeve-cap/.test(id)) return 'armhole';
  if (/-join/.test(id)) return 'join';
  return /^(shoulder|side|underarm|outseam|inseam|crotch|dart|crown|strap|placket|cuff|waistband|brim|neckband|collar|visor|back)/.exec(id)?.[1] ?? 'custom';
}

const spec = (type: StitchType, o: Partial<StitchSpec> = {}): StitchSpec => ({ type, ...o });

/** the style's stitch for a seam join */
function seamDefault(st: Style, id: string): StitchSpec {
  const c = seamClass(id), fam = st.family;
  if (isKnit(st)) return spec('514', { finish: 'overlocked', thread: 'textured-nylon' });
  if (c === 'join') return spec('301', { finish: 'raw' });
  if (c === 'strap') return spec('304', { finish: 'raw' });
  if (c === 'collar' || c === 'cuff' || c === 'waistband' || c === 'brim' || c === 'visor' || c === 'placket') return spec('301', { finish: 'raw' });
  if (fam === 'shirt') return c === 'side' || c === 'underarm' || c === 'armhole' ? spec('301', { finish: 'flat-felled' }) : spec('301', { finish: 'overlocked' });
  if (fam === 'jacket') return c === 'shoulder' || c === 'armhole' ? spec('301', { finish: 'bound' }) : spec('301', { finish: 'overlocked' });
  if (fam === 'pants') {
    if (hasDenim(st)) {
      if (c === 'inseam') return spec('401', { finish: 'flat-felled', spi: 9 });
      if (c === 'outseam') return spec('504', { finish: 'overlocked' });
      if (c === 'crotch' && id === 'crotch-back') return spec('516', { finish: 'overlocked' });
    }
    return spec('301', { finish: 'overlocked' });
  }
  // hats: lockstitch with taped seams
  return spec('301', { finish: 'bound' });
}

/** the style's topstitch beside a seam, or null when the seam has none */
function topDefault(st: Style, id: string): StitchSpec | null {
  const c = seamClass(id), fam = st.family, d = st.details;
  const needles = (d.topstitch?.needles ?? 1) as 1 | 2;
  if (isKnit(st)) {
    if (fam === 'tee' && c === 'neckband') return spec('406', { purpose: 'construction', thread: 'textured-nylon' });
    if (fam === 'polo' && (c === 'collar' || c === 'placket')) return spec('301', { purpose: 'construction' });
    if (fam === 'pants' && c === 'waistband') return spec('406', { purpose: 'construction', thread: 'textured-nylon' });
    return null;
  }
  if (fam === 'shirt') return c === 'collar' || c === 'cuff' ? spec('301', { purpose: 'construction', spi: 12 }) : null;
  if (fam === 'jacket') return c === 'collar' ? spec('301', { purpose: 'construction', needles: 2 }) : c === 'shoulder' || c === 'side' || c === 'armhole' ? spec('301', { purpose: 'construction' }) : null;
  if (fam === 'pants') {
    if (hasDenim(st)) return c === 'outseam' || c === 'waistband' ? spec('301', { purpose: 'design', colorMode: 'custom', color: contrastOf(st), spi: 8 }) : null;
    return c === 'waistband' ? spec('301', { purpose: 'construction' }) : null;
  }
  if (c === 'crown') return spec('301', { purpose: 'construction', needles });
  return null;
}

/** the style's stitch for a hem (a free edge of a body piece) */
function hemDefault(st: Style): StitchSpec {
  const n = (st.details.hem?.needles ?? 1) as 1 | 2;
  if (isKnit(st)) return spec('406', { thread: 'textured-nylon' });
  if (st.family === 'pants' && hasDenim(st)) return spec('401', { needles: n, purpose: 'design', colorMode: 'custom', color: contrastOf(st), spi: 9 });
  if (st.family === 'pants') return spec('103', { spi: 8 });
  return spec('301', { needles: n });
}

/** the style's stitch where it has one for this place, or null */
export function defaultStitch(style: StyleId, ctx: StitchCtx): StitchSpec | null {
  const st = styleById(migrateGarment(style));
  const gold = contrastOf(st);
  const design = gold ? ({ purpose: 'design', colorMode: 'custom', color: gold, spi: 8 } as const) : {};
  let s: StitchSpec | null = null;
  switch (ctx.kind) {
    case 'seam': s = seamDefault(st, ctx.id); break;
    case 'topstitch': s = topDefault(st, ctx.id); break;
    case 'hem': s = st.details.hem ? hemDefault(st) : null; break;
    // the free edge of a knit neckband or cuff folds inside: nothing to stitch
    case 'edge': s = isKnit(st) && ctx.id !== 'collar' ? null : spec('301', { needles: 1, ...design }); break;
    case 'brim': s = spec('301', { needles: 3, purpose: 'design' }); break;
    case 'pocket': case 'fly': s = spec('301', { needles: (st.details.topstitch?.needles ?? 1) as 1 | 2, ...design }); break;
    case 'buttonhole': s = spec('304', { spi: 20 }); break;
    case 'bartack': s = spec('bartack', { ...(gold ? { purpose: 'design', colorMode: 'custom', color: gold } : {}) }); break;
  }
  return s ? complete(s, isKnit(st)) : null;
}

/** fills what a spec leaves out: purpose, colour mode, thread, stitches per inch, needles */
function complete(s: StitchSpec, knit: boolean): StitchSpec {
  return { ...s, purpose: s.purpose ?? 'construction', colorMode: s.colorMode ?? 'match', thread: s.thread ?? defaultThread(s.type, knit), spi: s.spi ?? STITCH_INFO[s.type].spi, ...(s.type === '301' || s.type === '401' || s.type === '304' ? { needles: s.needles ?? 1 } : {}) };
}

/**
 * The stitch at a place: the style's default with the designer's change (Edits.stitches[key]) laid over it. Null when
 * there is none: a topstitch layer the style does not have, or one the designer turned off.
 */
export function resolveStitch(style: StyleId, key: string, ctx: StitchCtx, edits?: Pick<Edits, 'stitches'>): StitchSpec | null {
  const base = defaultStitch(style, ctx);
  const ov = edits?.stitches?.[key];
  if (ov?.off) return null;
  if (!ov) return base;
  const { off: _off, ...rest } = ov;
  const clean = Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined)) as Partial<StitchSpec>;
  const knit = isKnit(styleById(migrateGarment(style)));
  if (!base) return clean.type ? complete({ type: clean.type, purpose: 'design', ...clean }, knit) : null;
  // a new type brings its own thread and stitches per inch unless the designer set them as well
  const swapped = clean.type && clean.type !== base.type;
  const merged: StitchSpec = { ...base, ...(swapped ? { spi: undefined, thread: undefined, needles: undefined } : {}), ...clean };
  return complete(merged, knit);
}

/** short name of a spec for lists: '514 4-thread overlock' */
export const stitchName = (s: Pick<StitchSpec, 'type'>) => (s.type === 'bartack' ? 'Bartack' : `${s.type} ${STITCH_INFO[s.type].name}`);

/** the text a spec's purpose is given in the tech pack */
export const purposeWords = (s: Pick<StitchSpec, 'purpose'>) => (s.purpose === 'design' ? 'Design topstitch (visible)' : 'Construction, tonal (not a design detail)');

/** the key of each kind of place in Edits.stitches */
export const stitchKey = (kind: StitchKind, id: string) => (kind === 'seam' ? id : kind === 'topstitch' ? `top:${id}` : kind === 'pocket' || kind === 'fly' || kind === 'buttonhole' || kind === 'bartack' ? kind : `${kind}:${id}`);
