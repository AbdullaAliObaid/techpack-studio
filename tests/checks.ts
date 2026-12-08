// Run: npx tsx tests/checks.ts
// Production checks: each one fires on a crafted project and stays quiet on a plain one; decisions print in the PDF data.
const mem = new Map<string, string>();
(globalThis as unknown as { localStorage: Storage }).localStorage = {
  getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k),
  clear: () => mem.clear(), key: () => null, get length() { return mem.size; },
} as Storage;
import { freshProject, migrateProject } from '../src/store';
import { productionChecks, openChecks, checkRows, constructionReport } from '../src/lib/specs';
import { buildTechPack } from '../src/lib/exportPdf';
import type { Attachment, Edits } from '../src/data/edits';

let fails = 0;
const ok = (name: string, cond: boolean) => { if (!cond) fails++; console.log(`${cond ? 'ok  ' : 'FAIL'} ${name}`); };
const ids = (p: ReturnType<typeof freshProject>, e: Edits = p.edits!) => productionChecks(p.pieces, e).map((c) => c.id);
const fabricAll = (p: ReturnType<typeof freshProject>, id: string, role?: string) => p.pieces.map((q) => (!role || q.role === role ? { ...q, fabric: { ...q.fabric, id, color: 0, hex: undefined } } : q));
const att = (p: ReturnType<typeof freshProject>, o: Partial<Attachment>): Attachment => ({ id: 'a' + Math.random(), kind: 'print', name: 'Test', pieceId: p.pieces.find((q) => q.role === 'front')!.id, x: 0, y: 0, rotation: 0, w: 6, h: 6, outline: 'rect', layers: [], ...o } as Attachment);
const withE = (p: ReturnType<typeof freshProject>, e: Partial<Edits>): Edits => ({ ...p.edits!, ...e });

const j = freshProject('jeans', 'J');
const pj = (pieces: typeof j.pieces) => ({ ...j, pieces });
const base = ids(j);
ok('plain jeans: no confirm checks', productionChecks(j.pieces, j.edits).every((c) => c.level === 'advice') && openChecks(productionChecks(j.pieces, j.edits)) === 0);

// wash with prints and metal trims
const washE = withE(j, { finish: { preset: 'mid', pieces: [] }, attachments: [...j.edits!.attachments, att(j, { kind: 'embroidery' }), att(j, { kind: 'hardware', hardware: { type: 'rivet', finish: 'copper', size: 1 } })] });
ok('wash + embroidery + rivet: wash-trims', ids(j, washE).includes('wash-trims'));
ok('wash-trims quiet when added after the wash', !ids(j, { ...washE, attachments: washE.attachments.map((a) => ({ ...a, afterWash: true })) }).includes('wash-trims'));
ok('wash-trims quiet without a wash', !ids(j, { ...washE, finish: undefined }).includes('wash-trims'));

// bleach on non-cotton
const bleachE = (kind: 'bleach' | 'stone'): Edits => withE(j, { finish: { preset: 'none', pieces: [{ pieceId: j.pieces[0].id, strokes: [{ k: kind, p: [0, 0], r: 5, s: 0.5 }] }] } });
const polyJ = pj(fabricAll(j, 'poly', j.pieces[0].role));
ok('bleach on poly: bleach-noncotton', productionChecks(polyJ.pieces, bleachE('bleach')).some((c) => c.id === 'bleach-noncotton'));
ok('bleach on denim: quiet', !ids(j, bleachE('bleach')).includes('bleach-noncotton'));
ok('stone wash on poly: quiet', !productionChecks(polyJ.pieces, bleachE('stone')).some((c) => c.id === 'bleach-noncotton'));

// dye method
const dyeE = withE(j, { finish: { preset: 'vintage', pieces: [] }, edgeTrims: [{ id: 't', method: 'thread', edge: { pieceId: j.pieces[0].id, fromId: 'a', toId: 'b' }, colour: '#ff0000', width: 0.1 }] });
ok('vintage + contrast thread: dye-method', ids(j, dyeE).includes('dye-method'));
ok('vintage without contrast thread: quiet', !ids(j, withE(j, { finish: { preset: 'vintage', pieces: [] } })).includes('dye-method'));

// colour bleed
const mixed = j.pieces.map((q, i) => (i === 0 ? { ...q, fabric: { ...q.fabric, id: 'denim', color: 0, hex: '#111111' } } : { ...q, fabric: { ...q.fabric, hex: '#f2f2f2' } }));
ok('dark + light: colour-bleed', productionChecks(mixed, j.edits).some((c) => c.id === 'colour-bleed'));
ok('one colour: no colour-bleed', !base.includes('colour-bleed'));

// knit with woven, stretch with rigid zip
const knitMix = j.pieces.map((q, i) => (i === 0 ? { ...q, fabric: { ...q.fabric, id: 'jersey', color: 0 } } : q));
ok('jersey + denim: knit-woven', productionChecks(knitMix, j.edits).some((c) => c.id === 'knit-woven'));
ok('all denim: no knit-woven', !base.includes('knit-woven'));
const stretchJ = pj(fabricAll(j, 'stretch-denim'));
const zipE = withE(j, { attachments: [att(j, { kind: 'hardware', hardware: { type: 'zipper', finish: 'silver', size: 1 } })] });
ok('zip on stretch: stretch-rigid', productionChecks(stretchJ.pieces, zipE).some((c) => c.id === 'stretch-rigid'));
ok('zip on rigid denim: quiet', !ids(j, zipE).includes('stretch-rigid'));

// thread
const lightMix = j.pieces.map((q, i) => (i === 0 ? { ...q, fabric: { ...q.fabric, id: 'poplin', color: 0 } } : q));
ok('heavy + light cloth: thread-spec', productionChecks(lightMix, j.edits).some((c) => c.id === 'thread-spec'));
ok('all heavy: no thread-spec', !base.includes('thread-spec'));

// interfacing
const shirt = freshProject('button-up', 'S');
ok('shirt collar: interfacing advice', productionChecks(shirt.pieces, shirt.edits).some((c) => c.id === 'interfacing' && c.level === 'advice'));
ok('denim jeans: no interfacing', !base.includes('interfacing'));

// nap, pile, match, sheer, fray
const velvetJ = pj(fabricAll(j, 'velvet'));
ok('velvet: pile', productionChecks(velvetJ.pieces, j.edits).some((c) => c.id === 'pile'));
ok('suede: nap', productionChecks(fabricAll(j, 'suede'), j.edits).some((c) => c.id === 'nap'));
const striped = j.pieces.map((q) => ({ ...q, fabric: { ...q.fabric, pattern: { id: 'stripe', colors: ['#ffffff', '#000000'], scale: 2, rotation: 0 } } }));
ok('stripes: pattern-match', productionChecks(striped, j.edits).some((c) => c.id === 'pattern-match'));
const floral = j.pieces.map((q) => ({ ...q, fabric: { ...q.fabric, pattern: { id: 'floral', colors: ['#ffffff', '#000000'], scale: 6, rotation: 0 } } }));
ok('floral: nap (one way)', productionChecks(floral, j.edits).some((c) => c.id === 'nap'));
ok('plain: no pile, nap or match', !base.some((x) => ['pile', 'nap', 'pattern-match'].includes(x)));
ok('voile: sheer', productionChecks(fabricAll(shirt, 'voile'), shirt.edits).some((c) => c.id === 'sheer'));
ok('linen: fray-allowance', productionChecks(fabricAll(shirt, 'linen'), shirt.edits).some((c) => c.id === 'fray-allowance'));
ok('poplin: no sheer or fray', !productionChecks(fabricAll(shirt, 'poplin'), shirt.edits).some((c) => c.id === 'sheer' || c.id === 'fray-allowance'));

// buttonholes on knit, hardware
const hole = att(shirt, { kind: 'hardware', buttonhole: true, hardware: { type: 'button', finish: 'silver', size: 1 } });
ok('buttonhole on jersey: knit-buttonholes', productionChecks(fabricAll(shirt, 'jersey'), withE(shirt, { attachments: [hole] })).some((c) => c.id === 'knit-buttonholes'));
ok('buttonhole on poplin: quiet', !productionChecks(fabricAll(shirt, 'poplin'), withE(shirt, { attachments: [hole] })).some((c) => c.id === 'knit-buttonholes'));
const rivet = att(j, { kind: 'hardware', hardware: { type: 'rivet', finish: 'copper', size: 1 } });
ok('rivet on light cloth: hardware-light', productionChecks(fabricAll(j, 'poplin'), withE(j, { attachments: [rivet] })).some((c) => c.id === 'hardware-light'));
ok('rivet on denim: no hardware-light', !ids(j, withE(j, { attachments: [rivet] })).includes('hardware-light'));
const pocket = att(j, { kind: 'pocket', w: 10, h: 10 });
ok('rivet over pocket on denim: hardware-layers', ids(j, withE(j, { attachments: [pocket, rivet] })).includes('hardware-layers'));
ok('rivet away from pocket: quiet', !ids(j, withE(j, { attachments: [{ ...pocket, x: 40 }, rivet] })).includes('hardware-layers'));

// prints, embroidery on knit, applique fibre
const print = att(j, { kind: 'print', order: 'over' });
ok('print over pocket: print-over', ids(j, withE(j, { attachments: [pocket, print] })).includes('print-over'));
ok('print under: quiet', !ids(j, withE(j, { attachments: [pocket, { ...print, order: 'under' }] })).includes('print-over'));
ok('embroidery on jersey: embroidery-stretch', productionChecks(fabricAll(j, 'jersey'), withE(j, { attachments: [att(j, { kind: 'embroidery' })] })).some((c) => c.id === 'embroidery-stretch'));
ok('embroidery on denim: quiet', !ids(j, withE(j, { attachments: [att(j, { kind: 'embroidery' })] })).includes('embroidery-stretch'));
ok('applique fibre: leather on denim', ids(j, withE(j, { attachments: [att(j, { kind: 'applique', fabric: { id: 'satin', color: 0 } })] })).includes('applique-fibre'));
ok('applique same fibre: quiet', !ids(j, withE(j, { attachments: [att(j, { kind: 'applique', fabric: { id: 'denim', color: 0 } })] })).includes('applique-fibre'));

// labels
ok('no labels: care and size advice', base.includes('care-label') && base.includes('size-label'));
const labelE = withE(j, { attachments: [att(j, { kind: 'label', name: 'Care label' }), att(j, { kind: 'label', name: 'Size label' })] });
ok('labels present: advice gone', !ids(j, labelE).includes('care-label') && !ids(j, labelE).includes('size-label'));
ok('mixed fibres: care-fibres', productionChecks(knitMix.map((q, i) => (i === 1 ? { ...q, fabric: { ...q.fabric, id: 'wool' } } : q)), j.edits).some((c) => c.id === 'care-fibres'));

// bands, holes, raw hems
const band = { id: 'b', from: 'hem' as const, offset: 10, stripes: [{ height: 4, color: '#ff0000' }], method: 'printed' as const };
ok('large band: band-method', ids(j, withE(j, { bands: [band] })).includes('band-method'));
ok('thin band: quiet', !ids(j, withE(j, { bands: [{ ...band, stripes: [{ height: 1, color: '#ff0000' }] }] })).includes('band-method'));
const strokeE = (k: string) => withE(j, { finish: { preset: 'none', pieces: [{ pieceId: j.pieces[0].id, strokes: [{ k: k as never, p: [0, 0], r: 2, s: 0.5 }] }] } });
ok('rip: distress-holes', ids(j, strokeE('rip')).includes('distress-holes'));
ok('rawhem: raw-hems', ids(j, strokeE('rawhem')).includes('raw-hems'));
ok('whiskers: neither', !ids(j, strokeE('whiskers')).some((x) => x === 'distress-holes' || x === 'raw-hems'));

// decisions resolve, print, and survive upgrade
const e2 = withE(j, { finish: { preset: 'none', pieces: [{ pieceId: j.pieces[0].id, strokes: [{ k: 'rip', p: [0, 0], r: 2, s: 0.5 }] }] } });
const open = productionChecks(j.pieces, e2).find((c) => c.id === 'distress-holes')!;
ok('unresolved prints TO CONFIRM', checkRows([open])[0].decision.startsWith('TO CONFIRM') && openChecks([open]) === 1);
const e3: Edits = { ...e2, checkChoices: { 'distress-holes': 'bartack' } };
const done = productionChecks(j.pieces, e3).find((c) => c.id === 'distress-holes')!;
ok('decision resolves and prints its sentence', done.resolved && checkRows([done])[0].decision.includes('bar tacked') && checkRows([done])[0].where.length > 0);
ok('decision in construction notes', constructionReport('jeans', j.pieces, e3).finishing.some((f) => f.includes('bar tacked')));
const m = migrateProject({ ...j, edits: e3 } as never);
ok('decision survives migrate', m.edits?.checkChoices?.['distress-holes'] === 'bartack');
ok('old project without choices opens', migrateProject({ ...j, edits: { ...j.edits!, checkChoices: undefined } } as never).edits?.checkChoices === undefined);
const doc = await buildTechPack({ ...j, edits: e3 }, 'cm', null);
const txt = Array.from({ length: doc.getNumberOfPages() }, (_, i) => doc.internal.pages[i + 1].join(' ')).join(' ');
ok('PDF has the production checks page with the decision', /Production checks/.test(txt) && /bar tacked/.test(txt));

// a new project of any style opens with nothing to confirm (beginner friendly)
{
  const { CATALOG } = await import('../src/data/catalog');
  const open = CATALOG.filter((c) => { const p = freshProject(c.id as never, 'x'); return openChecks(productionChecks(p.pieces, p.edits)) > 0; }).map((c) => c.id);
  ok(`fresh projects have no open production checks${open.length ? ': ' + open.join(', ') : ''}`, open.length === 0);
}

if (fails) { console.log(`\n${fails} FAILED`); process.exit(1); }
