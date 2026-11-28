import { makePreset } from '../src/data/presets';
import type { StyleId } from '../src/data/catalog';
import { DEFAULT_BODY, bodyFrame } from '../src/three/body';
import { calibratedField } from '../src/three/bodyField';
import { meshField, PosedCollider } from '../src/three/mesher';
import { EMPTY_EDITS } from '../src/data/edits';
import { styleEdits } from '../src/data/construction';
import { assemble } from '../src/sim/setup';
import { writeFileSync } from 'fs';
const body = DEFAULT_BODY, f = bodyFrame(body), mesh = meshField(calibratedField(body));
const out: Record<string, number[]> = {};
for (const g of (process.argv[2] ?? 'basic-tee,jeans,polo,jacket,button-up').split(',') as StyleId[]) {
  const pieces = makePreset(g, body);
  const collared = pieces.some((p) => p.role === 'collar');
  const edits = styleEdits(g, pieces, body, { ...EMPTY_EDITS, ...(collared ? { collar: 'down' as const } : {}) });
  const col = new PosedCollider(mesh.grid, [f.ankleH + 6, f.crotchH + 1], f);
  const G = assemble(g, pieces, body, 1.8, col, edits)!;
  let fr = 0; while (!G.sim.sleeping && fr < 1200) { G.sim.step(); fr++; }
  out[g] = Array.from(G.sim.pos);
  console.log(g, fr);
}
writeFileSync(process.argv[3], JSON.stringify(out));
