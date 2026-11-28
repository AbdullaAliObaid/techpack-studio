import { PH } from '../src/sim/cloth';
process.on('exit', () => { const tot = Object.values(PH).reduce((a, b) => a + b, 0); console.log(Object.entries(PH).map(([k, v]) => `${k} ${(100 * v / tot).toFixed(1)}%`).join('  ')); });
await import('./outfitBench');
