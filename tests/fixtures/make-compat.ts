// Run: npx tsx tests/fixtures/make-compat.ts   (regenerates tests/fixtures/compat-*.json: old project shapes)
// The fixtures are committed on purpose: they are frozen examples of what older versions stored. Regenerate only to add one.
import { writeFileSync } from 'node:fs';
import { richProject, VERSIONS, STYLES, plain } from '../compatLib';

let i = 0;
for (const [name, strip] of Object.entries(VERSIONS)) {
  for (const style of [STYLES[i % STYLES.length], STYLES[(i + 2) % STYLES.length]]) {
    const p = strip(plain(richProject(style)));
    writeFileSync(new URL(`./compat-${name}-${style}.json`, import.meta.url), JSON.stringify(p));
  }
  i++;
}
