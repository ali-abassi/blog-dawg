import { extraPaths } from "../core/emit.js";
import { renderAll } from "../core/build.js";
import { seoReport, SEO_RULES_VERSION, SEO_SOURCES, type SeoCheck, type SeoSummary } from "../core/seo.js";
import { loadSite } from "../core/site.js";
import { growthIssues } from "../core/growth.js";
import { imageIssues } from "../core/images.js";
import { UsageError, envelope, hasFlag, resolveRoot, say, type Envelope, type Flags } from "./shared.js";

import { commandFlags } from "./io.js";

export function runCheck(positional: string[], flags: Flags, json: boolean): Envelope {
  commandFlags(flags, "check", [], ["strict"]);
  if (positional.length) throw new UsageError("check takes flags, not positional arguments.");
  const root = resolveRoot(flags);
  const strict = hasFlag(flags, "strict");
  const site = loadSite(root);
  const globalErrors = [...growthIssues(root, site.config), ...imageIssues(root, site.config)];
  if (globalErrors.length > 0) {
    const failed = envelope("check");
    failed.ok = false;
    failed.data = { strict, failureReason: "errors" };
    failed.errors = globalErrors;
    for (const error of globalErrors) say(json, `  RED ${error.code}: ${error.message}`);
    return failed;
  }
  const rendered = renderAll(site, extraPaths(site));
  const out = envelope("check");
  const seo = seoReport(site, rendered.report, rendered.pages);
  out.data = {
    rulesVersion: SEO_RULES_VERSION,
    rulesSources: SEO_SOURCES,
    seoChecks: seo.checks,
    seoSummary: seo.summaries,
    pages: rendered.pages.size,
    posts: site.posts.length,
    rows: site.rows.length,
    hubs: site.hubs.length,
    omitted: rendered.omitted.length,
    strict,
    failureReason: rendered.report.errors.length > 0 ? "errors" : strict && rendered.report.warnings.length > 0 ? "strict-warnings" : null,
  };
  out.errors.push(...rendered.report.errors);
  out.warnings.push(...rendered.report.warnings.map((warning) => `${warning.code} ${warning.path}: ${warning.message}`));
  const failed = out.errors.length > 0 || (strict && out.warnings.length > 0);
  if (failed) out.ok = false;
  sayReport(json, rendered.pages.size, out.errors, out.warnings, failed);
  if (strict && out.errors.length === 0 && out.warnings.length > 0) say(json, "  strict check failed because warnings are treated as failures.");
  saySeo(json, seo.summaries, seo.checks);
  return out;
}

function sayReport(json: boolean, pages: number, errors: { code: string; path: string; message: string }[], warnings: string[], failed: boolean): void {
  if (json) return;
  say(json, `Blog Dawg: ${pages} pages, ${errors.length} errors, ${warnings.length} warnings.`);
  for (const error of errors) say(json, `  error ${error.code} ${error.path}: ${error.message}`);
  for (const warning of warnings) say(json, `  warning ${warning}`);
  if (!failed) say(json, "  gates pass.");
}

function saySeo(json: boolean, summaries: SeoSummary[], checks: SeoCheck[]): void {
  if (json) return;
  say(json, `\nSEO traffic lights · rules ${SEO_RULES_VERSION}`);
  say(json, "Green = measured local check passed. Amber = review. Red = publishing error. Unknown = not measured. These are not ranking scores.");
  const findings = new Map<string, SeoCheck[]>();
  for (const check of checks) if (check.status !== "green") {
    const entries = findings.get(check.path) ?? [];
    entries.push(check); findings.set(check.path, entries);
  }
  for (const summary of summaries) {
    say(json, `  [${summary.status.toUpperCase()}] ${summary.title} (${summary.path}) · ${summary.green} green / ${summary.amber} amber / ${summary.red} red / ${summary.unknown} unknown`);
    for (const finding of findings.get(summary.path) ?? []) {
      say(json, `    [${finding.status.toUpperCase()}] ${finding.group} / ${finding.check}: ${finding.message}`);
      if (finding.fix !== "") say(json, `      Fix: ${finding.fix}`);
    }
  }
  say(json, `Rules reviewed ${SEO_RULES_VERSION.split(".")[0]}; sources: ${SEO_SOURCES.map((source) => source.url).join(" · ")}`);
}
