import { PH } from '../src/sim/cloth';
process.on('exit', () => { console.log(Object.entries(PH).map(([k, v]) => `${k} ${(v / 255).toFixed(1)}`).join('  ')); });
await import('./outfitBench');
