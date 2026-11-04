import { expect, it } from "vitest";
import { auditDirectory } from "../src/core/directory-audit.js";

it("prioritizes stale public listings without presenting a fabricated ranking score", () => {
  const result = auditDirectory([
    { slug: "office", title: "Office", kind: "business", snapshot: "2026-01-01", draft: "false", noindex: "false" },
    { slug: "draft", title: "Draft", draft: "true" },
    { slug: "private", title: "Private", draft: "false", noindex: "true" },
  ], 90, "2026-04-01");
  expect(result).toMatchObject({ published: 1, drafts: 1, excluded: 1 });
  expect(result.findings.map(item => item.code)).toEqual(["stale", "category", "next-step", "coverage", "editorial-link"]);
  expect(result.findings.every(item => item.slug === "office")).toBe(true);
});

it("respects review cadence and online businesses without requiring a street address", () => {
  const result = auditDirectory([{ slug: "online", title: "Online", kind: "business", draft: "false", snapshot: "2026-03-20", category: "consulting", email: "office@example.com", serviceAreas: ["Canada"], related: [{ label: "Guide", href: "/guide/" }] }], 30, "2026-04-01");
  expect(result.findings).toEqual([]);
});
