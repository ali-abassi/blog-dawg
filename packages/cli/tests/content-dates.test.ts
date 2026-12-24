// The STALE-DATE gate compares a post's `updated` with the date its content changed in git.
// Deploy hosts and CI clone shallowly, and rebases rewrite commit dates.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { loadPosts } from "../src/core/content.js";

const scratch = mkdtempSync(join(tmpdir(), "blogdawg-dates-"));
const full = join(scratch, "full"), shallow = join(scratch, "shallow");

function git(cwd: string, args: string[], authored = "2026-03-01", committed = authored): void {
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], {
    cwd, stdio: "ignore", env: { ...process.env, GIT_AUTHOR_DATE: `${authored}T12:00:00Z`, GIT_COMMITTER_DATE: `${committed}T12:00:00Z` },
  });
}

function post(root: string, name: string, edit = ""): void {
  writeFileSync(join(root, "content", "posts", `${name}.md`), `---\ntitle: ${name}\ndescription: d\ndate: 2026-01-05\n---\nbody of ${name}${edit}\n`);
}

const dates = (root: string) => Object.fromEntries(loadPosts(root, "").map(item => [item.slug, item.mtime]));

beforeAll(() => {
  mkdirSync(join(full, "content", "posts"), { recursive: true });
  git(full, ["init", "-q", "-b", "main"]);
  post(full, "old-post");
  git(full, ["add", "-A"]);
  git(full, ["commit", "-qm", "written"], "2026-01-05");
  post(full, "old-post", ", corrected");
  git(full, ["commit", "-qam", "corrected"], "2026-01-20", "2026-02-20");
  post(full, "old-post", ", corrected twice");
  git(full, ["commit", "-qam", "corrected again"], "2026-02-01", "2026-02-21");
  post(full, "new-post");
  git(full, ["add", "-A"]);
  git(full, ["commit", "-qm", "later"], "2026-03-01");
  git(scratch, ["clone", "-q", "--depth", "1", `file://${full}`, shallow]);
});
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

it("dates a post by its last edit, not by a rebase or the commit that first added it", () => {
  expect(dates(full)).toEqual({ "old-post": "2026-02-01", "new-post": "" });
});

it("claims no content date for history a shallow clone does not have", () => {
  expect(dates(shallow)).toEqual({ "old-post": "", "new-post": "" });
});
