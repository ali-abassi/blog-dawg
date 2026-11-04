import { expect, it } from "vitest";
import { boundText, countWords, escapeHtml, escapeJsonLd, jaccard, slugifyText, tokensOf } from "../src/core/util.js";

it("escapes HTML text and JSON-LD without corrupting data", () => {
  expect(escapeHtml("Tom & <Jerry>")).toBe("Tom &amp; &lt;Jerry&gt;");
  expect(escapeJsonLd(JSON.stringify({ name: "Tom & Jerry" }))).toBe('{"name":"Tom & Jerry"}');
  expect(escapeJsonLd('{"x":"</script>"}')).toBe('{"x":"\\u003c/script\\u003e"}');
});

it("slugifies, tokenizes, and compares token sets", () => {
  expect(slugifyText("Hello, World! 2026")).toBe("hello-world-2026");
  expect(tokensOf("A vs B: speed!")).toEqual(["a", "vs", "b", "speed"]);
  expect(jaccard(["a", "b"], ["a", "b"])).toBe(1);
  expect(jaccard(["a"], ["b"])).toBe(0);
  expect(jaccard([], [])).toBe(1);
});

it("counts words in HTML and bounds text at word edges", () => {
  expect(countWords("<h1>Hi</h1><p>two words</p>")).toBe(3);
  expect(boundText("one two three", 8)).toBe("one…");
  expect(boundText("short", 60)).toBe("short");
});
