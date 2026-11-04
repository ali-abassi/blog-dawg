import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { loadDataset } from "../core/content.js";
import { familyByName, familyTemplate, renderRow, resolveFamilies } from "../core/family.js";
import { contentGates } from "../core/gates.js";
import { loadConfig } from "../core/config.js";
import { loadSite, themeDir } from "../core/site.js";
import { canonicalPath, pagePath } from "../core/urls.js";
import type { BlogConfig } from "../core/types.js";
import { UsageError, envelope, flag, requireFlag, resolveRoot, say, type Envelope, type Flags } from "./shared.js";

import { atomicReplaceFile } from "./config.js";
import { commandFlags, outputSafety, readUtf8File } from "./io.js";

function datasetTarget(root: string, family: string, source: string): string {
  const ext = source.endsWith(".csv") ? "csv" : "json";
  return join(root, "content", "data", `${family}.${ext}`);
}

function guardSource(source: string): void {
  if (!existsSync(source)) throw new UsageError(`dataset not found: ${source}.`);
  if (!source.endsWith(".json") && !source.endsWith(".csv")) throw new UsageError("dataset is a .json or .csv file.");
}

function guardFamily(positional: string[]): string {
  const name = positional[0];
  if (name === undefined || name === "") throw new UsageError("generate needs a family: generate <family> --data <dataset>.");
  return name;
}

export function runGenerate(positional: string[], flags: Flags, json: boolean): Envelope {
  commandFlags(flags, "generate", ["data", "out"]);
  if (positional.length !== 1) throw new UsageError("generate needs exactly one family name.");
  if (flags.values.has("out") && flag(flags, "out") !== "-") throw new UsageError("generate supports only --out - to validate without writing.");
  const root = resolveRoot(flags);
  const config = loadConfig(root);
  const family = familyByName(resolveFamilies(config), guardFamily(positional));
  const template = familyTemplate(themeDir(), root, family);
  const source = requireFlag(flags, "data", "generate");
  guardSource(source);
  const contents = readUtf8File(source), rows = loadDataset(source), snapshot = new Date().toISOString().slice(0, 10);
  for (const row of rows) renderRow(family, row, template, snapshot);
  if (readUtf8File(source) !== contents) throw new UsageError("Dataset changed during validation; retry with the current source.");
  const out = envelope("generate");
  if (flag(flags, "out", "") === "-") return planOnly(rows.length, family.name, json, out);
  const target = datasetTarget(root, family.name, source);
  const alternate = datasetTarget(root, family.name, source.endsWith(".csv") ? "input.json" : "input.csv");
  if (existsSync(alternate)) throw new UsageError(`A dataset already exists at ${alternate}. Keep its format so one family does not load two competing datasets.`);
  outputSafety(target);
  const original = existsSync(target) ? readUtf8File(target) : undefined;
  mkdirSync(join(root, "content", "data"), { recursive: true });
  atomicReplaceFile(target, contents, original);
  return reportRows(root, family.name, target, json, out);
}

function planOnly(count: number, family: string, json: boolean, out: Envelope): Envelope {
  out.data = { family, rows: count, wrote: "nothing (--out -)" };
  say(json, `Blog Dawg: ${count} rows would render for family ${family}; nothing written.`);
  return out;
}

function tallyRow(errors: { code: string; path: string; message: string }[], draft: boolean, noindex: boolean, out: Envelope): number {
  if (draft || noindex) return 0;
  out.errors.push(...errors);
  return errors.length === 0 ? 1 : 0;
}

function rowUrl(config: BlogConfig, rowPath: string): string {
  return canonicalPath(config, pagePath(config, rowPath));
}

function reportRows(root: string, family: string, target: string, json: boolean, out: Envelope): Envelope {
  const site = loadSite(root);
  const report = contentGates(site);
  const familyRows = site.rows.filter((row) => row.family === family);
  let ready = 0;
  for (const row of familyRows) {
    const errors = report.errors.filter((error) => error.path === rowUrl(site.config, row.path));
    ready += tallyRow(errors, row.draft, row.noindex, out);
  }
  out.ok = out.errors.length === 0;
  out.data = { family, dataset: target, rows: familyRows.length, ready, blocked: familyRows.length - ready };
  say(json, `Blog Dawg: ${target} holds ${familyRows.length} rows — ${ready} ready, ${familyRows.length - ready} held as drafts.`);
  for (const error of out.errors) say(json, `  error ${error.code} ${error.path}: ${error.message}`);
  return out;
}
