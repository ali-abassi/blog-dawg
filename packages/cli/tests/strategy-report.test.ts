import { expect, it } from "vitest";
import { loadSite } from "../src/core/site.js";
import { auditStrategy, emptyStrategyTopic } from "../src/core/strategy.js";
import { renderStrategyReport } from "../src/core/strategy-report.js";

it("renders private planning evidence as escaped text, with empty search data explicitly unknown", () => {
  const site = loadSite(new URL("./fixtures/site", import.meta.url).pathname);
  const plan = { version: 1 as const, topics: [{ ...emptyStrategyTopic("source-review"), query: '<img src=x onerror="alert(1)">', angle: "<script>unsafe()</script>" }] };
  const report = renderStrategyReport(site, plan, auditStrategy(site, plan), { coverage: [], suggestions: [], limitations: [] });
  expect(report).not.toContain("<img src=x");
  expect(report).not.toContain("<script>");
  expect(report).toContain("&lt;script&gt;unsafe()&lt;/script&gt;");
  expect(report).toContain('content="noindex,nofollow"');
  expect(report).toContain("default-src 'none'");
  expect(report).toContain("No Search Console export was used");
  expect(report).toContain("articles without a plan");
  expect(report).toContain("--search-type web");
});
