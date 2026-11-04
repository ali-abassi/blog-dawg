import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { cpSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPreviewServer } from '../packages/cli/dist/commands/serve.js';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..'), scratch = mkdtempSync(join(tmpdir(), 'blogdawg-seo-journey-'));
const root = join(scratch, 'publication'), output = join(scratch, 'output'), cli = join(repo, 'packages/cli/dist/cli.js'), execute = promisify(execFile), receipts = [];
cpSync(join(repo, 'examples/showcase-blog'), root, { recursive: true, filter: path => !/(?:^|\/)dist(?:-preview)?(?:\/|$)/.test(path) });
async function run(args, expected = 0) {
  let result;
  try { result = { ...await execute(process.execPath, [cli, ...args, '--root', root, '--json'], { maxBuffer: 16 * 1024 * 1024 }), code: 0 }; }
  catch (error) { result = error; }
  assert.equal(result.code, expected, JSON.stringify({ args, stdout: result.stdout, stderr: result.stderr }));
  const response = JSON.parse(result.stdout); assert.equal(response.ok, expected === 0); receipts.push(args.slice(0, 2).join(' ')); return response;
}
const routes = (await run(['directory', 'routes', 'resources'])).data;
assert(routes.noindex > 0 && routes.routes.some(route => route.findings.some(finding => finding.code === 'IDENTICAL_LISTING_SET')));
const sources = (await run(['sources', 'check', 'resources', '--dry-run'])).data;
assert.equal(sources.networkRequests, 0); assert(sources.sources.some(source => source.slugs.length > 1));
const draft = join(scratch, 'comparison.md'), args = ['compare', 'resources', '--items', 'audience-question-map,claim-evidence-ledger', '--out', draft];
await run([...args, '--dry-run']); assert(!existsSync(draft));
const comparison = (await run(args)).data; assert(comparison.title.includes(' vs ')); assert(readFileSync(draft, 'utf8').includes('https://developers.google.com/'));
assert(!/^# /m.test(readFileSync(draft, 'utf8')), 'A body export must not introduce a second article H1');
await run(['new', 'post', '--title', comparison.title, '--slug', 'resource-comparison', '--template', 'comparison']);
await run(['post', 'update', 'resource-comparison', '--body-file', draft]);
const post = (await run(['post', 'get', 'resource-comparison'])).data; assert(JSON.stringify(post).includes('draft'));
const config = JSON.parse(readFileSync(join(root, 'blog.config.json'), 'utf8')), ai = join(scratch, 'ai.csv'), previous = join(scratch, 'ai-before.csv');
writeFileSync(ai, `Top pages,Impressions\n${config.origin}/blog/useful-article/,200\n`);
writeFileSync(previous, `Top pages,Impressions\n${config.origin}/blog/useful-article/,100\n`);
const performance = (await run(['ai-performance', '--file', ai, '--previous-file', previous, '--dimension', 'page', '--search-type', 'text', '--current-start', '2026-10-27', '--current-end', '2026-10-27', '--previous-start', '2026-10-26', '--previous-end', '2026-10-26'])).data;
assert.equal(performance.rows[0].change, 100); assert(!('clicks' in performance.rows[0]));
await run(['check']); await run(['build', '--out', output]);
const letter = routes.routes.find(route => route.type === 'letter'), htmlFile = join(output, letter.path, 'index.html');
let html = readFileSync(htmlFile, 'utf8'); assert(html.includes('noindex, follow'));
assert(!readFileSync(join(output, 'blog/sitemap-pages.xml'), 'utf8').includes(`${config.origin}${letter.path}`));
assert(readFileSync(join(output, letter.path.replace(/\/$/, '.md')), 'utf8').includes('noindex: true'));
assert(readFileSync(join(output, 'blog/sitemap-pages.xml'), 'utf8').includes('/resources/page/2/'));
const server = createPreviewServer(root, output, true);
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
try {
  const address = server.address(), url = `http://127.0.0.1:${address.port}`;
  const inspection = (await run(['seo', 'inspect', '--url', url, '--limit', '8'])).data;
  assert(!inspection.checks.some(check => check.status === 'fail')); assert(inspection.checks.some(check => check.check === 'index-status' && check.status === 'unknown'));
} finally { await new Promise(resolve => server.close(resolve)); }
await run(['config', 'set', 'site', 'directories[0].indexing', '{"letter":true}']);
await run(['config', 'set', 'site', 'article.infographic', 'false']);
// An unrelated/broken optional infographic spec must not block a publication with graphics disabled.
writeFileSync(join(root, 'content/infographics/useful-article.json'), '{invalid');
await run(['check']); await run(['build', '--out', output]);
html = readFileSync(htmlFile, 'utf8'); assert(!html.includes('noindex, follow'));
assert(readFileSync(join(output, 'blog/sitemap-pages.xml'), 'utf8').includes(`${config.origin}${letter.path}`));
const article = readFileSync(join(output, 'blog/useful-article/index.html'), 'utf8');
assert(!article.includes('class="bk-infographic"')); assert(!existsSync(join(output, 'blog/infographics/useful-article-inline.svg')));
console.log(JSON.stringify({ passed: true, scratch, commands: receipts.length, verified: ['route-policy', 'comparison-to-draft', 'ai-impressions', 'delivered-http', 'policy-rebuild', 'optional-infographics'], receipts }));
