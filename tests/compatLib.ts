// Shared by tests/compat.ts and tests/fixtures/make-compat.ts: a project that uses every optional feature, and the
// stripped shapes of older versions.
import { freshProject, type Project } from '../src/store';
import type { Attachment, Edits } from '../src/data/edits';
import type { StyleId } from '../src/data/catalog';

/** every optional field filled in, so deleting them one at a time covers the whole shape */
export function richProject(style: StyleId): Project {
  const p = freshProject(style, `Rich ${style}`);
  const host = p.pieces.find((q) => q.role === 'front') ?? p.pieces[0];
  const other = p.pieces.find((q) => q.id !== host.id && q.points.length > 2) ?? host;
  const pt = host.points;
  const att = (o: Partial<Attachment>): Attachment => ({ id: `a-${Math.random().toString(36).slice(2, 8)}`, kind: 'patch', name: 'Patch', pieceId: host.id, x: 0, y: 8, rotation: 3, w: 6, h: 5, outline: 'rounded', layers: [], ...o });
  const layer = { id: 'l1', shape: 'star' as const, x: 0, y: 0, w: 3, h: 3, rotation: 10, color: '#cc2222', opacity: 0.8, flipX: true, relief: 0.4, stitch: 'satin' };
  const edits: Edits = {
    ...(p.edits as Edits),
    attachments: [
      ...(p.edits?.attachments ?? []),
      att({ kind: 'pocket', name: 'Pocket', face: 'outside', thread: '#222222', sheen: 'satin', afterWash: true, alignPattern: true, instance: 0, order: 'under', blend: true, blendStrength: 0.5, lining: { id: 'poplin', color: 0, hex: '#ffffff' }, fabric: { id: 'denim', color: 0, hex: '#223355', pattern: { id: 'gingham', colors: ['#ffffff', '#223355'], scale: 2, rotation: 0, opacity: 0.9, offsetX: 1, offsetY: 1, hidden: [], recolor: ['#ff0000'], method: 'printed', motifScale: 0.5 } }, layers: [layer] }),
      att({ kind: 'applique', name: 'Letter', outline: 'shape', shape: 'text', text: 'A', font: 'serif', outlineEdited: false, outlineRings: [[{ x: -0.3, y: 0 }, { x: 0.3, y: 0 }, { x: 0, y: 0.6 }]], outlineKey: 'A|serif' }),
      att({ kind: 'patch', name: 'Custom', outline: 'custom', points: [{ x: -2, y: -2 }, { x: 2, y: -2 }, { x: 0, y: 2 }] }),
      att({ kind: 'print', name: 'Print', block: false, layers: [layer] }),
      att({ kind: 'embroidery', name: 'Emb', layers: [layer] }),
      att({ kind: 'strap', name: 'Strap' }),
      att({ kind: 'label', name: 'Tag', face: 'inside', label: { type: 'woven', sewn: 'ends', color: '#ffffff' } }),
      att({ kind: 'hardware', name: 'Rivet', w: 1, h: 1, hardware: { type: 'rivet', finish: 'brass', size: 0.9, count: 2, spacing: 1, open: false, holes: 4, sheen: 'metallic', color: '#111111', holeStyle: 'straight', holeDir: 'across', zipper: { teeth: 'metal', tape: '#222222', puller: 'standard' }, layers: [layer] } }),
    ],
    customSeams: [{ id: 'cs1', a: { pieceId: host.id, fromId: pt[0].id, toId: pt[1].id, instance: 0 }, b: { pieceId: other.id, fromId: other.points[0].id, toId: other.points[1].id }, flip: true }],
    detachedSeams: ['none-such'],
    pleats: [{ id: 'pl1', pieceId: host.id, pointId: pt[1].id, t: 0.5, depth: 1, length: 4, type: 'knife', direction: 1, spread: 0, instance: 0 }],
    collar: 'down', washSequence: 'garment', closure: 'buttoned', techpackSkip: ['x'], removedBuiltins: ['front|Nothing|'],
    bands: [{ id: 'b1', from: 'shoulder', offset: 10, stripes: [{ height: 3, color: '#ffffff' }, { height: 2, color: '#112233' }], method: 'printed', skip: [other.id], sheen: 'matte', angle: 5 }],
    edgeTrims: [{ id: 'et1', method: 'thread', edge: { pieceId: host.id, fromId: pt[0].id, toId: pt[1].id, instance: 0 }, colour: '#ff8800', width: 0.2, tex: 45, face: 'both', name: 'Topstitch' }],
    insideFabric: { [host.id]: { id: 'poplin', color: 0, hex: '#eeeeee', pattern: { id: 'stripe', colors: ['#ffffff', '#000000'], scale: 1, rotation: 0 } } },
    finish: { preset: 'light', presetStrength: 0.5, pieces: [{ pieceId: host.id, instance: 0, strokes: [{ k: 'fade', p: [1, 1, 2, 2], r: 3, s: 0.5 }] }] },
  };
  p.edits = edits;
  p.imported = { from: 'a friend', at: 1, fileName: 'x.techit' };
  p.notes = [{ id: 'n1', kind: 'text', points: [{ x: 1, y: 1 }], pieceId: host.id, instance: 0, text: 'hi', color: '#d9480f', width: 2, createdAt: 1 }];
  p.pieces = p.pieces.map((q, i) => (i === 0 ? { ...q, fabric: { ...q.fabric, hex: '#334455', sheen: 'satin', pattern: { id: 'check', colors: ['#fff', '#000'], scale: 2, rotation: 0 } }, elastic: 3 } : q));
  return p;
}

type J = Record<string, unknown>;
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));
const omit = (o: J, keys: string[]) => { for (const k of keys) delete o[k]; return o; };

/** historical shapes: name -> strip function on a plain JSON copy */
export const VERSIONS: Record<string, (p: J) => J> = {
  'no-edits': (p) => omit(p, ['edits', 'notes', 'fit', 'linkPattern', 'imported']),
  'attachments-and-seams-only': (p) => {
    const e = p.edits as J;
    p.edits = { attachments: (e.attachments as J[]).map((a) => omit(a, ['outlineRings', 'outlineKey', 'order', 'afterWash', 'alignPattern', 'lining', 'blend', 'blendStrength', 'builtin', 'buttonhole', 'face'])), customSeams: e.customSeams };
    return p;
  },
  'no-bands-or-finish': (p) => { omit(p.edits as J, ['bands', 'finish', 'edgeTrims', 'pleats', 'detachedSeams', 'builtin', 'removedBuiltins', 'techpackSkip', 'washSequence', 'closure', 'insideFabric']); return p; },
  'old-garment-id': (p) => { p.garment = ({ 'basic-tee': 'tshirt', 'button-up': 'shirt', jeans: 'pants' } as Record<string, string>)[p.garment as string] ?? p.garment; return p; },
  'no-fabric-pattern': (p) => {
    p.pieces = (p.pieces as J[]).map((q) => ({ ...q, fabric: omit(q.fabric as J, ['pattern', 'sheen', 'hex']) }));
    const e = p.edits as J;
    e.attachments = (e.attachments as J[]).map((a) => omit(a, ['fabric']));
    omit(e, ['insideFabric']);
    return p;
  },
  'old-body': (p) => { p.body = omit(p.body as J, ['sex', 'thigh', 'calf', 'bicep', 'wrist', 'ankle', 'head']); return p; },
  'old-pieces': (p) => { p.pieces = (p.pieces as J[]).map((q) => omit(q, ['splitOf', 'side', 'splitSides', 'elastic', 'placement', 'specs'])); (p.pieces as J[]).forEach((q) => (q.points as J[]).forEach((pt) => omit(pt, ['key', 'tag']))); return p; },
  'old-attachments': (p) => {
    const e = p.edits as J;
    e.attachments = (e.attachments as J[]).map((a) => { omit(a, ['order', 'afterWash', 'alignPattern', 'lining', 'blend', 'blendStrength', 'outlineRings', 'outlineKey', 'outlineEdited', 'instance', 'sheen', 'thread', 'face']); (a.layers as J[]).forEach((l) => omit(l, ['opacity', 'flipX', 'relief', 'stitch', 'font', 'clip'])); return a; });
    return p;
  },
};

export const STYLES: StyleId[] = ['jacket', 'jeans', 'basic-tee', 'button-up', 'cap'];

export const plain = (p: Project): J => clone(p) as unknown as J;
