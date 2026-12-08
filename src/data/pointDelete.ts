// Deleting a point from a pattern piece, drafted points included.
//
// A point can go when nothing that cannot be repaired hangs on it:
//  - a point inside a seam edge: the seam simply spans the new, longer edge (seams are edges between their end
//    points, src/sim/seams.ts, so they still sew; the seam report shows any length change as usual)
//  - a pleat on the edge after the point: moved onto the merged edge at the same place
// It is refused, with a plain reason, when the point
//  - ends a built-in seam, a seam the person added, or a contrast edge (the seam would lose its end)
//  - is a landmark (tag) a measurement or the 3D fit reads, or a drafted point the 3D fit places pieces by
//  - would leave fewer than 3 points
// With symmetry on the mirrored partner goes too, and with total symmetry the mating point on the other piece (and its
// mirror). A partner that cannot go stays (the notice says so); the point the person picked decides the refusal.

import type { PPoint } from '../lib/geometry';
import type { Piece } from './presets';
import type { Edits, EdgeRef, Pleat } from './edits';
import { migrateGarment, type StyleId } from './catalog';
import { builtinSeams } from '../sim/seams';
import { matingPoint } from './symmetry';

export interface DeleteOpts { symmetry?: boolean; totalSymmetry?: boolean }
export type DeletePlan =
  | { ok: true; pieces: Piece[]; edits: Edits; removed: { pieceId: string; pointId: string }[]; notice?: string }
  | { ok: false; reason: string };

/** names of landmarks in plain words, for the refusal */
const TAG_NAMES: Record<string, string> = {
  hps: 'high point shoulder', shoulder: 'shoulder point', underarm: 'underarm', waist: 'waist', waistC: 'centre waist',
  hem: 'hem', hip: 'hip', crotch: 'crotch', knee: 'knee', cuff: 'cuff', cfHem: 'centre front hem', cfNeck: 'centre front neck',
  edgeHem: 'front edge at the hem', edgeNeck: 'front edge at the neck', tip: 'collar tip', nb: 'neckband end',
  pl: 'placket edge', c: 'cuff end', wb: 'waistband end', band: 'band', visorEnd: 'visor end', placket: 'placket base',
};
/** drafted points the 3D arrangement reads directly by key (src/sim/setup.ts, src/data/construction.ts, src/sim/seams.ts) */
const ENGINE_KEYS = new Set(['collar.0', 'collar.3', 'front.0', 'back.0', 'front.11', 'brim.6', 'headband.3', 'headband.4']);

const lc = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

/** Why this one point cannot be deleted, or null when it can. */
export function deleteBlock(style: StyleId, pieces: Piece[], edits: Edits, pieceId: string, pointId: string): string | null {
  const piece = pieces.find((p) => p.id === pieceId);
  const pt = piece?.points.find((q) => q.id === pointId);
  if (!piece || !pt) return 'This point is no longer there.';
  // a side edited on its own (src/data/split.ts) shares point ids with the piece it was split from
  const baseId = piece.splitOf ?? piece.id;
  const ends = (e: EdgeRef) => (e.pieceId === baseId || e.pieceId === piece.id) && (e.fromId === pointId || e.toId === pointId);
  for (const s of builtinSeams(migrateGarment(style), pieces, edits)) {
    if ([...s.a, ...s.b].some(ends)) return `This point joins the ${lc(s.label)}, move it instead.`;
  }
  if (edits.customSeams.some((c) => ends(c.a) || ends(c.b))) return 'This point ends a seam you added, move it instead or remove that seam first.';
  if ((edits.edgeTrims ?? []).some((t) => ends(t.edge))) return 'This point ends a contrast edge, move it instead or remove the edge first.';
  if (pt.tag) {
    const name = TAG_NAMES[pt.tag] ?? 'landmark';
    const spec = piece.specs.find((s) => ('tag' in s && s.tag === pt.tag) || ('tags' in s && s.tags.includes(pt.tag!)));
    return spec ? `This point marks the ${lc(spec.label)} measurement, move it instead.` : `This point is the ${name} mark the 3D fit uses, move it instead.`;
  }
  if (pt.key && ENGINE_KEYS.has(pt.key)) return 'The 3D fit places this piece by this point, move it instead.';
  return null;
}

/** Points that go with this one: its mirror (symmetry) and the mating point on the other piece and its mirror (total). */
export function deletePartners(style: StyleId, pieces: Piece[], pieceId: string, pointId: string, o: DeleteOpts): { pieceId: string; pointId: string }[] {
  const out: { pieceId: string; pointId: string }[] = [];
  const mirrorOf = (pid: string, id: string) => {
    const q = pieces.find((p) => p.id === pid)?.points.find((z) => z.id === id);
    if (q?.mirror && q.mirror !== id) out.push({ pieceId: pid, pointId: q.mirror });
  };
  if (o.symmetry || o.totalSymmetry) mirrorOf(pieceId, pointId);
  if (o.totalSymmetry) {
    const m = matingPoint(style, pieces, pieceId, pointId);
    if (m) { out.push(m); mirrorOf(m.pieceId, m.pointId); }
  }
  return out;
}

/** Straight distance between consecutive outline points i and i + 1 (for moving a pleat's parameter onto a merged edge). */
const chord = (pts: PPoint[], i: number) => { const a = pts[i], b = pts[(i + 1) % pts.length]; return Math.hypot(b.x - a.x, b.y - a.y); };

/** Pleats on the two edges either side of a deleted point, moved onto the merged edge at the same place. */
function movePleats(pleats: Pleat[], piece: Piece, pointId: string): Pleat[] {
  const pts = piece.points, n = pts.length, i = pts.findIndex((q) => q.id === pointId);
  if (i < 0) return pleats;
  const iPrev = (i - 1 + n) % n, prev = pts[iPrev];
  const L1 = chord(pts, iPrev), L2 = chord(pts, i), L = L1 + L2 || 1;
  return pleats.map((pl) => {
    if (pl.pieceId !== piece.id && pl.pieceId !== piece.splitOf) return pl;
    if (pl.pointId === prev.id) return { ...pl, t: (pl.t * L1) / L };
    if (pl.pointId === pointId) return { ...pl, pointId: prev.id, t: (L1 + pl.t * L2) / L };
    return pl;
  });
}

/** Work out a delete: the new pieces and edits, or the reason it cannot be done. */
export function planDelete(style: StyleId, pieces: Piece[], edits: Edits, pieceId: string, pointId: string, o: DeleteOpts = {}): DeletePlan {
  const why = deleteBlock(style, pieces, edits, pieceId, pointId);
  if (why) return { ok: false, reason: why };
  const kept: string[] = [];
  const drop = [{ pieceId, pointId }];
  for (const d of deletePartners(style, pieces, pieceId, pointId, o)) {
    if (drop.some((x) => x.pieceId === d.pieceId && x.pointId === d.pointId)) continue;
    if (deleteBlock(style, pieces, edits, d.pieceId, d.pointId)) kept.push(d.pieceId);
    else drop.push(d);
  }
  const byPiece = new Map<string, Set<string>>();
  for (const d of drop) (byPiece.get(d.pieceId) ?? byPiece.set(d.pieceId, new Set()).get(d.pieceId)!).add(d.pointId);
  for (const [pid, ids] of byPiece) {
    const p = pieces.find((q) => q.id === pid)!;
    if (p.points.length - ids.size < 3) {
      if (pid === pieceId) return { ok: false, reason: 'A piece needs at least 3 points.' };
      byPiece.delete(pid);
    }
  }
  let pleats = edits.pleats;
  const out = pieces.map((p) => {
    // a side split off follows its piece (same point ids), and the piece follows a split side
    const ids = byPiece.get(p.id) ?? (p.splitOf ? byPiece.get(p.splitOf) : undefined);
    if (!ids) return p;
    let cur = p;
    for (const id of ids) {
      if (!cur.points.some((q) => q.id === id)) continue;
      pleats = movePleats(pleats, cur, id);
      cur = { ...cur, points: cur.points.filter((q) => q.id !== id) };
    }
    return { ...cur, points: cur.points.map((q) => (q.mirror && ids.has(q.mirror) ? { ...q, mirror: null } : q)) };
  });
  const removed = [...byPiece].flatMap(([pid, ids]) => [...ids].map((id) => ({ pieceId: pid, pointId: id })));
  const notice = kept.length ? 'Its partner point on the other side joins a seam or marks a measurement, so it was kept.' : undefined;
  return { ok: true, pieces: out, edits: pleats === edits.pleats ? edits : { ...edits, pleats }, removed, ...(notice ? { notice } : {}) };
}
