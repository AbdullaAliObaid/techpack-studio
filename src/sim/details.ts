// Construction details derived from the simulated panels: seam topstitching and hems, plus the pocket opening and fly
// stitching of the pattern (stitchLines in src/data/construction.ts). Buttons, buttonholes, rivets, belt loops and
// pockets are not made here: they are attachments on the pattern (builtin: true) and draw as hardware and cloth.
// Everything is generic: it keys off piece roles and the sewing constraints, never garment names.
// Each stitch point is stored as barycentric coordinates on a cloth triangle (found in pattern space), so the
// main thread only has to interpolate three particle positions per point every frame.

import type { Details } from '../data/catalog';
import { fabricById } from '../data/fabrics';
import type { Pt } from '../lib/geometry';
import type { Garment3D, PanelInst } from './setup';

export const DASH = 0.28; // dash length of patch and strap stitching, cm (a 3 mm stitch)

export const ANCHOR = { loop: 0, rivet: 1, button: 2, coveredButton: 3 } as const;

export interface DetailsMsg {
  type: 'details';
  n: number; // particle count the indices refer to
  dashCount: number;
  dashTri: Uint32Array; // 6 per dash: start triangle, end triangle (global particle indices)
  dashW: Float32Array; // 6 per dash: barycentric weights
  dashSign: Float32Array; // 2 per dash: +1 or -1, flips the triangle normal to face outward
  dashCol: Uint8Array; // palette index per dash
  palette: string[];
  anchorCount: number;
  anchorKind: Uint8Array;
  anchorTri: Uint32Array; // 3 per anchor
  anchorW: Float32Array; // 3 per anchor
  anchorUp: Float32Array; // 2 per anchor: pattern-space "down the garment" direction expressed in triangle edges
  anchorSign: Float32Array;
  anchorCol: Uint8Array; // palette index per anchor
  anchorSize: Float32Array; // 2 per anchor: length, width (cm)
}

export const TRIM = new Set(['collar', 'cuff', 'waistband', 'neckband', 'placket', 'brim']);

/* ---------- colour helpers ---------- */

function hexToRgb(h: string): [number, number, number] {
  const s = h.replace('#', '');
  return [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16)];
}
const rgbToHex = (c: number[]) => '#' + c.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
const lum = (h: string) => { const [r, g, b] = hexToRgb(h); return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255; };

/** A tone of the fabric colour that reads as thread: darker on light fabric, lighter on very dark fabric. */
export function threadTone(hex: string) {
  const c = hexToRgb(hex);
  return lum(hex) > 0.22 ? rgbToHex(c.map((v) => v * 0.7)) : rgbToHex(c.map((v) => v + (255 - v) * 0.3));
}

export function panelHex(p: PanelInst) {
  const f = fabricById(p.piece.fabric.id);
  return (f.colors[p.piece.fabric.color] ?? f.colors[0]).hex;
}

/* ---------- locating pattern points on cloth triangles ---------- */

export interface Loc { tri: [number, number, number]; w: [number, number, number] }

export class Locator {
  private cells = new Map<number, number[]>();
  constructor(private P: PanelInst, private cell = 2) {
    const { uv, tris } = P.mesh;
    for (let t = 0; t < tris.length; t += 3) {
      const a = uv[tris[t]], b = uv[tris[t + 1]], c = uv[tris[t + 2]];
      const x0 = Math.floor(Math.min(a.x, b.x, c.x) / cell), x1 = Math.floor(Math.max(a.x, b.x, c.x) / cell);
      const y0 = Math.floor(Math.min(a.y, b.y, c.y) / cell), y1 = Math.floor(Math.max(a.y, b.y, c.y) / cell);
      for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
        const k = this.key(x, y);
        const l = this.cells.get(k);
        if (l) l.push(t); else this.cells.set(k, [t]);
      }
    }
  }
  private key(x: number, y: number) { return (x + 2048) * 8192 + (y + 2048); }

  at(x: number, y: number, tol = 0.6): Loc | null {
    const { uv, tris } = this.P.mesh;
    const cx = Math.floor(x / this.cell), cy = Math.floor(y / this.cell);
    let best: { t: number; w: number[]; m: number } | null = null;
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      const l = this.cells.get(this.key(cx + dx, cy + dy));
      if (!l) continue;
      for (const t of l) {
        const a = uv[tris[t]], b = uv[tris[t + 1]], c = uv[tris[t + 2]];
        const det = (b.y - c.y) * (a.x - c.x) + (c.x - b.x) * (a.y - c.y);
        if (Math.abs(det) < 1e-9) continue;
        const w0 = ((b.y - c.y) * (x - c.x) + (c.x - b.x) * (y - c.y)) / det;
        const w1 = ((c.y - a.y) * (x - c.x) + (a.x - c.x) * (y - c.y)) / det;
        const w2 = 1 - w0 - w1;
        const m = Math.min(w0, w1, w2);
        if (!best || m > best.m) best = { t, w: [w0, w1, w2], m };
        if (m >= -1e-6) dx = dy = 2;
      }
    }
    if (!best) return null;
    let w = best.w.map((v) => Math.max(0, v));
    const s = w[0] + w[1] + w[2];
    if (s < 1e-9) return null;
    w = w.map((v) => v / s);
    if (best.m < -1e-6) {
      // outside the mesh: accept only if the clamped point is close to the query
      const a = uv[tris[best.t]], b = uv[tris[best.t + 1]], c = uv[tris[best.t + 2]];
      const px = w[0] * a.x + w[1] * b.x + w[2] * c.x, py = w[0] * a.y + w[1] * b.y + w[2] * c.y;
      if (Math.hypot(px - x, py - y) > tol) return null;
    }
    const o = this.P.offset;
    return { tri: [o + tris[best.t], o + tris[best.t + 1], o + tris[best.t + 2]], w: [w[0], w[1], w[2]] };
  }
}

/* ---------- builder ---------- */

/** +1 or -1 per panel: which way the triangle normals face to point away from the panel centre (outward). */
export function outwardSigns(panels: PanelInst[], pos: Float32Array): number[] {
  // the garment's vertical axis (mean of every particle, across): a nearly flat panel faces away from it
  let gx = 0, gz = 0, gn = 0;
  for (const P of panels) for (let i = 0; i < P.mesh.uv.length; i++) { gx += pos[(P.offset + i) * 3]; gz += pos[(P.offset + i) * 3 + 2]; gn++; }
  gx /= gn || 1; gz /= gn || 1;
  return panels.map((P) => {
    const { tris, uv } = P.mesh;
    const n = uv.length, o = P.offset;
    let cx = 0, cy = 0, cz = 0;
    for (let i = 0; i < n; i++) { cx += pos[(o + i) * 3]; cy += pos[(o + i) * 3 + 1]; cz += pos[(o + i) * 3 + 2]; }
    cx /= n; cy /= n; cz /= n;
    const brim = P.piece.role === ('brim' as string);
    let vote = 0;
    for (let t = 0; t < tris.length; t += 3) {
      const a = (o + tris[t]) * 3, b = (o + tris[t + 1]) * 3, c = (o + tris[t + 2]) * 3;
      const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
      const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const L = Math.hypot(nx, ny, nz) || 1;
      if (brim) { vote += ny / L; continue; }
      const mx = (pos[a] + pos[b] + pos[c]) / 3 - cx, my = (pos[a + 1] + pos[b + 1] + pos[c + 1]) / 3 - cy, mz = (pos[a + 2] + pos[b + 2] + pos[c + 2]) / 3 - cz;
      const ml = Math.hypot(mx, my, mz) || 1;
      vote += (nx * mx + ny * my + nz * mz) / (L * ml);
    }
    if (!brim && Math.abs(vote) < 0.35 * (tris.length / 3)) {
      // nearly flat (a placket strip): its own middle says nothing about its sides (same rule as signOf in setup.ts)
      vote = 0;
      for (let t = 0; t < tris.length; t += 3) {
        const a = (o + tris[t]) * 3, b = (o + tris[t + 1]) * 3, c = (o + tris[t + 2]) * 3;
        const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
        const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
        const nx = uy * vz - uz * vy, nz = ux * vy - uy * vx;
        const L = Math.hypot(nx, uz * vx - ux * vz, nz) || 1;
        const mx = (pos[a] + pos[b] + pos[c]) / 3 - gx, mz = (pos[a + 2] + pos[b + 2] + pos[c + 2]) / 3 - gz;
        vote += (nx * mx + nz * mz) / (L * (Math.hypot(mx, mz) || 1));
      }
    }
    return vote >= 0 ? 1 : -1;
  });
}


/**
 * Seam, hem, edge, pocket, fly and buttonhole stitching is drawn as stitch rows (src/sim/detailsStitch.ts). Buttons,
 * rivets and loops are attachments. What is left here is the message the page still expects: no dashes, no anchors.
 */
export function buildDetails(G: Garment3D, _d?: Details): DetailsMsg {
  return {
    type: 'details',
    n: G.sim.n,
    dashCount: 0,
    dashTri: new Uint32Array(0), dashW: new Float32Array(0), dashSign: new Float32Array(0), dashCol: new Uint8Array(0),
    palette: [],
    anchorCount: 0,
    anchorKind: new Uint8Array(0), anchorTri: new Uint32Array(0), anchorW: new Float32Array(0), anchorUp: new Float32Array(0),
    anchorSign: new Float32Array(0), anchorCol: new Uint8Array(0), anchorSize: new Float32Array(0),
  };
}

export function detailTransfers(m: DetailsMsg): ArrayBuffer[] {
  return [m.dashTri, m.dashW, m.dashSign, m.dashCol, m.anchorKind, m.anchorTri, m.anchorW, m.anchorUp, m.anchorSign, m.anchorCol, m.anchorSize].map((a) => a.buffer as ArrayBuffer);
}
