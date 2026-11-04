import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { cpus, tmpdir } from "node:os";
import { createHash } from "node:crypto";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { performance } from "node:perf_hooks";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), ".."), args = process.argv.slice(2);
if (args.length === 1 && args[0] === "--help") {
  console.log("Usage: node scripts/benchmark-build.mjs [--scales 100,1000,10000] [--repeat 1-5] [--baseline report.json] [--max-regression percent] [--search off|pagefind] [--phase build|check]");
  process.exit(0);
}
const allowed = new Set(["--scales", "--repeat", "--baseline", "--max-regression", "--search", "--phase"]), supplied = new Set();
for (let index = 0; index < args.length; index += 2) {
  if (!allowed.has(args[index]) || supplied.has(args[index]) || !args[index + 1] || args[index + 1].startsWith("--")) throw new Error(`Invalid or duplicate option: ${args[index]}`);
  supplied.add(args[index]);
}
function option(name, fallback = "") { const index = args.indexOf(name); if (index < 0) return fallback; if (!args[index + 1] || args[index + 1].startsWith("--")) throw new Error(`${name} needs a value`); return args[index + 1]; }
const scales = option("--scales", "100,1000,10000").split(",").map(Number), repeats = Number(option("--repeat", "1"));
if (!scales.length || new Set(scales).size !== scales.length || scales.some(value => !Number.isInteger(value) || value < 1 || value > 10000) || !Number.isInteger(repeats) || repeats < 1 || repeats > 5) throw new Error("Scales must be distinct integers from 1 to 10000; repeat must be 1 to 5.");
const baselinePath = option("--baseline"), threshold = Number(option("--max-regression", "20")), search = option("--search", "off"), mode = option("--phase", "build");
if (!["build", "check"].includes(mode)) throw new Error("--phase must be build or check.");
const phases = mode === "check" ? ["check"] : ["fresh", "rebuild"];
const metricsFor = phase => phase === "check" ? ["elapsedMs", "peakRssKiB", "bytes"] : ["elapsedMs", "peakRssKiB", "files", "bytes"];
if (!["off", "pagefind"].includes(search)) throw new Error("--search must be off or pagefind.");
if (!Number.isFinite(threshold) || threshold < 0 || threshold > 100) throw new Error("--max-regression must be 0–100 percent.");
const root = mkdtempSync(join(tmpdir(), "blogdawg-build-benchmark-")), source = join(repo, "examples/showcase-blog"), cli = join(repo, "packages/cli/dist/cli.js");
if (!existsSync(cli)) throw new Error("Build the CLI first with npm run build in packages/cli.");
const environment = { platform: process.platform, arch: process.arch, node: process.version, cpu: cpus()[0]?.model ?? "unknown" };
const baseline = baselinePath ? JSON.parse(readFileSync(resolve(baselinePath), "utf8")) : null;
if (baseline && (baseline.version !== 1 || JSON.stringify(baseline.environment) !== JSON.stringify(environment) || !Array.isArray(baseline.summaries))) throw new Error("Baseline format or environment differs; compare runs on the same machine, CPU, platform, architecture and Node version.");
const metricsHook = join(root, "metrics.mjs");
writeFileSync(metricsHook, 'import { writeFileSync } from "node:fs"; process.on("exit", () => writeFileSync(process.env.BLOGDAWG_BENCH_METRICS, JSON.stringify({ peakRssKiB: process.resourceUsage().maxRSS })));\n');
function token(number) { let result = ""; do { result = String.fromCharCode(97 + number % 26) + result; number = Math.floor(number / 26); } while (number); return `z${result.padStart(7, "a")}`; }
function fixture(count) {
  const site = join(root, `site-${count}`);
  cpSync(source, site, { recursive: true, filter: path => !path.startsWith(join(source, "dist-preview")) && !path.startsWith(join(source, ".cache")) && !path.startsWith(join(source, ".blogkit")) });
  for (const name of readdirSync(join(site, "content/posts"))) utimesSync(join(site, "content/posts", name), new Date("2020-01-01"), new Date("2020-01-01"));
  const configPath = join(site, "blog.config.json"), config = JSON.parse(readFileSync(configPath, "utf8"));
  const directory = config.directories.find(value => value.family === "practices");
  directory.search = search === "pagefind" ? "client" : "off";
  if (search === "pagefind") directory.searchProvider = "pagefind";
  directory.socialImage = "directory";
  writeFileSync(configPath, JSON.stringify(config));
  const dataPath = join(site, "content/data/practices.json"), sample = JSON.parse(readFileSync(dataPath, "utf8"))[0];
  const rows = Array.from({ length: count }, (_, i) => {
    const words = Array.from({ length: 140 }, (_, j) => token(i * 140 + j));
    return { ...sample, slug: `practice-${String(i).padStart(5, "0")}`, title: `Practice ${words.slice(0, 6).join(" ")}`, description: `Fictional practice ${words.slice(6, 23).join(" ")}`, body: `## Services\n\n${words.slice(23, 95).join(" ")}\n\n## Visiting\n\n${words.slice(95).join(" ")}`, snapshot: "2025-01-01", draft: false };
  });
  writeFileSync(dataPath, JSON.stringify(rows));
  return site;
}
function fixtureDigest(root) {
  const hash = createHash("sha256"), pending = [""];
  while (pending.length) {
    const directory = pending.pop();
    for (const entry of readdirSync(join(root, directory), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) pending.push(path);
      else if (entry.isFile()) { hash.update(path); hash.update("\0"); hash.update(readFileSync(join(root, path))); hash.update("\0"); }
      else throw new Error(`Unexpected non-file fixture: ${path}`);
    }
  }
  return hash.digest("hex");
}
function footprint(path) {
  let files = 0, bytes = 0; const pending = [path];
  while (pending.length) {
    const dir = pending.pop();
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const file = join(dir, entry.name);
      if (entry.isDirectory()) pending.push(file);
      else if (entry.isFile()) { files++; bytes += statSync(file).size; }
      else throw new Error(`Unexpected non-file output: ${file}`);
    }
  }
  return { files, bytes };
}
function measure(site, out, phase, count, repeat) {
  const metricsPath = join(root, `metrics-${count}-${repeat}-${phase}.json`), started = performance.now();
  const result = spawnSync(process.execPath, ["--import", metricsHook, cli, "build", "--root", site, "--out", out, "--json"], {
    encoding: "utf8", env: { ...process.env, BLOGDAWG_BENCH_METRICS: metricsPath }, timeout: 600000, maxBuffer: 4 * 1024 * 1024,
  });
  const elapsedMs = Math.round(performance.now() - started);
  if (result.error || result.status !== 0) throw new Error(`Build ${count}/${phase} failed: ${result.error?.message ?? result.stdout.slice(0, 2000)} ${result.stderr.slice(0, 500)}`);
  const report = JSON.parse(result.stdout), metrics = JSON.parse(readFileSync(metricsPath, "utf8"));
  if (!report.ok || !Number.isFinite(metrics.peakRssKiB) || metrics.peakRssKiB <= 0) throw new Error(`Build ${count}/${phase} returned invalid metrics.`);
  return { count, repeat, phase, elapsedMs, peakRssKiB: metrics.peakRssKiB, pages: report.data.pages, ...footprint(out) };
}
function measureCheck(site, count, repeat) {
  const metricsPath = join(root, `metrics-${count}-${repeat}-check.json`), started = performance.now();
  const result = spawnSync(process.execPath, ["--import", metricsHook, cli, "check", "--root", site, "--json"], {
    encoding: "utf8", env: { ...process.env, BLOGDAWG_BENCH_METRICS: metricsPath }, timeout: 600000, maxBuffer: 128 * 1024 * 1024,
  });
  const elapsedMs = Math.round(performance.now() - started);
  if (result.error || result.status !== 0) throw new Error(`Check ${count} failed: ${result.error?.message ?? result.stdout.slice(0, 2000)} ${result.stderr.slice(0, 500)}`);
  const report = JSON.parse(result.stdout), metrics = JSON.parse(readFileSync(metricsPath, "utf8"));
  if (!report.ok || !Array.isArray(report.data?.seoChecks) || !Array.isArray(report.data?.seoSummary) || !Number.isFinite(metrics.peakRssKiB) || metrics.peakRssKiB <= 0) throw new Error(`Check ${count} returned invalid metrics.`);
  return { count, repeat, phase: "check", elapsedMs, peakRssKiB: metrics.peakRssKiB, bytes: Buffer.byteLength(result.stdout), checks: report.data.seoChecks.length, summaries: report.data.seoSummary.length };
}
const results = [];
for (const count of scales) {
  const site = fixture(count), fixtureHash = fixtureDigest(site);
  if (baseline) for (const phase of phases) {
    const prior = baseline.summaries.find(row => row.count === count && row.phase === phase);
    if (!prior || prior.fixtureHash !== fixtureHash || metricsFor(phase).some(metric => !Number.isFinite(prior[metric]) || prior[metric] <= 0) || (phase === "check" && (!Number.isSafeInteger(prior.checks) || prior.checks <= 0 || !Number.isSafeInteger(prior.summaries) || prior.summaries <= 0))) throw new Error(`Baseline missing or incompatible for ${count} ${phase}.`);
  }
  for (let repeat = 1; repeat <= repeats; repeat++) {
    const out = join(root, `out-${count}-${repeat}`);
    for (const phase of phases) {
      const result = phase === "check" ? measureCheck(site, count, repeat) : measure(site, out, phase, count, repeat);
      result.fixtureHash = fixtureHash; results.push(result); process.stderr.write(`${count} ${phase} #${repeat}: ${result.elapsedMs} ms, ${result.peakRssKiB} KiB, ${phase === "check" ? `${result.checks} checks` : `${result.files} files`}\n`);
    }
  }
}
function median(values) { const sorted = [...values].sort((a, b) => a - b), middle = Math.floor(sorted.length / 2); return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2; }
const summaries = scales.flatMap(count => phases.map(phase => {
  const samples = results.filter(row => row.count === count && row.phase === phase);
  const base = { count, phase, fixtureHash: samples[0].fixtureHash, elapsedMs: median(samples.map(row => row.elapsedMs)), peakRssKiB: median(samples.map(row => row.peakRssKiB)), bytes: Math.max(...samples.map(row => row.bytes)) };
  if (phase !== "check") return { ...base, files: Math.max(...samples.map(row => row.files)) };
  if (samples.some(row => row.checks !== samples[0].checks || row.summaries !== samples[0].summaries)) throw new Error(`Check counts changed between repetitions for ${count}.`);
  return { ...base, checks: samples[0].checks, summaries: samples[0].summaries };
}));
const comparisons = [];
if (baseline) {
  for (const current of summaries) {
    const prior = baseline.summaries?.find(row => row.count === current.count && row.phase === current.phase);
    if (!prior) throw new Error(`Baseline missing ${current.count} ${current.phase}.`);
    if (prior.fixtureHash !== current.fixtureHash) throw new Error(`Baseline fixture differs for ${current.count} ${current.phase}.`);
    if (current.phase === "check" && (current.checks !== prior.checks || current.summaries !== prior.summaries)) throw new Error(`Check coverage differs from baseline for ${current.count}.`);
    for (const metric of metricsFor(current.phase)) {
      if (!Number.isFinite(prior[metric]) || prior[metric] <= 0) throw new Error(`Invalid baseline ${metric}.`);
      const changePercent = (current[metric] / prior[metric] - 1) * 100;
      comparisons.push({ count: current.count, phase: current.phase, metric, baseline: prior[metric], current: current[metric], changePercent, passed: changePercent <= threshold });
    }
  }
}
const report = { version: 1, environment, mode, fixture: `Synthetic showcase with practices search ${search} and one shared directory image; resources search remains enabled.`, limitations: ["Wall time includes process startup and is sensitive to machine load and filesystem cache.", "Peak RSS is for the CLI process only; child-process memory is not included.", "Synthetic data and a single machine do not prove production performance, browser responsiveness or Core Web Vitals."], repeats, results, summaries, comparisons };
const file = join(root, "report.json"); writeFileSync(file, `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify({ report: file, summaries, comparisons }));
if (comparisons.some(row => !row.passed)) process.exitCode = 1;
