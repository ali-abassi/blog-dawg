import { readFileSync } from "node:fs";
import { UsageError } from "./commands/shared.js";

export const HELP_TOPICS: Record<string, string> = {
  directory: "directories.md",
  "directory-growth": "directory-growth.md",
  cloudflare: "cloudflare.md",
  security: "security.md",
  redirects: "cloudflare.md",
  add: "integration.md",
  init: "integration.md",
  new: "agent.md",
  generate: "agent.md",
  build: "integration.md",
  check: "seo-aeo-readiness.md",
  serve: "integration.md",
  list: "agent.md",
  infographic: "cli-edition.md",
  leads: "cli-edition.md",
  agent: "agent.md",
  integration: "integration.md",
  config: "cli.md",
  post: "cli.md",
  page: "cli.md",
  file: "cli.md",
  theme: "cli-edition.md",
  campaign: "cli-edition.md",
  image: "cli-edition.md",
  optin: "cli-edition.md",
  seo: "seo-aeo-readiness.md",
  strategy: "content-strategy.md",
  performance: "search-performance.md",
  compare: "comparisons.md",
  "ai-performance": "ai-performance.md",
  "seo-inspect": "seo-inspect.md",
  sources: "source-health.md",
  citations: "results-loop.md",
  "search-console": "results-loop.md",
  indexnow: "results-loop.md",
  results: "results-loop.md",
  autopilot: "autopilot.md",
  brand: "brand.md",
};

export function helpDocument(topic: string): string {
  const name = Object.hasOwn(HELP_TOPICS, topic) ? HELP_TOPICS[topic] : undefined;
  if (!name) throw new UsageError(`Unknown help topic "${topic}". Available: ${Object.keys(HELP_TOPICS).join(", ")}.`);
  return readFileSync(new URL(`./docs/${name}`, import.meta.url), "utf8");
}
