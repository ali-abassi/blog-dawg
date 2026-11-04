import { basename, dirname, join } from "node:path";
import type { BlogConfig } from "./types.js";
import { readConfigText } from "./files.js";
import { outputFile } from "./urls.js";
import { CLOUDFLARE_ASSET_BYTES } from "./cloudflare-capacity.js";

export interface DirectoryProtection {
  path: string;
  content: string;
  bulkIndexPaths: string[];
  clientSearch: string[];
}

export function directoryIndexExclusions(config: BlogConfig): string[] {
  return (config.directories ?? []).filter(directory => directory.search === "off").map(directory => `${config.basePath}/directory-index/${directory.family}.json`);
}

export function checkDirectorySearchOutput(config: BlogConfig, out: string): void {
  const paths = (config.directories ?? []).filter(directory => directory.search === "off").map(directory => `${config.basePath}/${directory.family}/`);
  if (!paths.length) return;
  const text = readConfigText(outputFile(out, `${config.basePath}/search.json`), CLOUDFLARE_ASSET_BYTES);
  if (text === undefined) throw new Error("Rebuild before Cloudflare initialization: the global search index is missing.");
  let rows: unknown;
  try { rows = JSON.parse(text); } catch { throw new Error("Rebuild before Cloudflare initialization: the global search index is invalid."); }
  if (!Array.isArray(rows)) throw new Error("Rebuild before Cloudflare initialization: the global search index is invalid.");
  for (const row of rows) {
    if (!row || typeof row.url !== "string") throw new Error("Rebuild before Cloudflare initialization: the global search index is invalid.");
    let path: string;
    try { path = decodeURIComponent(new URL(row.url, config.origin).pathname); } catch { throw new Error("Rebuild before Cloudflare initialization: a global search URL is invalid."); }
    if (paths.some(prefix => path.startsWith(prefix) || path === prefix.slice(0, -1))) throw new Error("Rebuild before Cloudflare initialization: the global search index still exposes a directory whose search is off.");
  }
}

export function directoryProtection(config: BlogConfig, configFile: string): DirectoryProtection {
  const directories = config.directories ?? [];
  if (!directories.length) throw new Error("--protect-directories needs at least one configured directory.");
  const bulkIndexPaths = directoryIndexExclusions(config);
  const collections = directories.map(directory => ({ family: directory.family, path: `${config.basePath}/${directory.family}`, search: directory.search ?? "client", searchProvider: directory.searchProvider ?? "json", bulkIndexPath: `${config.basePath}/directory-index/${directory.family}.json`, indexExcluded: directory.search === "off" }));
  const clientSearch = collections.filter(directory => !directory.indexExcluded).map(directory => directory.family);
  const paths = collections.map(directory => `(${[directory.path, `${directory.path}.html`, `${directory.path}.md`, directory.bulkIndexPath].map(path => `http.request.uri.path eq ${JSON.stringify(path)}`).join(" or ")} or starts_with(http.request.uri.path, ${JSON.stringify(`${directory.path}/`)}))`).join(" or ");
  const expression = `(${paths}) and not cf.client.bot`;
  const proposal = {
    version: 1,
    status: "review-required",
    applied: false,
    origin: config.origin,
    phase: "http_ratelimit",
    collections,
    rule: {
      description: "Blog Dawg directory request rate proposal",
      enabled: false,
      expression,
      action: "block",
      ratelimit: { characteristics: ["cf.colo.id", "ip.src"], period: 10, requests_per_period: 30, mitigation_timeout: 10 },
    },
    hostScope: {
      hostname: new URL(config.origin).hostname,
      minimumZonePlan: "pro",
      expression: `http.host eq ${JSON.stringify(new URL(config.origin).hostname)} and (${expression})`,
      applied: false,
      note: "Optional replacement expression after account review. Host is available in rate-limit expressions on Pro and above; Free allows Path and Verified Bot. A Workers Paid subscription does not establish the zone's WAF plan.",
    },
    planReview: {
      baseline: "Cloudflare documents IP-based rate limiting with a 10-second period, Block action and 10-second mitigation on Free. The proposed threshold is a starting point, not an observed safe rate.",
      accountVerified: false,
      required: [
        "Confirm the production hostname is proxied through the intended Cloudflare zone and that a rate-limit rule slot is available. Workers.dev does not inherit a custom zone's WAF rules.",
        "Review existing rules and plan entitlements before applying. This path-only rule can affect matching paths on other proxied hostnames in the same zone.",
        "Retain the default counting of cached assets; an origin-only counter would miss static directory traffic.",
        "Validate the expression, its length and cf.client.bot support in the target zone. The field is Cloudflare's known-good crawler signal, not a User-Agent string supplied by the client.",
        "Review Normalize incoming URLs and every path representation accepted by the origin, including percent-encoded letters, repeated slashes, dot segments, .html aliases and .md alternates.",
        "Choose a threshold using actual traffic and shared-IP behavior. Check legitimate readers and verified search crawlers, then monitor Security Events after explicitly enabling the rule.",
      ],
    },
    limitations: [
      "This file is a proposal and is not applied by Blog Dawg or Wrangler. No runtime handler, account resource or billing plan is created.",
      "Published HTML, structured data, individual Markdown pages, sitemaps and pagination remain public and copyable for readers and search engines.",
      "Turning client search off removes a convenient bulk summary download; it cannot prevent someone from collecting the public pages.",
      "Pagefind divides public search data into downloadable segments; it is a performance feature, not access control. This directory-path rule does not cover the shared Pagefind asset directory.",
      "IP rate limiting can affect shared networks and does not stop slow scraping or clients that rotate IP addresses. Counters are not a strict global quota.",
      "No User-Agent allowlist, global CAPTCHA, Bot Fight Mode change or blanket AI crawler block is proposed.",
    ],
    sources: [
      "https://developers.cloudflare.com/waf/rate-limiting-rules/",
      "https://developers.cloudflare.com/waf/rate-limiting-rules/parameters/",
      "https://developers.cloudflare.com/use-cases/solutions/protect-sensitive-forms-fraud-abuse/",
      "https://developers.cloudflare.com/ruleset-engine/rules-language/fields/reference/cf.client.bot/",
      "https://developers.cloudflare.com/rules/normalization/",
      "https://developers.cloudflare.com/waf/rate-limiting-rules/best-practices/",
    ],
  };
  const path = join(dirname(configFile), `${basename(configFile).replace(/\.jsonc?$/, "")}.directory-protection.json`);
  return { path, content: `${JSON.stringify(proposal, null, 2)}\n`, bulkIndexPaths, clientSearch };
}
