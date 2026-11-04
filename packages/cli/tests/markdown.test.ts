import { expect, it } from "vitest";
import { extractFaq, renderBlocks, renderBody, renderInline } from "../src/core/markdown.js";

it("renders Markdown with heading ids and inline code", () => {
  const html = renderBody("# Title\n\nSome `code` and **bold**.\n", "test", "");
  expect(html).toContain('<h1 id="title">Title</h1>');
  expect(html).toContain("<code>code</code>");
});

it("renders each ::: component in place", () => {
  const html = renderBody(
    [
      "::: callout tip",
      "Stay hydrated.",
      ":::",
      "",
      "::: figure /img.png | A chart | Growth | 800x400",
      ":::",
      "",
      "::: table Monthly",
      "month,signups",
      "jan,10",
      ":::",
      "",
      "::: example Acme | 10 ads · 2026 | https://example.com | /acme.png",
      "Leads with the number.",
      ":::",
      "",
      "::: faq",
      "### Is it fast?",
      "Yes.",
      ":::",
      "",
      "::: cta",
      ":::",
      "",
    ].join("\n"),
    "test",
    "<div>CTA</div>",
  );
  expect(html).toContain("bk-callout-tip");
  expect(html).toContain('<img src="/img.png" alt="A chart"');
  expect(html).toContain('width="800" height="400"');
  expect(html).toContain("<caption>Monthly</caption>");
  expect(html).toContain("bk-example-facts");
  expect(html).toContain('href="https://example.com"');
  expect(html).toContain("bk-faq-item");
  expect(html).toContain("<div>CTA</div>");
});

it("rejects unknown components, unclosed blocks, and missing alt", () => {
  expect(() => renderBody("::: nope\nx\n:::\n", "w", "")).toThrow("unknown component");
  expect(() => renderBody("::: callout\nx\n", "w", "")).toThrow("unclosed");
  expect(() => renderBody("::: figure /a.png | \n:::\n", "w", "")).toThrow("alt text");
  expect(renderBody("::: figure /a.png |  | decorative\n:::\n", "w", "")).toContain('alt=""');
});

it("extracts visible FAQ sections without emitting schema", () => {
  const html = renderBody("## Frequently asked questions\n\n### Why?\n\nBecause.\n", "w", "");
  expect(extractFaq(html)).toEqual([{ question: "Why?", answer: "Because." }]);
  expect(extractFaq("<p>none</p>")).toEqual([]);
});

it("renders inline Markdown for component bodies", () => {
  expect(renderInline("**bold**")).toBe("<strong>bold</strong>");
});

it("adds noopener to external Markdown and example links only", () => {
  const links = renderBody("[Outside](https://example.com) and [inside](/blog/post).", "test", "");
  expect(links).toContain('<a rel="noopener" href="https://example.com">Outside</a>');
  expect(links).toContain('<a href="/blog/post">inside</a>');
  const card = renderBody("::: example Sample | A fact | https://example.com | /sample.png\nWhy it works.\n:::", "test", "");
  expect(card.match(/rel="noopener"/g)).toHaveLength(2);
  expect(card).not.toContain("nofollow");
});

it("keeps Markdown tables readable inside a focusable scroll region", () => {
  const source = "| Brand | Days |\n| --- | ---: |\n| Huel | 268 |";
  const html = renderBody(source, "test", "");
  expect(html).toContain('<div class="bk-table" role="region" aria-label="Table" tabindex="0"><table>');
  expect(html).toContain("<th>Brand</th>");
  expect(renderBlocks(source)).toContain('class="bk-table"');
  expect(renderBody("::: table Data\nbrand,days\nHuel,268\n:::", "test", "").match(/class="bk-table"/g)).toHaveLength(1);
});
