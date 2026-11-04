import { expect, it } from "vitest";
import { hasFlag, parseArgs } from "../src/commands/shared.js";

it("keeps command positions intact when agent flags come first", () => {
  const { positional, flags } = parseArgs(["--json", "post", "get", "guide", "--root", "my blog"]);
  expect(positional).toEqual(["post", "get", "guide"]);
  expect(hasFlag(flags, "json")).toBe(true);
  expect(flags.values.get("root")).toBe("my blog");
  expect(parseArgs(["--json=false", "list"]).flags.bools.has("json")).toBe(false);
  expect(parseArgs(["file", "--", "--literal"]).positional).toEqual(["file", "--literal"]);
  expect(() => parseArgs(["--json=perhaps"])).toThrow("true or false");
});
