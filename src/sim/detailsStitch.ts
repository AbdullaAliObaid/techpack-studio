// Stitching drawn on the simulated cloth (src/data/stitches.ts says what each line is made with). The worker walks the
// boundary of every panel like details.ts always did, but each run now gets the stitch of its place: the seam join (an
// overlock band inside, two felled rows outside), the topstitch beside it, the hem, the trim edge, the brim rows, and
// the pocket, fly, bartack and buttonhole lines of the pattern (stitchLines). Every row is a short list of nodes that
// sit on cloth triangles (barycentric), so the main thread only interpolates three particles per node each frame and
// lays a ribbon between them, drawn with a stitch texture (src/three/detailsStitch.tsx).

import { migrateGarment, styleById, type StyleId } from '../data/catalog';
import type { Edits } from '../data/edits';
import { stitchLines } from '../data/construction';
import type { Piece } from '../data/presets';
import { LOOKS, resolveStitch, stitchKey, stitchRows, stitchStrength, threadColor, type StitchFace, type StitchLook } from '../data/stitches';
import type { Pt } from '../lib/geometry';
import { Locator, outwardSigns, panelHex, TRIM } from './details';
import { builtinSeams } from './seams';
import type { Garment3D } from './setup';

export interface StitchMsg {
  type: 'stitches';
  n: number;
  nodeCount: number;
  /** 3 particle indices and 3 weights per node */
  nodeTri: Uint32Array;
  nodeW: Float32Array;
  /** +1 / -1: the side of the cloth the row lies on (outward normal times the face) */
  nodeSign: Float32Array;
  /** distance along the row from its first node (cm) */
  nodeU: Float32Array;
  rowCount: number;
  /** first node of each row, then the node count at the end */
  rowStart: Uint32Array;
  rowLook: Uint8Array;
  rowFace: Uint8Array; // 0 outside, 1 inside
  rowCol: Uint8Array;
  rowAlpha: Float32Array;
  rowWidth: Float32Array;
  rowPeriod: Float32Array;
  palette: string[];
}

const MAX_NODES = 90000;
/** distance between nodes along a row (cm): the cloth bends slowly compared to this */
const STEP = 0.45;

interface Run { idx: number[]; closed: boolean; sewn: boolean; own: boolean }

/** The stitching of one garment on its cloth. */
export function buildStitches(G: Garment3D, styleIn: StyleId, editsIn?: Edits): StitchMsg {
  const { sim, panels } = G;
  const style = styleById(migrateGarment(styleIn)).id;
  const edits = editsIn ?? G.edits;
  const palette: string[] = [];
  const colIdx = (hex: string) => { let i = palette.indexOf(hex); if (i < 0) { i = palette.length; palette.push(hex); } return i; };

  // sewing partners and the seam each particle is sewn along (a button through its buttonhole is not a seam)
  const fastened = new Set<string>();
  const seamOf = new Map<number, string>();
  for (const [id, ls] of Object.entries(G.seamLinks ?? {})) {
    if (id.startsWith('fasten:')) { for (const [a, b] of ls) { fastened.add(`${a},${b}`); fastened.add(`${b},${a}`); } continue; }
    for (const [a, b] of ls) { seamOf.set(a, id); seamOf.set(b, id); }
  }
  const partners = new Map<number, number[]>();
  for (let c = sim.nStretch; c < sim.ca.length; c++) {
    if (sim.rest[c] !== 0) continue;
    const a = sim.ca[c], b = sim.cb[c];
    if (a === b || fastened.has(`${a},${b}`)) continue;
    (partners.get(a) ?? partners.set(a, []).get(a)!).push(b);
    (partners.get(b) ?? partners.set(b, []).get(b)!).push(a);
  }
  const panelOf = (v: number) => { for (let k = panels.length - 1; k >= 0; k--) if (v >= panels[k].offset) return k; return 0; };
  const locs = panels.map((P) => new Locator(P));
  const signs = outwardSigns(panels, sim.pos);

  // seams that exist in this garment (built in and the designer's own); other links (pleats) are not stitched here
  const pieces: Piece[] = [];
  for (const P of panels) if (!P.attach && !pieces.includes(P.piece)) pieces.push(P.piece);
  const validSeam = new Set([...builtinSeams(style, pieces, edits).map((s) => s.id), ...edits.customSeams.map((c) => c.id)]);

  const nodeTri: number[] = [], nodeW: number[] = [], nodeSign: number[] = [], nodeU: number[] = [];
  const rowStart: number[] = [], rowLook: number[] = [], rowFace: number[] = [], rowCol: number[] = [], rowAlpha: number[] = [], rowWidth: number[] = [], rowPeriod: number[] = [];

  interface RowOpt { look: StitchLook; face: StitchFace; width: number; period: number; color: string; alpha: number }
  /** a row along a pattern-space polyline of panel k, cut where the polyline leaves the mesh */
  const addPath = (k: number, line: Pt[], o: RowOpt) => {
    if (line.length < 2 || nodeSign.length >= MAX_NODES) return;
    const acc = [0];
    for (let i = 1; i < line.length; i++) acc.push(acc[i - 1] + Math.hypot(line[i].x - line[i - 1].x, line[i].y - line[i - 1].y));
    const L = acc[acc.length - 1];
    if (L < 0.4) return;
    const count = Math.max(2, Math.ceil(L / STEP) + 1);
    let seg = 0;
    let chunk: { tri: number[]; w: number[]; u: number[] } | null = null;
    const flush = () => {
      if (chunk && chunk.u.length >= 2) {
        rowStart.push(nodeSign.length); rowLook.push(LOOKS.indexOf(o.look)); rowFace.push(o.face === 'inside' ? 1 : 0); rowCol.push(colIdx(o.color));
        rowAlpha.push(o.alpha); rowWidth.push(o.width); rowPeriod.push(o.period);
        nodeTri.push(...chunk.tri); nodeW.push(...chunk.w); chunk.u.forEach((u) => { nodeU.push(u - chunk!.u[0]); nodeSign.push(signs[k] * (o.face === 'inside' ? -1 : 1)); });
      }
      chunk = null;
    };
    for (let j = 0; j < count; j++) {
      const s = (L * j) / (count - 1);
      while (seg < line.length - 2 && acc[seg + 1] < s) seg++;
      const f = Math.max(0, Math.min(1, (s - acc[seg]) / ((acc[seg + 1] - acc[seg]) || 1)));
      const x = line[seg].x + (line[seg + 1].x - line[seg].x) * f, y = line[seg].y + (line[seg + 1].y - line[seg].y) * f;
      const loc = locs[k].at(x, y);
      if (!loc) { flush(); continue; }
      (chunk ??= { tri: [], w: [], u: [] });
      chunk.tri.push(...loc.tri); chunk.w.push(...loc.w); chunk.u.push(s);
    }
    flush();
  };

  /** the rows of a stitch spec along a run of panel k (pts in pattern space, nrm the inward normals) */
  const emit = (k: number, P: (typeof panels)[number], pts: Pt[], nrm: Pt[], key: string, kind: Parameters<typeof stitchRows>[1], base: number, centre: boolean) => {
    const sp = resolveStitch(style, key, { kind, id: kind === 'seam' || kind === 'topstitch' ? key.replace(/^top:/, '') : P.piece.role }, edits);
    if (!sp) return;
    const rows = stitchRows(sp, kind);
    const outer = rows.filter((r) => r.face === 'outside');
    const shift = centre && outer.length ? -(Math.max(...outer.map((r) => r.off)) / 2) : 0;
    for (const r of rows) {
      const o = Math.max(0, base + shift + r.off);
      const line = pts.map((p, j) => ({ x: p.x + nrm[j].x * o, y: p.y + nrm[j].y * o }));
      addPath(k, line, { look: r.look, face: r.face, width: r.width, period: r.period, color: threadColor(sp, panelHex(P), r.face), alpha: stitchStrength(sp) });
    }
  };

  const d = styleById(style).details;
  panels.forEach((P, k) => {
    if (P.attach) return;
    const { uv, boundary } = P.mesh;
    const N = boundary.length;
    if (N < 6) return;
    const role = P.piece.role as string;
    const trim = TRIM.has(role);
    const pt = (i: number) => uv[boundary[((i % N) + N) % N]];
    const gl = (i: number) => P.offset + boundary[((i % N) + N) % N];

    let area = 0;
    for (let i = 0; i < N; i++) { const a = pt(i), b = pt(i + 1); area += a.x * b.y - b.x * a.y; }
    const side = area >= 0 ? 1 : -1;

    const sewn = Array.from({ length: N }, (_, i) => partners.has(gl(i)));
    const partnerPanel = Array.from({ length: N }, (_, i) => (sewn[i] ? panelOf(partners.get(gl(i))![0]) : -1));
    const W = 2;
    const ang = Array.from({ length: N }, (_, i) => {
      const a = pt(i), p = pt(i - W), q = pt(i + W);
      const ux = a.x - p.x, uy = a.y - p.y, vx = q.x - a.x, vy = q.y - a.y;
      const l = Math.hypot(ux, uy) * Math.hypot(vx, vy);
      return l < 1e-9 ? 0 : Math.acos(Math.max(-1, Math.min(1, (ux * vx + uy * vy) / l)));
    });
    const seamAt = (i: number) => seamOf.get(gl(i)) ?? '';
    const brk = Array.from({ length: N }, (_, i) =>
      (ang[i] > 0.85 && ang[i] > ang[(i + N - 1) % N] && ang[i] >= ang[(i + 1) % N]) ||
      sewn[i] !== sewn[(i + N - 1) % N] ||
      (sewn[i] && sewn[(i + N - 1) % N] && (partnerPanel[i] !== partnerPanel[(i + N - 1) % N] || seamAt(i) !== seamAt((i + N - 1) % N))));

    const runs: Run[] = [];
    const first = brk.findIndex(Boolean);
    const ownVote = (idx: number[]) => {
      let own = 0, other = 0;
      for (const i of idx) {
        const v = gl(i);
        for (const q of partners.get(v) ?? []) {
          const qt = TRIM.has(panels[panelOf(q)].piece.role as string);
          if (!trim && qt) other++;
          else if (trim && !qt) own++;
          else if (v <= q) own++; else other++;
        }
      }
      return own >= other;
    };
    if (first < 0) {
      const idx = Array.from({ length: N }, (_, i) => i);
      runs.push({ idx: [...idx, 0], closed: true, sewn: sewn[0], own: sewn[0] ? ownVote(idx) : false });
    } else {
      let cur = [first];
      for (let s = 1; s <= N; s++) {
        const i = (first + s) % N;
        cur.push(i);
        if (brk[i] || s === N) {
          const sw = sewn[cur[Math.min(1, cur.length - 1)]];
          runs.push({ idx: cur, closed: false, sewn: sw, own: sw ? ownVote(cur) : false });
          cur = [i];
        }
      }
    }

    for (const run of runs) {
      const len = run.idx.reduce((s, i, j) => (j ? s + Math.hypot(pt(i).x - pt(run.idx[j - 1]).x, pt(i).y - pt(run.idx[j - 1]).y) : 0), 0);
      if (len < 4) continue;
      const pts = run.idx.map((i) => pt(i));
      const nrm = pts.map((p, j) => {
        const a = pts[Math.max(0, j - 1)], b = pts[Math.min(pts.length - 1, j + 1)];
        let tx = b.x - a.x, ty = b.y - a.y;
        if (run.closed && (j === 0 || j === pts.length - 1)) { const pa = pt(run.idx[0] - 1), pb = pt(run.idx[0] + 1); tx = pb.x - pa.x; ty = pb.y - pa.y; }
        const l = Math.hypot(tx, ty) || 1;
        return { x: (-ty / l) * side, y: (tx / l) * side };
      });
      if (run.sewn) {
        if (!run.own) continue;
        // the seam this run is sewn along: the most common one over its vertices
        const votes = new Map<string, number>();
        for (const i of run.idx) { const id = seamAt(i); if (id) votes.set(id, (votes.get(id) ?? 0) + 1); }
        const id = [...votes.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
        if (!id || !validSeam.has(id)) continue;
        emit(k, P, pts, nrm, stitchKey('seam', id), 'seam', 0, false);
        emit(k, P, pts, nrm, stitchKey('topstitch', id), 'topstitch', d.topstitch?.offset ?? 0.5, false);
      } else if (role === 'brim') emit(k, P, pts, nrm, stitchKey('brim', P.piece.id), 'brim', d.topstitch?.offset ?? 0.5, false);
      else if (trim) emit(k, P, pts, nrm, stitchKey('edge', P.piece.id), 'edge', Math.min(0.4, d.topstitch?.offset ?? 0.4), false);
      else if (d.hem) emit(k, P, pts, nrm, stitchKey('hem', P.piece.id), 'hem', Math.max(0.5, d.hem.depth), true);
    }
  });

  // the pocket opening, fly J stitch, bartacks and buttonholes come from the pattern
  const lp: Piece[] = pieces;
  for (const L of stitchLines(style, lp, edits)) {
    if (!L.look || !L.face || !L.spec || (L.kind !== 'pocket' && L.kind !== 'fly' && L.kind !== 'buttonhole' && L.kind !== 'bartack')) continue;
    panels.forEach((P, k) => {
      if (P.attach || P.piece.id !== L.pieceId || (L.instance !== undefined && P.instance !== L.instance)) return;
      const sp = L.spec!;
      const rows = stitchRows(sp, L.kind === 'buttonhole' ? 'buttonhole' : (L.kind as 'pocket'));
      const r = rows.find((q) => q.look === L.look && q.face === L.face);
      addPath(k, L.points, { look: L.look!, face: L.face!, width: L.width ?? r?.width ?? 0.1, period: r?.period ?? 0.25, color: threadColor({ colorMode: L.color === 'match' ? 'match' : 'custom', color: L.color }, panelHex(P), L.face), alpha: stitchStrength(sp) });
    });
  }

  rowStart.push(nodeSign.length);
  return {
    type: 'stitches', n: sim.n, nodeCount: nodeSign.length,
    nodeTri: new Uint32Array(nodeTri), nodeW: new Float32Array(nodeW), nodeSign: new Float32Array(nodeSign), nodeU: new Float32Array(nodeU),
    rowCount: rowLook.length, rowStart: new Uint32Array(rowStart), rowLook: new Uint8Array(rowLook), rowFace: new Uint8Array(rowFace), rowCol: new Uint8Array(rowCol),
    rowAlpha: new Float32Array(rowAlpha), rowWidth: new Float32Array(rowWidth), rowPeriod: new Float32Array(rowPeriod), palette,
  };
}

/** An outfit's stitching: each garment's message shifted to the outfit's particle numbering. */
export function mergeStitches(list: StitchMsg[], starts: number[], n: number): StitchMsg {
  const cat = <T extends Float32Array | Uint8Array | Uint32Array>(arrs: T[]): T => {
    const total = arrs.reduce((s, a) => s + a.length, 0);
    const out = new (arrs[0].constructor as new (n: number) => T)(total);
    let o = 0;
    for (const a of arrs) { out.set(a as never, o); o += a.length; }
    return out;
  };
  const palette: string[] = [];
  const remap = list.map((m) => m.palette.map((h) => { let i = palette.indexOf(h); if (i < 0) { i = palette.length; palette.push(h); } return i; }));
  let nodeBase = 0;
  const rowStarts: Uint32Array[] = [], tris: Uint32Array[] = [], cols: Uint8Array[] = [];
  list.forEach((m, g) => {
    tris.push(m.nodeTri.map((v) => v + starts[g]));
    rowStarts.push(m.rowStart.slice(0, m.rowCount).map((v) => v + nodeBase));
    cols.push(m.rowCol.map((c) => remap[g][c]));
    nodeBase += m.nodeCount;
  });
  return {
    type: 'stitches', n, nodeCount: nodeBase,
    nodeTri: cat(tris), nodeW: cat(list.map((m) => m.nodeW)), nodeSign: cat(list.map((m) => m.nodeSign)), nodeU: cat(list.map((m) => m.nodeU)),
    rowCount: list.reduce((s, m) => s + m.rowCount, 0), rowStart: cat([...rowStarts, Uint32Array.of(nodeBase)]),
    rowLook: cat(list.map((m) => m.rowLook)), rowFace: cat(list.map((m) => m.rowFace)), rowCol: cat(cols), rowAlpha: cat(list.map((m) => m.rowAlpha)),
    rowWidth: cat(list.map((m) => m.rowWidth)), rowPeriod: cat(list.map((m) => m.rowPeriod)), palette,
  };
}

export const stitchTransfers = (m: StitchMsg): ArrayBuffer[] => [m.nodeTri, m.nodeW, m.nodeSign, m.nodeU, m.rowStart, m.rowLook, m.rowFace, m.rowCol, m.rowAlpha, m.rowWidth, m.rowPeriod].map((a) => a.buffer as ArrayBuffer);
