// Three things a first user hits between `init` and the first published post.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCheck } from "../src/commands/check.js";
import { runInit } from "../src/commands/init.js";
import { runNew } from "../src/commands/new.js";
import { parseArgs } from "../src/commands/shared.js";

const roots: string[] = [];
let zone: string | undefined;
beforeEach(() => { zone = process.env.TZ; });
afterEach(() => {
  vi.useRealTimers();
  if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone;
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function freshBlog(): string {
  const root = mkdtempSync(join(tmpdir(), "blogdawg-first-post-"));
  roots.push(root);
  const args = parseArgs(["blog", "--root", root, "--site", "Field Notes", "--origin", "https://example.test"]);
  expect(runInit(args.positional, args.flags, true).ok).toBe(true);
  return join(root, "blog");
}

function newPost(root: string, title: string): void {
  const args = parseArgs(["post", "--title", title, "--root", root]);
  expect(runNew(args.positional, args.flags, true).ok).toBe(true);
}

const check = (root: string) => runCheck([], parseArgs(["--root", root]).flags, true);
const postFile = (root: string, slug: string) => join(root, "content/posts", `${slug}.md`);
const dateOf = (root: string, slug: string) => /^date: (.+)$/m.exec(readFileSync(postFile(root, slug), "utf8"))?.[1];

function publish(root: string, slug: string): void {
  const file = postFile(root, slug), text = readFileSync(file, "utf8");
  const prose = Array.from({ length: 80 }, (_, i) => `Boat ${i} came home safely.`).join(" ");
  writeFileSync(file, `${text.slice(0, text.indexOf("---", 3) + 3).replace("draft: true\n", "")}\n\n${prose}\n`);
}

function clock(tz: string, instant: string): void {
  process.env.TZ = tz;
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(instant) });
}

it("warns about an unknown author on a draft and fails on a published post", () => {
  const root = freshBlog(), file = join(root, "blog.config.json");
  const config = JSON.parse(readFileSync(file, "utf8"));
  config.authors = [{ id: "ann", name: "Ann", bio: "Ann writes." }];
  writeFileSync(file, JSON.stringify(config));

  const draft = check(root);
  expect(draft.errors).toEqual([]);
  expect(draft.ok).toBe(true);
  expect(draft.warnings).toContainEqual(expect.stringMatching(/^SCHEMA .*hello-world.*author "team" is not in blog\.config\.json/));

  publish(root, "hello-world");
  const published = check(root);
  expect(published.ok).toBe(false);
  expect(published.errors).toContainEqual(expect.objectContaining({ code: "SCHEMA", message: 'author "team" is not in blog.config.json.' }));
  expect(published.warnings.filter((warning) => warning.startsWith("SCHEMA"))).toEqual([]);
});

it("warns when a post is published with the scaffold description", () => {
  const root = freshBlog(), placeholder = () => check(root).warnings.filter((warning) => warning.startsWith("PLACEHOLDER"));
  newPost(root, "Harbour log");
  expect(placeholder()).toEqual([]);

  publish(root, "harbour-log");
  expect(placeholder()).toEqual([expect.stringContaining("harbour-log")]);

  const file = postFile(root, "harbour-log");
  writeFileSync(file, readFileSync(file, "utf8").replace(/^description: .+$/m, "description: Which boats came home, night by night."));
  expect(placeholder()).toEqual([]);
});

it("dates new posts by the writer's own calendar", () => {
  clock("America/Vancouver", "2026-03-11T03:30:00Z"); // 20:30 on the 10th
  const evening = freshBlog();
  newPost(evening, "Harbour log");
  expect([dateOf(evening, "hello-world"), dateOf(evening, "harbour-log")]).toEqual(["2026-03-10", "2026-03-10"]);
});

it("accepts a local date that UTC has not reached, here and on a build host in UTC", () => {
  clock("Asia/Tokyo", "2026-03-10T23:30:00Z"); // 08:30 on the 11th
  const morning = freshBlog();
  expect(dateOf(morning, "hello-world")).toBe("2026-03-11");
  expect(check(morning).errors).toEqual([]);
  process.env.TZ = "UTC";
  expect(check(morning).errors).toEqual([]);

  const file = postFile(morning, "hello-world");
  writeFileSync(file, readFileSync(file, "utf8").replace("date: 2026-03-11", "date: 2026-03-12"));
  expect(check(morning).errors.map((error) => error.code)).toEqual(["STALE-DATE"]);
});
