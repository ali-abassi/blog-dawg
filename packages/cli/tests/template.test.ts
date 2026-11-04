import { expect, it } from "vitest";
import { compose, renderTemplate } from "../src/core/template.js";

it("substitutes escaped and raw placeholders", () => {
  expect(renderTemplate("<h1>{{title}}</h1>{{{body}}}", { title: "A & B", body: "<p>raw</p>" })).toBe(
    "<h1>A &amp; B</h1><p>raw</p>",
  );
  expect(renderTemplate("{{missing}}!", {})).toBe("!");
});

it("expands list sections with item context and shadowing", () => {
  const source = "{{#items}}<li>{{name}} of {{place}}</li>{{/items}}";
  const context = { place: "blog", items: [{ name: "a" }, { name: "b", place: "hub" }] };
  expect(renderTemplate(source, context)).toBe("<li>a of blog</li><li>b of hub</li>");
});

it("renders string lists via {{.}} and skips empty sections", () => {
  expect(renderTemplate("<ul>{{#tags}}<li>{{.}}</li>{{/tags}}</ul>", { tags: ["x", "y"] })).toBe("<ul><li>x</li><li>y</li></ul>");
  expect(renderTemplate("a{{#empty}}b{{/empty}}c", { empty: [] })).toBe("ac");
  expect(renderTemplate("a{{#flag}}b{{/flag}}c", { flag: "yes" })).toBe("abc");
});

it("rejects unclosed tags", () => {
  expect(() => renderTemplate("{{title", { title: "x" })).toThrow("unclosed");
  expect(() => renderTemplate("{{{body}", { body: "x" })).toThrow("unclosed");
});

it("composes {field} patterns from row strings", () => {
  expect(compose("{a} vs {b}", { a: "X", b: "Y" })).toBe("X vs Y");
  expect(compose("{missing}!", {})).toBe("!");
});
