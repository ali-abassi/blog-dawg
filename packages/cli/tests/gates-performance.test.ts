import { expect, it } from "vitest";
import { boilerplateRatio, contentGates } from "../src/core/gates.js";
import { loadSite } from "../src/core/site.js";

function nearIssues(left: { title: string; html: string }, right: { title: string; html: string }): string[] {
  const site = loadSite(new URL("./fixtures/site", import.meta.url).pathname);
  site.posts = [];
  site.rows = [];
  site.hubs = [];
  site.authors = [];
  site.pages = [left, right].map((page, index) => ({ ...page, slug: index === 0 ? "first" : "second", description: index === 0 ? "original" : "different", words: 300 }));
  return contentGates(site).errors.filter(error => error.code === "NEAR-DUP").map(error => error.message);
}

it("keeps inclusive title and body similarity thresholds after caching tokens", () => {
  const titleTokens = Array.from({ length: 20 }, (_, index) => `term${index}`);
  const bodyTokens = Array.from({ length: 25 }, (_, index) => `paragraph${index}`);
  const left = { title: titleTokens.join(" "), html: `<p>${bodyTokens.join(" ")}</p>` };
  expect(nearIssues(left, { title: titleTokens.slice(0, 17).join(" "), html: `<div>${bodyTokens.slice(0, 23).join(" ")}</div>` })).toEqual([
    "title near-duplicate of /blog/first/ in family page.",
    "body near-duplicate of /blog/first/ — review for originality.",
  ]);
  expect(nearIssues(left, { title: titleTokens.slice(0, 16).join(" "), html: `<p>${bodyTokens.slice(0, 22).join(" ")}</p>` })).toEqual([]);
});

it("preserves duplicate-token normalization and the original short-body exemption", () => {
  expect(nearIssues({ title: "Alpha alpha ALPHA", html: "<p>echo</p>" }, { title: "alpha", html: `<p>${"echo ".repeat(60)}</p>` })).toEqual([
    "title near-duplicate of /blog/first/ in family page.",
  ]);
  expect(nearIssues({ title: "Original", html: `<p>${"echo ".repeat(60)}</p>` }, { title: "Different", html: "<p>echo</p>" })).toEqual([
    "body near-duplicate of /blog/first/ — review for originality.",
  ]);
});

it("counts boilerplate once per title with a strict majority and unchanged empty handling", () => {
  expect(boilerplateRatio([])).toBe(0);
  expect(boilerplateRatio(["same"])).toBe(0);
  expect(boilerplateRatio(["", "!!!"])).toBe(0);
  expect(boilerplateRatio(["common a", "common b", "other c", "other d"])).toBe(0);
  expect(boilerplateRatio(["same SAME a", "same b", "same c", "other d"])).toBe(3 / 8);
  expect(boilerplateRatio(Array.from({ length: 1000 }, (_, index) => `shared shared specific${index}`))).toBe(0.5);
});

it("matches exhaustive comparisons across families, empty tokens, drafts and asymmetric bodies", async () => {
  const { nearDupGate } = await import("../src/core/gates.js");
  const { tokensOf } = await import("../src/core/util.js");
  const sets = (text: string) => new Set(tokensOf(text));
  const similar = (left: Set<string>, right: Set<string>, threshold: number) => {
    const [small, large] = left.size <= right.size ? [left, right] : [right, left];
    if (!large.size) return true;
    if (small.size / large.size < threshold) return false;
    let shared = 0;
    for (const token of small) if (large.has(token)) shared++;
    return shared / (small.size + large.size - shared) >= threshold;
  };
  const exhaustive = (refs: import("../src/core/gates.js").PageRef[]) => {
    const active = refs.filter(ref => !ref.draft);
    const issues: {code: string; path: string; message: string}[] = [];
    const add = (path: string, message: string) => issues.push({ code: "NEAR-DUP", path, message });
    for (let i = 0; i < active.length; i++) for (let j = i + 1; j < active.length; j++) {
      const a = active[i]!, b = active[j]!;
      const aBody = a.html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
      const bBody = b.html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
      if (a.family && a.family === b.family) {
        if (similar(sets(a.title), sets(b.title), 0.85)) add(b.urlPath, `title near-duplicate of ${a.urlPath} in family ${a.family}.`);
        if (similar(sets(a.description), sets(b.description), 0.85)) add(b.urlPath, `description near-duplicate of ${a.urlPath} in family ${a.family}.`);
      }
      if (aBody.length > 200 && similar(sets(aBody), sets(bBody), 0.92)) add(b.urlPath, `body near-duplicate of ${a.urlPath} — review for originality.`);
    }
    return issues;
  };
  let seed = 1234567;
  const rand = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % n; };
  const texts = ["", "!!!", "Alpha", "alpha ALPHA", "alpha beta", "alpha beta gamma", Array.from({ length: 20 }, (_, i) => `t${i}`).join(" "), Array.from({ length: 17 }, (_, i) => `t${i}`).join(" ")];
  const bodies = ["", "!".repeat(220), "word", "word ".repeat(55), "other ".repeat(55), `<p>${Array.from({length: 30}, (_, i) => `token${i}`).join(" ")}</p>`];
  for (let round = 0; round < 30; round++) {
    const refs = Array.from({ length: 40 }, (_, i) => ({ kind: "page", key: String(i), rel: String(i), urlPath: `/${i}/`, words: 0, title: texts[rand(texts.length)]!, description: texts[rand(texts.length)]!, html: bodies[rand(bodies.length)]!, family: ["", "page", "guide"][rand(3)]!, draft: rand(8) === 0 }));
    expect(nearDupGate(refs)).toEqual(exhaustive(refs));
  }
  for (let round = 0; round < 20; round++) {
    const refs = Array.from({ length: 35 }, (_, i) => {
      const base = Array.from({ length: 10 + rand(25) }, (_, j) => `shared${j}`);
      for (let k = 0, edits = rand(5); k < edits; k++) base[rand(base.length)] = `unique${i}x${k}`;
      const text = base.join(" ");
      return { kind: "page", key: String(i), rel: String(i), urlPath: `/${i}/`, words: 0, title: text, description: text, html: `<p>${text} ${"padding ".repeat(40)}</p>`, family: "page", draft: false };
    });
    expect(nearDupGate(refs)).toEqual(exhaustive(refs));
  }
});
