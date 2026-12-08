// Saved designs outlive the code that wrote them. Everything read from storage, a backup or a shared file goes through
// repairProject first: every missing field gets a default at every level, wrong types are coerced, and entries that
// cannot be repaired are dropped and listed. It never throws. migrateProject (src/store.ts) then applies the structural
// upgrades (style trims, split fronts) on the repaired project.
//
// Rule: every new field on Project, Piece, Body, Edits or Attachment is optional or has a default here, and
// tests/compat.ts must pass.

import type { Project, Note } from '../store';
import type { Piece, PieceFabric } from '../data/presets';
import { makePreset } from '../data/presets';
import { CATALOG, migrateGarment, styleById, type StyleId } from '../data/catalog';
import { EMPTY_EDITS, type Attachment, type Band, type CustomSeam, type EdgeRef, type EdgeTrim, type Edits, type GarmentFinish, type Pleat } from '../data/edits';
import { ALL_KINDS } from '../data/finish';
import { FABRICS, type FabricPattern } from '../data/fabrics';
import { DEFAULT_BODY, FEMALE_BODY, type Body } from '../three/body';
import { MAIN_ESTIMATED, type MainEstimated } from '../data/bodyEstimate';
import { uid } from './units';

/** Bump when the stored shape changes in a way old code could not read. Stamped on every save. */
export const SCHEMA_VERSION = 1;

export interface Repair {
  /** the repaired project, or null when nothing usable is left (not an object, no garment to rebuild) */
  project: Project | null;
  /** plain sentences: what was removed or replaced because it could not be repaired */
  dropped: string[];
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const str = (v: unknown): v is string => typeof v === 'string';

/** Field rules. A rule with a default fills a missing or wrong field; an optional rule removes a wrong one. */
type Rule = { k: 'n' | 's' | 'b' | 'e' | 'ns' | 'ss' | 'pt' | 'o' | 'any'; d?: unknown; vals?: readonly unknown[]; opt?: boolean };
const N = (d: number): Rule => ({ k: 'n', d });
const S = (d: string): Rule => ({ k: 's', d });
const B = (d: boolean): Rule => ({ k: 'b', d });
const E = (vals: readonly unknown[], d: unknown): Rule => ({ k: 'e', vals, d });
const oN: Rule = { k: 'n', opt: true };
const oS: Rule = { k: 's', opt: true };
const oB: Rule = { k: 'b', opt: true };
const oE = (vals: readonly unknown[]): Rule => ({ k: 'e', vals, opt: true });
const oNs: Rule = { k: 'ns', opt: true };
const oSs: Rule = { k: 'ss', opt: true };
const oPts: Rule = { k: 'pt', opt: true };
const oObj: Rule = { k: 'o', opt: true };

const okType = (v: unknown, r: Rule): boolean => {
  switch (r.k) {
    case 'n': return fin(v);
    case 's': return str(v);
    case 'b': return typeof v === 'boolean';
    case 'e': return r.vals!.includes(v);
    case 'ns': return Array.isArray(v) && v.every(fin);
    case 'ss': return Array.isArray(v) && v.every(str);
    case 'pt': return Array.isArray(v) && v.every((p) => isObj(p) && fin(p.x) && fin(p.y));
    case 'o': return isObj(v);
    default: return true;
  }
};

/** Copy of `o` with the rules applied; fields without a rule are kept as they are (newer or unknown fields survive). */
function fix(o: Obj, rules: Record<string, Rule>): Obj {
  const out: Obj = { ...o };
  for (const [key, r] of Object.entries(rules)) {
    const v = o[key];
    if (v !== undefined && v !== null && okType(v, r)) continue;
    if (r.d !== undefined) out[key] = typeof r.d === 'function' ? (r.d as () => unknown)() : r.d;
    else delete out[key];
  }
  return out;
}

const pt = (v: unknown): { x: number; y: number } | null => (isObj(v) && fin(v.x) && fin(v.y) ? { x: v.x, y: v.y } : null);

// ---- value lists (the string unions of src/data/edits.ts) ----
const SHAPES = ['rect', 'rounded', 'circle', 'triangle', 'star', 'star4', 'heart', 'hexagon', 'shield', 'chevron', 'stripe', 'bolt', 'cross', 'diamond', 'ring', 'text', 'image', 'path'];
const KINDS = ['pocket', 'patch', 'applique', 'strap', 'embroidery', 'print', 'hardware', 'label'];
const OUTLINES = ['rect', 'rounded', 'pointed', 'circle', 'shield', 'shape', 'custom'];
const SHEENS = ['matte', 'satin', 'glossy', 'metallic'];
const HW_TYPES = ['rivet', 'eyelet', 'stud', 'button', 'snap', 'zipper'];
const FINISHES = ['silver', 'brass', 'copper', 'gunmetal', 'black', 'white'];
const LABEL_TYPES = ['woven', 'printed', 'satin', 'cotton', 'leather', 'rubber'];
const SEWN = ['ends', 'all-round', 'folded-loop'];
const PRESETS = ['none', 'light', 'mid', 'dark', 'vintage'];

type Ctx = { dropped: string[]; pieces: Piece[] };
const drop = (c: Ctx, what: string) => { c.dropped.push(what); };

// ---- fabric ----
function fixPattern(v: unknown): FabricPattern | undefined {
  if (!isObj(v) || !str(v.id)) return undefined;
  if (!Array.isArray(v.colors) || !v.colors.length || !v.colors.every(str)) return undefined;
  if (v.id === 'custom' && !(isObj(v.motif) && fin(v.motif.aspect))) return undefined;
  const o = fix(v, {
    scale: N(8), rotation: N(0), method: oE(['printed', 'woven']), motif: oObj, layout: oS, motifScale: oN, recolor: oSs, opacity: oN,
    offsetX: oN, offsetY: oN, hidden: oNs,
  });
  return o as unknown as FabricPattern;
}

function fixFabric(v: unknown, fallback: string, c: Ctx, what: string): PieceFabric {
  const o = isObj(v) ? v : {};
  const known = str(o.id) && FABRICS.some((f) => f.id === o.id);
  if (!known) drop(c, `${what}: unknown fabric, replaced with the style's default`);
  const f = fix(o, { id: S(fallback), color: N(0), hex: oS, sheen: oE(SHEENS) });
  if (!known) f.id = fallback;
  const fab = FABRICS.find((x) => x.id === f.id);
  if (fab && (!Number.isInteger(f.color) || (f.color as number) < 0 || (f.color as number) >= fab.colors.length)) f.color = 0;
  const p = fixPattern(o.pattern);
  if (p) f.pattern = p; else delete f.pattern;
  return f as unknown as PieceFabric;
}

const fixLining = (v: unknown) => (isObj(v) && str(v.id) && FABRICS.some((f) => f.id === v.id) ? (fix(v, { color: N(0), hex: oS }) as { id: string; color: number; hex?: string }) : undefined);

// ---- body ----
const BODY_NUMS = ['height', 'chest', 'waist', 'hips', 'shoulder', 'arm', 'inseam', 'neck'] as const;
const BODY_OPT = ['thigh', 'knee', 'calf', 'bicep', 'wrist', 'ankle', 'head', 'underbust', 'highHip', 'shoulderSlope', 'backLength'] as const;
export function fixBody(v: unknown): Body {
  const o = isObj(v) ? v : {};
  const base = o.sex === 'female' ? FEMALE_BODY : DEFAULT_BODY;
  const out: Body = { ...base };
  if (o.sex === 'male' || o.sex === 'female') out.sex = o.sex; else delete out.sex;
  for (const k of BODY_NUMS) if (fin(o[k]) && (o[k] as number) > 0) out[k] = o[k] as number;
  for (const k of BODY_OPT) if (fin(o[k]) && (o[k] as number) > 0) out[k] = o[k] as number; else delete out[k];
  // which main measurements are estimates: only from the save (a body saved before estimates existed was all typed)
  delete out.est;
  if (Array.isArray(o.est)) {
    const est = (o.est as unknown[]).filter((k): k is MainEstimated => typeof k === 'string' && (MAIN_ESTIMATED as readonly string[]).includes(k));
    if (est.length) out.est = [...new Set(est)];
  }
  return out;
}

// ---- pieces ----
const specOk = (d: unknown): boolean => {
  if (!isObj(d) || !str(d.label)) return false;
  switch (d.kind) {
    case 'slice': case 'mirror': return str(d.tag);
    case 'dist': case 'vdist': return Array.isArray(d.tags) && d.tags.length === 2 && d.tags.every(str);
    case 'length': return true;
    default: return false;
  }
};

function fixPieces(v: unknown, garment: StyleId, body: Body, c: Ctx): Piece[] {
  if (!Array.isArray(v)) return [];
  // what this version drafts for the style: the source of a role or measurement list an old piece does not have
  let ref: Piece[] | null = null;
  const draftOf = (name: string | undefined, role: string | undefined) => {
    ref ??= makePreset(garment, body);
    return ref.find((q) => name !== undefined && q.name === name && (role === undefined || q.role === role)) ?? ref.find((q) => role !== undefined && q.role === role);
  };
  const out: Piece[] = [];
  const ids = new Set<string>();
  v.forEach((raw, i) => {
    if (!isObj(raw)) { drop(c, `pattern piece ${i + 1} was damaged and was removed`); return; }
    const name = str(raw.name) ? raw.name : `piece ${i + 1}`;
    const pts: Obj[] = [];
    const seen = new Set<string>();
    for (const q of Array.isArray(raw.points) ? raw.points : []) {
      if (!isObj(q) || !fin(q.x) || !fin(q.y)) continue;
      let id = str(q.id) && q.id ? q.id : uid();
      if (seen.has(id)) id = uid();
      seen.add(id);
      pts.push({ ...fix(q, { smooth: B(false), tag: oS, key: oS }), id, x: q.x, y: q.y, mirror: q.mirror === null || str(q.mirror) ? q.mirror ?? null : null });
    }
    if (pts.length < 3) { drop(c, `"${name}" had no usable outline and was removed`); return; }
    // a mirror partner that no longer exists is read as "on the axis"
    for (const q of pts) if (str(q.mirror) && !seen.has(q.mirror)) q.mirror = null;
    let id = str(raw.id) && raw.id ? raw.id : uid();
    if (ids.has(id)) id = uid();
    ids.add(id);
    const role = str(raw.role) && raw.role ? raw.role : draftOf(str(raw.name) ? raw.name : undefined, undefined)?.role ?? 'custom';
    const o = fix(raw, { name: S(name), role: S(role), cut: N(1), symmetric: B(false), elastic: oN, splitOf: oS, side: oN, splitSides: oNs, placement: oObj });
    const off = pt(raw.offset);
    const piece: Obj = { ...o, id, points: pts, offset: off ?? { x: 0, y: 0 }, fabric: fixFabric(raw.fabric, styleById(garment).defaultFabric, c, `"${name}"`) };
    const specs = Array.isArray(raw.specs) ? raw.specs.filter(specOk) : null;
    // measurements an old piece lacks (or lost) come from this version's draft of the same piece
    piece.specs = specs && specs.length === (raw.specs as unknown[]).length ? specs : draftOf(name, role)?.specs ?? specs ?? [];
    out.push(piece as unknown as Piece);
  });
  return out;
}

// ---- edits ----
const edgeOk = (e: unknown, pieces: Piece[]): EdgeRef | null => {
  if (!isObj(e) || !str(e.pieceId) || !str(e.fromId) || !str(e.toId)) return null;
  const p = pieces.find((q) => q.id === e.pieceId);
  if (!p || !p.points.some((q) => q.id === e.fromId) || !p.points.some((q) => q.id === e.toId)) return null;
  return fix(e, { instance: oN }) as unknown as EdgeRef;
};

function fixLayers(v: unknown): Obj[] {
  if (!Array.isArray(v)) return [];
  const out: Obj[] = [];
  for (const l of v) {
    if (!isObj(l) || !SHAPES.includes(l.shape as string)) continue;
    const o = fix(l, {
      id: { k: 's', d: uid }, x: N(0), y: N(0), w: N(1), h: N(1), rotation: N(0), color: S('#000000'),
      opacity: oN, flipX: oB, text: oS, image: oS, path: oS, relief: oN, font: oS, stitch: oS,
    });
    if (Array.isArray(l.clip) && l.clip.every((r) => Array.isArray(r) && r.every((q) => pt(q)))) o.clip = l.clip; else delete o.clip;
    out.push(o);
  }
  return out;
}

function fixHardware(v: unknown): Obj {
  const o = isObj(v) ? v : {};
  const h = fix(o, {
    type: E(HW_TYPES, 'rivet'), finish: E(FINISHES, 'silver'), size: N(0.9), count: oN, spacing: oN, open: oB, outline: oPts,
    holes: { k: 'e', vals: [0, 2, 4, 'shank'], opt: true }, sheen: oE(SHEENS), color: oS, holeStyle: oE(['straight', 'keyhole']), holeDir: oE(['across', 'along']), zipper: oObj,
  });
  if (Array.isArray(o.layers)) h.layers = fixLayers(o.layers); else delete h.layers;
  if (isObj(h.zipper)) {
    h.zipper = fix(h.zipper, {
      teeth: E(['metal', 'coil', 'molded'], 'metal'), tape: S('#222222'), teethColor: oS, puller: E(['standard', 'ring', 'tab', 'cord', 'custom'], 'standard'),
      pullerOutline: oPts, pullerFinish: oE(FINISHES),
    });
    const z = h.zipper as Obj;
    if (Array.isArray(z.pullerLayers)) z.pullerLayers = fixLayers(z.pullerLayers); else delete z.pullerLayers;
  }
  return h;
}

function fixAttachment(raw: unknown, c: Ctx): Attachment | null {
  if (!isObj(raw)) { drop(c, 'an attachment was damaged and was removed'); return null; }
  const label = str(raw.name) ? `"${raw.name}"` : 'an attachment';
  if (!KINDS.includes(raw.kind as string)) { drop(c, `${label} is a kind this version does not know and was removed`); return null; }
  if (!str(raw.pieceId) || !c.pieces.some((p) => p.id === raw.pieceId)) { drop(c, `${label} sat on a piece that no longer exists and was removed`); return null; }
  const a = fix(raw, {
    id: { k: 's', d: uid }, name: S(raw.kind as string), x: N(0), y: N(0), rotation: N(0), w: N(2), h: N(2), outline: E(OUTLINES, 'rect'),
    outlineEdited: oB, alignPattern: oB, shape: oE(SHAPES), text: oS, font: oS, outlineKey: oS, thread: oS, face: oE(['outside', 'inside']), sheen: oE(SHEENS),
    afterWash: oB, instance: oN, block: oB, order: oE(['under', 'over']), blend: oB, blendStrength: oN, builtin: oB, buttonhole: oB, points: oPts,
  });
  if (!(a.w as number > 0)) a.w = 2;
  if (!(a.h as number > 0)) a.h = 2;
  a.layers = fixLayers(raw.layers);
  if (a.outline === 'custom' && !(Array.isArray(a.points) && a.points.length >= 3)) { a.outline = 'rect'; delete a.points; }
  if (a.outline === 'shape' && !a.shape) a.outline = 'rect';
  if (Array.isArray(raw.outlineRings) && raw.outlineRings.every((r) => Array.isArray(r) && r.every((q) => pt(q)))) a.outlineRings = raw.outlineRings; else { delete a.outlineRings; delete a.outlineKey; }
  const host = c.pieces.find((p) => p.id === a.pieceId)!;
  if (isObj(raw.fabric)) a.fabric = fixFabric(raw.fabric, host.fabric.id, c, label); else delete a.fabric;
  const lining = fixLining(raw.lining);
  if (lining) a.lining = lining; else delete a.lining;
  if (a.kind === 'hardware') a.hardware = fixHardware(raw.hardware); else delete a.hardware;
  if (a.kind === 'label') {
    const l = isObj(raw.label) ? raw.label : {};
    a.label = fix(l, { type: E(LABEL_TYPES, 'woven'), sewn: E(SEWN, 'ends'), color: S('#ffffff') });
  } else delete a.label;
  return a as unknown as Attachment;
}

function fixBand(raw: unknown, c: Ctx, i: number): Band | null {
  if (!isObj(raw)) { drop(c, `stripe band ${i + 1} was damaged and was removed`); return null; }
  const stripes = (Array.isArray(raw.stripes) ? raw.stripes : []).flatMap((s) => (isObj(s) && fin(s.height) && s.height > 0 ? [{ height: s.height, color: str(s.color) ? s.color : '#000000' }] : []));
  if (!stripes.length) { drop(c, `stripe band ${i + 1} had no stripes and was removed`); return null; }
  const b = fix(raw, { id: { k: 's', d: uid }, from: E(['shoulder', 'hem'], 'shoulder'), offset: N(0), method: E(['printed', 'woven', 'sewn'], 'printed'), skip: oSs, sheen: oE(SHEENS), angle: oN });
  b.stripes = stripes;
  return b as unknown as Band;
}

function fixTrim(raw: unknown, c: Ctx): EdgeTrim | null {
  const edge = isObj(raw) ? edgeOk(raw.edge, c.pieces) : null;
  if (!isObj(raw) || !edge || !['thread', 'binding', 'piping'].includes(raw.method as string)) { drop(c, 'an edge trim could not be matched to its piece and was removed'); return null; }
  const t = fix(raw, { id: { k: 's', d: uid }, colour: S('#000000'), width: N(0.3), tex: oN, face: oE(['both', 'outside', 'inside']), name: oS });
  t.edge = edge;
  return t as unknown as EdgeTrim;
}

function fixFinish(v: unknown, c: Ctx): GarmentFinish | undefined {
  if (!isObj(v)) return undefined;
  const f = fix(v, { preset: E(PRESETS, 'none'), presetStrength: oN });
  f.pieces = (Array.isArray(v.pieces) ? v.pieces : []).flatMap((pf) => {
    if (!isObj(pf) || !str(pf.pieceId) || !c.pieces.some((p) => p.id === pf.pieceId)) { drop(c, 'wash or distress marks on a missing piece were removed'); return []; }
    const strokes = (Array.isArray(pf.strokes) ? pf.strokes : []).flatMap((s) => (isObj(s) && ALL_KINDS.includes(s.k as never) && Array.isArray(s.p) && s.p.length >= 2 && s.p.length % 2 === 0 && s.p.every(fin) ? [fix(s, { r: N(2), s: N(0.5) })] : []));
    return [{ ...fix(pf, { instance: oN }), strokes }];
  });
  return f as unknown as GarmentFinish;
}

const STITCH_TYPES = ['301', '401', '504', '514', '516', '406', '605', '103', '304', '607', 'bartack'];
const STITCH_FINISHES = ['overlocked', 'french', 'flat-felled', 'bound', 'pinked', 'raw', 'hong-kong'];
/** one stitch change: keeps the fields that are valid, drops the rest (a bad type or colour falls back to the style's) */
function fixStitch(v: Obj): Obj {
  const o: Obj = {};
  if (typeof v.type === 'string' && STITCH_TYPES.includes(v.type)) o.type = v.type;
  if (typeof v.finish === 'string' && STITCH_FINISHES.includes(v.finish)) o.finish = v.finish;
  if (typeof v.spi === 'number' && Number.isFinite(v.spi)) o.spi = Math.max(4, Math.min(24, v.spi));
  if (v.thread === 'poly-core' || v.thread === 'cotton' || v.thread === 'textured-nylon') o.thread = v.thread;
  if (v.colorMode === 'match' || v.colorMode === 'custom') o.colorMode = v.colorMode;
  if (typeof v.color === 'string' && /^#[0-9a-f]{6}$/i.test(v.color)) o.color = v.color;
  if (v.purpose === 'construction' || v.purpose === 'design') o.purpose = v.purpose;
  if (v.needles === 1 || v.needles === 2 || v.needles === 3) o.needles = v.needles;
  if (v.off === true) o.off = true;
  return o;
}

function fixEdits(v: unknown, c: Ctx): Edits {
  const raw: Obj = isObj(v) ? v : {};
  const e: Obj = { ...EMPTY_EDITS, ...fix(raw, {
    collar: oE(['down', 'up']), washSequence: oE(['prewash', 'garment', 'none']), closure: oE(['buttoned', 'open']), builtin: oN, removedBuiltins: oSs, techpackSkip: oSs,
  }) };
  if (isObj(raw.stitches)) {
    const t = Object.entries(raw.stitches).flatMap(([k, v]) => (isObj(v) ? [[k, fixStitch(v)] as const] : []));
    if (t.length) e.stitches = Object.fromEntries(t); else delete e.stitches;
  } else delete e.stitches;
  if (isObj(raw.checkChoices)) e.checkChoices = Object.fromEntries(Object.entries(raw.checkChoices).filter(([, x]) => typeof x === 'string')); else delete e.checkChoices;
  e.attachments = (Array.isArray(raw.attachments) ? raw.attachments : []).flatMap((a) => { const r = fixAttachment(a, c); return r ? [r] : []; });
  e.customSeams = (Array.isArray(raw.customSeams) ? raw.customSeams : []).flatMap((s): CustomSeam[] => {
    const a = isObj(s) ? edgeOk(s.a, c.pieces) : null, b = isObj(s) ? edgeOk(s.b, c.pieces) : null;
    if (!isObj(s) || !a || !b) { drop(c, 'a custom seam could not be matched to its pieces and was removed'); return []; }
    return [{ ...fix(s, { id: { k: 's', d: uid }, flip: oB }), a, b } as unknown as CustomSeam];
  });
  e.detachedSeams = (Array.isArray(raw.detachedSeams) ? raw.detachedSeams : []).filter(str);
  e.pleats = (Array.isArray(raw.pleats) ? raw.pleats : []).flatMap((pl): Pleat[] => {
    const host = isObj(pl) ? c.pieces.find((p) => p.id === pl.pieceId) : undefined;
    if (!isObj(pl) || !host || !host.points.some((q) => q.id === pl.pointId)) { drop(c, 'a pleat could not be matched to its piece and was removed'); return []; }
    return [fix(pl, {
      id: { k: 's', d: uid }, t: N(0.5), depth: N(1), length: N(5), type: E(['knife', 'box', 'inverted'], 'knife'), direction: E([1, -1], 1), spread: oN, instance: oN,
    }) as unknown as Pleat];
  });
  if (Array.isArray(raw.bands)) e.bands = raw.bands.flatMap((b, i) => { const r = fixBand(b, c, i); return r ? [r] : []; }); else delete e.bands;
  if (Array.isArray(raw.edgeTrims)) e.edgeTrims = raw.edgeTrims.flatMap((t) => { const r = fixTrim(t, c); return r ? [r] : []; }); else delete e.edgeTrims;
  if (isObj(raw.insideFabric)) {
    e.insideFabric = Object.fromEntries(Object.entries(raw.insideFabric).flatMap(([pid, f]) => {
      const host = c.pieces.find((p) => p.id === pid);
      return host && isObj(f) ? [[pid, fixFabric(f, host.fabric.id, c, 'an inside fabric')]] : [];
    }));
  } else delete e.insideFabric;
  const finish = fixFinish(raw.finish, c);
  if (finish) e.finish = finish; else delete e.finish;
  return e as unknown as Edits;
}

function fixNotes(v: unknown, c: Ctx): Note[] | undefined {
  if (!Array.isArray(v)) return undefined;
  return v.flatMap((n): Note[] => {
    if (!isObj(n) || !['ink', 'arrow', 'text'].includes(n.kind as string) || !Array.isArray(n.points)) { drop(c, 'a note on the chart was damaged and was removed'); return []; }
    const points = n.points.flatMap((q) => { const p = pt(q); return p ? [p] : []; });
    if (!points.length) { drop(c, 'a note on the chart had no position and was removed'); return []; }
    return [{ ...fix(n, { id: { k: 's', d: uid }, color: S('#000000'), width: N(2), createdAt: N(0), pieceId: oS, instance: oN, text: oS }), points } as unknown as Note];
  });
}

/** The style whose drafted pieces share the most names with these stored ones (a project that lost its style id). */
function inferStyle(rawPieces: unknown): StyleId | null {
  if (!Array.isArray(rawPieces)) return null;
  const names = new Set(rawPieces.flatMap((q) => (isObj(q) && str(q.name) ? [q.name] : [])));
  let best: StyleId | null = null, score = 0;
  for (const s of CATALOG) {
    const n = makePreset(s.id, DEFAULT_BODY).filter((q) => names.has(q.name)).length;
    if (n > score) { best = s.id; score = n; }
  }
  return best;
}

/**
 * Repair anything that claims to be a saved project. Never throws: a surprise anywhere is reported in `dropped` and the
 * rest is kept. `project` is null only when the value is not an object or there is no pattern to rebuild one from.
 */
export function repairProject(raw: unknown): Repair {
  const dropped: string[] = [];
  try {
    if (!isObj(raw)) return { project: null, dropped: ['This is not a saved design.'] };
    const known = str(raw.garment) && (CATALOG.some((s) => s.id === raw.garment) || ['pants', 'shirt', 'tshirt', 't-shirt', 'tee'].includes(raw.garment));
    const garment = known ? migrateGarment(raw.garment as string) : inferStyle(raw.pieces) ?? migrateGarment('');
    const c: Ctx = { dropped, pieces: [] };
    if (!known && str(raw.garment)) drop(c, `the style "${raw.garment}" is not known in this version, so it opens as a ${styleById(garment).name.toLowerCase()}`);
    const body = fixBody(raw.body);
    let pieces = fixPieces(raw.pieces, garment, body, c);
    if (!pieces.length) {
      pieces = makePreset(garment, body);
      drop(c, 'the pattern could not be read, so it was redrafted from the body measurements');
    }
    c.pieces = pieces;
    const p: Obj = {
      ...fix(raw, { id: { k: 's', d: uid }, name: S('Untitled'), linkPattern: B(true), fit: oE(['slim', 'regular', 'relaxed']), updatedAt: { k: 'n', d: Date.now } }),
      garment, pieces, body, schema: SCHEMA_VERSION,
    };
    if (!str(raw.id) || !raw.id) p.id = uid();
    p.edits = fixEdits(raw.edits, c);
    const notes = fixNotes(raw.notes, c);
    if (notes) p.notes = notes; else delete p.notes;
    if (isObj(raw.imported) && fin(raw.imported.at)) p.imported = fix(raw.imported, { from: oS, fileName: oS }); else delete p.imported;
    return { project: p as unknown as Project, dropped };
  } catch (err) {
    return { project: null, dropped: [`This design could not be read (${(err as Error)?.message ?? 'unknown error'}).`] };
  }
}
