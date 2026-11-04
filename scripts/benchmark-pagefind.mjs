import * as pagefind from '../packages/cli/node_modules/pagefind/lib/index.js';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
const args = process.argv.slice(2);
const output = resolve(args.find(arg => arg !== '--check') || '/private/tmp/blogdawg-search-benchmark');
const check = args.includes('--check');
const budgets = { 100: { bytes: 432682, files: 138 }, 1000: { bytes: 982682, files: 1098 }, 10000: { bytes: 5782682, files: 10498 } };
let exceeded = false;
const measurements = [];
for (const count of [100, 1000, 10000]) {
  const started = performance.now(), { index, errors: creationErrors } = await pagefind.createIndex();
  if (!index || creationErrors.length) throw new Error(`Search index: ${creationErrors.join('; ')}`);
  try {
    for (let i = 0; i < count; i++) {
      const result = await index.addCustomRecord({ url: `/listing/${i}/`, language: 'en', content: `Provider ${i}. ${i % 2 ? 'Video education and camera movement instruction' : 'Dental practice and appointment information'}. ${Array.from({ length: 20 }, (_, j) => `Original reference ${i}-${j} explains capabilities, limitations, evidence and practical next steps.`).join(' ')}`, filters: { family: ['providers'], 'facet.kind': [i % 2 ? 'video' : 'dental'] }, meta: { title: `Provider ${i}`, description: 'Synthetic benchmark listing.' } });
      if (result.errors.length) throw new Error(`Search record ${i}: ${result.errors.join('; ')}`);
    }
    const { files, errors } = await index.getFiles();
    if (errors.length) throw new Error(errors.join('; '));
    const emitted = files.filter(file => !/^pagefind-(?:ui|modular-ui|component-ui)\./.test(file.path));
    emitted.push({ path: 'LICENSE.txt', content: readFileSync(new URL('../packages/cli/src/assets/licenses/pagefind.txt', import.meta.url)) });
    let bytes = 0;
    for (const file of emitted) { const target = join(output, String(count), 'pagefind', file.path); mkdirSync(dirname(target), { recursive: true }); writeFileSync(target, file.content); bytes += file.content.length; }
    writeFileSync(join(output, String(count), 'index.html'), '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="robots" content="noindex"><title>Search benchmark</title><h1>Synthetic search benchmark</h1></html>');
    const budget = budgets[count], withinBudget = bytes <= budget.bytes && emitted.length <= budget.files;
    if (!withinBudget) exceeded = true;
    measurements.push({ count, files: emitted.length, totalBytes: bytes, buildMs: Math.round(performance.now() - started), budget, withinBudget });
  } finally { await index.deleteIndex(); }
}
await pagefind.close();
writeFileSync(join(output, 'build-results.json'), JSON.stringify(measurements, null, 2) + '\n');
console.log(JSON.stringify(measurements));
if (check && exceeded) process.exitCode = 1;
