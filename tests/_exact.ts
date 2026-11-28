import { makePreset } from '../src/data/presets';
import { DEFAULT_BODY, bodyFrame } from '../src/three/body';
import { calibratedField } from '../src/three/bodyField';
import { meshField, PosedCollider } from '../src/three/mesher';
import { assembleOutfit } from '../src/sim/outfit';
import { EMPTY_EDITS } from '../src/data/edits';
import { styleEdits } from '../src/data/construction';
import { boneMatrices, invert, poseAt } from '../src/sim/pose';
import fs from 'fs';
const body = DEFAULT_BODY, f = bodyFrame(body), mesh = meshField(calibratedField(body));
let ids=0;
const item = (g:any, layer:number, tuck?:any) => { const pieces = makePreset(g, body); const c = pieces.some(p=>p.role==='collar'); return { project: { id:`p${ids++}`, name:g, garment:g, pieces, body, linkPattern:true, fit:'regular', edits: styleEdits(g, pieces, body, {...EMPTY_EDITS, ...(c?{collar:'down' as const}:{})}), updatedAt:0 } as any, layer, ...(tuck?{tuck}:{}) }; };
const col = new PosedCollider(mesh.grid,[f.ankleH+6,f.crotchH+1],f);
const O = assembleOutfit([item('basic-tee',0), item('button-up',1), item('jacket',2)], body, col as any, 1.8)!;
O.sim.settleWindow = 0;
for (let k=0;k<Number(process.argv[2]);k++) O.sim.step();
O.sim.sleeping=false; O.sim.awake=true;
for (let i=0;i<Number(process.argv[4] ?? 30);i++){ O.sim.substepHook=(k,n)=>{const M=boneMatrices(f,poseAt('walk',(i+(k+1)/n)/60,f)); col.setPose(M,invert(M));}; O.sim.step(); }
const out = process.argv[3];
if (fs.existsSync(out)) { const A = new Float32Array(fs.readFileSync(out).buffer.slice(0)); let mx=0; for (let i=0;i<A.length;i++) mx=Math.max(mx,Math.abs(A[i]-O.sim.pos[i])); console.log('max diff vs saved', mx); }
else { fs.writeFileSync(out, Buffer.from(O.sim.pos.buffer)); console.log('saved'); }
