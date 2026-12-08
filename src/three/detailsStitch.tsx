import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import type { StitchMsg } from '../sim/detailsStitch';
import { LOOKS, type StitchLook } from '../data/stitches';
import type { DetailUpdater } from './Details';

// Draws the stitching of the garment (src/sim/detailsStitch.ts) on the live cloth: one thin ribbon per row, laid on the
// cloth between nodes that follow three particles each, textured with the look of that stitch (straight stitches,
// chain loops, a looper zigzag, a satin bar...). Thread is 0.3 to 0.45 mm and a stitch 2 to 4 mm long, so at normal
// distance construction stitching is a faint tonal line and only design topstitching reads.

const LIFT = 0.035; // cm along the cloth normal, so the ribbon does not z-fight with the cloth

/* ---------- textures: each look is drawn once, white thread on clear, tinted by the row colour ---------- */

interface LookArt { w: number; h: number; draw: (c: CanvasRenderingContext2D, w: number, h: number) => void }

/** a thread segment with a lit centre and a darker edge so it reads round */
function thread(c: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number, t: number, shade = 1) {
  c.lineCap = 'round';
  c.strokeStyle = `rgba(0,0,0,${0.22 * shade})`; c.lineWidth = t * 1.5;
  c.beginPath(); c.moveTo(x0 + t * 0.2, y0 + t * 0.35); c.lineTo(x1 + t * 0.2, y1 + t * 0.35); c.stroke();
  c.strokeStyle = `rgba(205,205,205,${shade})`; c.lineWidth = t;
  c.beginPath(); c.moveTo(x0, y0); c.lineTo(x1, y1); c.stroke();
  c.strokeStyle = `rgba(255,255,255,${shade})`; c.lineWidth = t * 0.5;
  c.beginPath(); c.moveTo(x0, y0 - t * 0.12); c.lineTo(x1, y1 - t * 0.12); c.stroke();
}

const ART: Record<StitchLook, LookArt> = {
  lock: { w: 128, h: 40, draw: (c, w, h) => {
    thread(c, w * 0.07, h / 2, w * 0.93, h / 2, h * 0.36);
    c.strokeStyle = 'rgba(90,90,90,0.55)'; c.lineWidth = 1.2; // twist of the plies
    for (let i = 0; i < 6; i++) { const x = w * (0.14 + i * 0.14); c.beginPath(); c.moveTo(x, h / 2 - h * 0.15); c.lineTo(x + w * 0.04, h / 2 + h * 0.15); c.stroke(); }
  } },
  chain: { w: 128, h: 56, draw: (c, w, h) => {
    for (let i = 0; i < 2; i++) { const x = i * w * 0.5; thread(c, x, h * 0.28, x + w * 0.28, h * 0.72, h * 0.2); thread(c, x + w * 0.28, h * 0.72, x + w * 0.5, h * 0.28, h * 0.2, 0.85); }
    thread(c, 0, h / 2, w, h / 2, h * 0.12, 0.6);
  } },
  zig: { w: 128, h: 64, draw: (c, w, h) => { thread(c, w * 0.02, h * 0.12, w * 0.5, h * 0.88, h * 0.1); thread(c, w * 0.5, h * 0.88, w * 0.98, h * 0.12, h * 0.1); } },
  ovl: { w: 64, h: 128, draw: (c, w, h) => overlock(c, w, h, 1) },
  ovl4: { w: 64, h: 128, draw: (c, w, h) => overlock(c, w, h, 2) },
  safety: { w: 64, h: 128, draw: (c, w, h) => { overlock(c, w, h * 0.62, 1); thread(c, 0, h * 0.88, w, h * 0.88, h * 0.05); thread(c, 0, h * 0.8, w * 0.5, h * 0.96, h * 0.04, 0.8); thread(c, w * 0.5, h * 0.96, w, h * 0.8, h * 0.04, 0.8); } },
  cover: { w: 128, h: 64, draw: (c, w, h) => {
    c.fillStyle = 'rgba(190,190,190,0.28)'; c.fillRect(0, h * 0.06, w, h * 0.88);
    thread(c, 0, h * 0.14, w * 0.5, h * 0.86, h * 0.1); thread(c, w * 0.5, h * 0.86, w, h * 0.14, h * 0.1);
    thread(c, 0, h * 0.5, w, h * 0.5, h * 0.06, 0.55);
  } },
  dot: { w: 64, h: 32, draw: (c, w, h) => { c.fillStyle = 'rgba(200,200,200,0.7)'; c.beginPath(); c.arc(w / 2, h / 2, h * 0.2, 0, Math.PI * 2); c.fill(); } },
  tack: { w: 96, h: 40, draw: (c, w, h) => thread(c, w * 0.3, h * 0.62, w * 0.62, h * 0.38, h * 0.3, 0.9) },
  ladder: { w: 64, h: 96, draw: (c, w, h) => { thread(c, 0, h * 0.18, w, h * 0.18, h * 0.07); thread(c, 0, h * 0.82, w, h * 0.82, h * 0.07); thread(c, w * 0.5, h * 0.14, w * 0.5, h * 0.86, w * 0.16); } },
  flatloop: { w: 64, h: 96, draw: (c, w, h) => {
    c.strokeStyle = 'rgba(235,235,235,1)'; c.lineWidth = h * 0.08; c.lineCap = 'round';
    c.beginPath(); c.arc(w * 0.5, h * 0.62, w * 0.42, Math.PI, 0); c.stroke();
    c.beginPath(); c.arc(w * 0.5, h * 0.38, w * 0.42, 0, Math.PI); c.stroke();
  } },
  satin: { w: 16, h: 32, draw: (c, w, h) => {
    const g = c.createLinearGradient(0, 0, w, 0); g.addColorStop(0, 'rgba(120,120,120,1)'); g.addColorStop(0.45, 'rgba(255,255,255,1)'); g.addColorStop(1, 'rgba(140,140,140,1)');
    c.fillStyle = g; c.fillRect(w * 0.04, 0, w * 0.86, h);
  } },
  bind: { w: 128, h: 64, draw: (c, w, h) => {
    c.fillStyle = 'rgba(225,225,225,1)'; c.fillRect(0, 0, w, h);
    c.fillStyle = 'rgba(0,0,0,0.12)'; c.fillRect(0, 0, w, h * 0.08); c.fillRect(0, h * 0.92, w, h * 0.08);
    thread(c, 0, h * 0.2, w * 0.5, h * 0.2, h * 0.06, 0.8); thread(c, 0, h * 0.8, w * 0.5, h * 0.8, h * 0.06, 0.8);
  } },
  pink: { w: 96, h: 32, draw: (c, w, h) => {
    c.fillStyle = 'rgba(235,235,235,0.9)'; c.beginPath(); c.moveTo(0, h);
    for (let i = 0; i <= 8; i++) { c.lineTo((i * w) / 8, i % 2 ? h * 0.15 : h * 0.7); }
    c.lineTo(w, h); c.closePath(); c.fill();
  } },
};

/** looper thread wrapping an edge: slanted passes across the band, an edge line and one or two needle lines */
function overlock(c: CanvasRenderingContext2D, w: number, h: number, needles: number) {
  c.fillStyle = 'rgba(210,210,210,0.55)'; c.fillRect(0, h * 0.04, w, h * 0.74);
  for (let i = 0; i < 2; i++) thread(c, w * (0.06 + i * 0.5), h * 0.06, w * (0.5 + i * 0.5 - 0.06), h * 0.76, w * 0.17, i ? 0.8 : 1);
  thread(c, 0, h * 0.06, w, h * 0.06, h * 0.035, 0.9);
  for (let i = 0; i < needles; i++) thread(c, 0, h * (0.88 - i * 0.075), w, h * (0.88 - i * 0.075), h * 0.035, 0.9);
}

const textures = new Map<StitchLook, THREE.Texture>();
function textureOf(look: StitchLook, anisotropy: number): THREE.Texture {
  let t = textures.get(look);
  if (t) return t;
  const a = ART[look];
  const cv = document.createElement('canvas');
  cv.width = a.w; cv.height = a.h;
  const c = cv.getContext('2d')!;
  c.clearRect(0, 0, a.w, a.h);
  a.draw(c, a.w, a.h);
  t = new THREE.CanvasTexture(cv);
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.ClampToEdgeWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = anisotropy;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  textures.set(look, t);
  return t;
}

/* ---------- ribbons ---------- */

interface Built { group: THREE.Group; update: DetailUpdater; dispose: () => void }

function build(m: StitchMsg): Built {
  const group = new THREE.Group();
  const disposables: { dispose(): void }[] = [];
  const N = m.nodeCount;
  // per-frame scratch: position and normal of every node
  const P = new Float32Array(N * 3), Nr = new Float32Array(N * 3);
  const pal = m.palette.map((h) => new THREE.Color(h));

  // one mesh per look and face; its rows are packed one after another
  interface Group { rows: number[]; mesh: THREE.Mesh; pos: Float32Array; nor: Float32Array; posAttr: THREE.BufferAttribute; norAttr: THREE.BufferAttribute; first: number[] }
  const groups: Group[] = [];
  const key = (r: number) => m.rowLook[r] * 2 + m.rowFace[r];
  const byKey = new Map<number, number[]>();
  for (let r = 0; r < m.rowCount; r++) { const k = key(r); (byKey.get(k) ?? byKey.set(k, []).get(k)!).push(r); }
  const aniso = 8;
  for (const [k, rows] of byKey) {
    const look = LOOKS[k >> 1];
    let verts = 0, quads = 0;
    for (const r of rows) { const c = m.rowStart[r + 1] - m.rowStart[r]; verts += c * 2; quads += c - 1; }
    const pos = new Float32Array(verts * 3), nor = new Float32Array(verts * 3), uv = new Float32Array(verts * 2), col = new Float32Array(verts * 4);
    const idx = new Uint32Array(quads * 6);
    const first: number[] = [];
    let v = 0, q = 0;
    for (const r of rows) {
      const s = m.rowStart[r], c = m.rowStart[r + 1] - s, per = m.rowPeriod[r];
      const col3 = pal[m.rowCol[r]] ?? pal[0] ?? new THREE.Color('#888');
      first.push(v);
      for (let j = 0; j < c; j++, v++) {
        const u = m.nodeU[s + j] / per;
        for (let side = 0; side < 2; side++) {
          const o = (v * 2 + side);
          uv[o * 2] = u; uv[o * 2 + 1] = side;
          col[o * 4] = col3.r; col[o * 4 + 1] = col3.g; col[o * 4 + 2] = col3.b; col[o * 4 + 3] = m.rowAlpha[r];
        }
        if (j < c - 1) { const a = v * 2, b = v * 2 + 1, cc = v * 2 + 3, d = v * 2 + 2; idx.set([a, cc, b, a, d, cc], q * 6); q++; }
      }
    }
    const geo = new THREE.BufferGeometry();
    const posAttr = new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage);
    const norAttr = new THREE.BufferAttribute(nor, 3).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', posAttr); geo.setAttribute('normal', norAttr);
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); geo.setAttribute('color', new THREE.BufferAttribute(col, 4));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    const mat = new THREE.MeshStandardMaterial({ map: textureOf(look, aniso), vertexColors: true, transparent: true, depthWrite: false, roughness: 0.95, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 2;
    group.add(mesh);
    disposables.push(geo, mat);
    groups.push({ rows, mesh, pos, nor, posAttr, norAttr, first });
  }

  const update: DetailUpdater = (pos) => {
    if (pos.length !== m.n * 3) return;
    // node positions and the outward (or inward) normals of their triangles
    for (let i = 0; i < N; i++) {
      const t = i * 3;
      const a = m.nodeTri[t] * 3, b = m.nodeTri[t + 1] * 3, c = m.nodeTri[t + 2] * 3;
      const w0 = m.nodeW[t], w1 = m.nodeW[t + 1], w2 = m.nodeW[t + 2];
      const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
      const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const l = Math.hypot(nx, ny, nz);
      const sg = m.nodeSign[i];
      if (l < 1e-12) { nx = 0; ny = sg; nz = 0; } else { nx = (nx / l) * sg; ny = (ny / l) * sg; nz = (nz / l) * sg; }
      P[t] = w0 * pos[a] + w1 * pos[b] + w2 * pos[c] + nx * LIFT;
      P[t + 1] = w0 * pos[a + 1] + w1 * pos[b + 1] + w2 * pos[c + 1] + ny * LIFT;
      P[t + 2] = w0 * pos[a + 2] + w1 * pos[b + 2] + w2 * pos[c + 2] + nz * LIFT;
      Nr[t] = nx; Nr[t + 1] = ny; Nr[t + 2] = nz;
    }
    for (const g of groups) {
      g.rows.forEach((r, ri) => {
        const s = m.rowStart[r], c = m.rowStart[r + 1] - s, half = m.rowWidth[r] / 2;
        let v = g.first[ri];
        for (let j = 0; j < c; j++, v++) {
          const i = s + j, i0 = s + Math.max(0, j - 1), i1 = s + Math.min(c - 1, j + 1);
          const dx = P[i1 * 3] - P[i0 * 3], dy = P[i1 * 3 + 1] - P[i0 * 3 + 1], dz = P[i1 * 3 + 2] - P[i0 * 3 + 2];
          const nx = Nr[i * 3], ny = Nr[i * 3 + 1], nz = Nr[i * 3 + 2];
          // width direction: normal x tangent
          let wx = ny * dz - nz * dy, wy = nz * dx - nx * dz, wz = nx * dy - ny * dx;
          const wl = Math.hypot(wx, wy, wz) || 1;
          const k = half / wl;
          wx *= k; wy *= k; wz *= k;
          const o = v * 6;
          g.pos[o] = P[i * 3] - wx; g.pos[o + 1] = P[i * 3 + 1] - wy; g.pos[o + 2] = P[i * 3 + 2] - wz;
          g.pos[o + 3] = P[i * 3] + wx; g.pos[o + 4] = P[i * 3 + 1] + wy; g.pos[o + 5] = P[i * 3 + 2] + wz;
          g.nor[o] = nx; g.nor[o + 1] = ny; g.nor[o + 2] = nz; g.nor[o + 3] = nx; g.nor[o + 4] = ny; g.nor[o + 5] = nz;
        }
      });
      g.posAttr.needsUpdate = true;
      g.norAttr.needsUpdate = true;
    }
  };
  return { group, update, dispose: () => disposables.forEach((d) => d.dispose()) };
}

export default function Stitches({ data, geo, visible, updater }: {
  data: StitchMsg;
  geo: THREE.BufferGeometry;
  visible: boolean;
  updater: { current: DetailUpdater | null };
}) {
  const built = useMemo(() => build(data), [data]);
  useEffect(() => () => built.dispose(), [built]);
  useEffect(() => {
    updater.current = visible ? built.update : null;
    if (visible) built.update((geo.getAttribute('position') as THREE.BufferAttribute).array as Float32Array);
    return () => { updater.current = null; };
  }, [built, geo, visible, updater]);
  return visible ? <primitive object={built.group} /> : null;
}
