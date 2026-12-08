// Run: npx tsx tests/stitches.ts
import { freshProject, upgradeProject } from '../src/store';
import { stitchTargets } from '../src/data/construction';
import { resolveStitch } from '../src/data/stitches';
import { stitchSpecRows, STITCH_NOTE } from '../src/lib/specs';
import type { StyleId } from '../src/data/catalog';

let fail = 0;
const check = (ok: boolean, msg: string) => { if (!ok) { fail++; console.log('FAIL', msg); } };
const ctx = (id: string) => ({ kind: 'seam' as const, id });

// defaults per family
const tee = stitchTargets('basic-tee' as StyleId, freshProject('basic-tee' as StyleId, 'T').pieces);
check(tee.some((t) => t.kind === 'seam' && t.spec.type === '514'), 'knit seams are 514 overlock');
check(tee.some((t) => t.kind === 'hem' && t.spec.type === '406'), 'knit hems are 406 coverstitch');
check(tee.every((t) => t.spec.purpose !== 'design'), 'a tee has no design topstitch');
check(tee.every((t) => t.spec.colorMode === 'match'), 'tee thread matches the fabric');

for (const id of ['jeans', 'button-up', 'jacket', 'cap', 'shorts'] as StyleId[]) {
  const pr = freshProject(id, 'x');
  const rows = stitchSpecRows(pr.garment, pr.pieces, pr.edits);
  check(rows.length > 0, `${id} has stitch rows`);
  check(rows.every((r) => r.purpose === (r.design ? 'Design topstitch (visible)' : 'Construction, tonal (not a design detail)')), `${id} purpose wording`);
  if (id === 'jeans') {
    check(rows.some((r) => r.design), 'jeans has design topstitch');
    check(rows.some((r) => r.iso.startsWith('401') && r.finish === 'Flat felled'), 'jeans 401 flat felled');
    check(rows.some((r) => r.iso === 'Bartack'), 'jeans bartacks');
  }
}
check(/Design topstitch/.test(STITCH_NOTE), 'note names design topstitch');

// overrides win, survive upgradeProject, and a bad value falls back
const pr = freshProject('basic-tee' as StyleId, 'T');
const seam = tee.find((t) => t.kind === 'seam')!;
pr.edits.stitches = { [seam.key]: { type: '301', spi: 14, purpose: 'design', colorMode: 'custom', color: '#ff0000' }, junk: { type: '999' as never } };
const up = upgradeProject(JSON.parse(JSON.stringify(pr))).project;
const r = resolveStitch('basic-tee' as StyleId, seam.key, ctx(seam.key), up.edits);
check(r?.type === '301' && r.spi === 14 && r.purpose === 'design' && r.color === '#ff0000', 'override survives upgradeProject');
check(!up.edits.stitches?.junk?.type, 'bad stitch type dropped');
const off = { ...pr.edits, stitches: { [seam.key]: { off: true } } };
check(resolveStitch('basic-tee' as StyleId, seam.key, ctx(seam.key), off) === null, 'off removes the stitch');
console.log(fail ? `${fail} failed` : 'stitches ok');
process.exit(fail ? 1 : 0);
