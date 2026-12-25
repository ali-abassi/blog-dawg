import { afterEach, expect, it } from "vitest";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCheck } from "../src/commands/check.js";
import { runConfig } from "../src/commands/config.js";
import { runInit } from "../src/commands/init.js";
import { runNew } from "../src/commands/new.js";
import { runPost } from "../src/commands/post.js";
import { runDirectory } from "../src/commands/directory.js";
import { parseArgs } from "../src/commands/shared.js";
import { loadConfig } from "../src/core/config.js";
import { blogPosting, profilePage } from "../src/core/schema.js";
import { loadSite, renderCta } from "../src/core/site.js";
import { makePost } from "./helpers.js";

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

function freshBlog(): string {
  const root = mkdtempSync(join(tmpdir(), "blogdawg-fresh-regression-"));
  roots.push(root);
  const args = parseArgs(["blog", "--root", root, "--site", "Field Notes", "--origin", "https://example.test", "--theme", "guide"]);
  expect(runInit(args.positional, args.flags, true).ok).toBe(true);
  return join(root, "blog");
}

it("scaffolds a team as an organization, without inventing an offer, and preserves explicit offers", () => {
  const root = freshBlog(), config = loadConfig(root);
  expect(config.authors[0]).toMatchObject({ id: "team", type: "Organization" });
  expect(renderCta(config)).toBe("");
  expect(loadSite(root).ctaHtml).toBe("");
  const post = { ...makePost(), authors: ["team"] };
  const article = blogPosting(config, post, "https://example.test/blog/post/", "https://example.test/cover.png");
  expect(article.author).toEqual([expect.objectContaining({ "@type": "Organization", name: "Field Notes team" })]);
  expect(profilePage(config, "team").mainEntity).toEqual(expect.objectContaining({ "@type": "Organization" }));

  const args = parseArgs(["set", "site", "cta", '{"title":"Read our guide","body":"A useful resource.","linkLabel":"Read","linkHref":"/guide/"}', "--root", root]);
  expect(runConfig(args.positional, args.flags, true).ok).toBe(true);
  expect(renderCta(loadConfig(root))).toContain('href="/guide/"');
});

it("defaults legacy authors to Person, validates types, and omits person-only role from organization schema", () => {
  const root = freshBlog(), file = join(root, "blog.config.json");
  const raw = JSON.parse(readFileSync(file, "utf8"));
  delete raw.authors[0].type;
  raw.authors[0].role = "Editor";
  writeFileSync(file, JSON.stringify(raw));
  let config = loadConfig(root);
  expect(config.authors[0]?.type).toBe("Person");
  expect(profilePage(config, "team").mainEntity).toMatchObject({ "@type": "Person", jobTitle: "Editor" });
  raw.authors[0].type = "Organization";
  writeFileSync(file, JSON.stringify(raw));
  config = loadConfig(root);
  expect(profilePage(config, "team").mainEntity).not.toHaveProperty("jobTitle");
  raw.authors[0].type = "Company";
  writeFileSync(file, JSON.stringify(raw));
  expect(() => loadConfig(root)).toThrow('must be "Person" or "Organization"');
});

it("tells the first post's writer the word count that check enforces", () => {
  const root = freshBlog(), file = join(root, "content/posts/hello-world.md");
  const sample = readFileSync(file, "utf8"), stated = Number(/at least (\d+) words/.exec(sample)?.[1]);
  const prose = Array.from({ length: stated }, (_, i) => `Boat ${i} came home safely.`).join(" ").split(" ");
  const publish = (words: number) => {
    const head = sample.slice(0, sample.indexOf("---", 3) + 3).replace("draft: true\n", "");
    writeFileSync(file, `${head}\n\n${prose.slice(0, words).join(" ")}\n`);
    return runCheck([], parseArgs(["--root", root]).flags, true);
  };
  expect(publish(stated - 1).errors.map((error) => error.code)).toContain("THIN");
  expect(publish(stated).errors).toEqual([]);
});

it("explains a strict failure caused by warnings without converting them into errors", () => {
  const root = freshBlog();
  const normal = runCheck([], parseArgs(["--root", root]).flags, true);
  const strict = runCheck([], parseArgs(["--root", root, "--strict"]).flags, true);
  expect(normal.ok).toBe(true);
  expect(normal.data).toMatchObject({ strict: false, failureReason: null });
  expect(strict.ok).toBe(false);
  expect(strict.errors).toEqual([]);
  expect(strict.warnings.length).toBeGreaterThan(0);
  expect(strict.data).toMatchObject({ strict: true, failureReason: "strict-warnings" });
});

it("asks for publication-date review when a draft is published without an explicit date", () => {
  const root = freshBlog();
  const create = parseArgs(["post", "--title", "Date review", "--root", root]);
  runNew(create.positional, create.flags, true);
  const update = (flags: string[]) => {
    const args = parseArgs(["update", "date-review", "--root", root, ...flags]);
    return runPost(args.positional, args.flags, true);
  };
  const published = update(["--draft", "false"]);
  expect(published.warnings.some(warning => warning.includes("Publishing with the existing date"))).toBe(true);
  expect(published.data.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  update(["--draft", "true"]);
  expect(update(["--draft", "false", "--date", "2025-01-01", "--updated", "2025-01-01"]).warnings).toEqual([]);
});

it("explains that initializing a directory does not publish an empty collection", () => {
  const root = freshBlog();
  const args = parseArgs(["init", "resources", "--title", "Resources", "--description", "Useful resources", "--root", root]);
  const result = runDirectory(args.positional, args.flags, true);
  expect(result.data.publicationCondition).toContain("empty and draft-only directories do not emit public routes");
});
