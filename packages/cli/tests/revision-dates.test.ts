import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { revisionDates } from "../src/core/content.js";

function git(cwd: string, date: string, ...args: string[]): void {
  execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args], {
    cwd, stdio: "ignore", env: { ...process.env, GIT_COMMITTER_DATE: `${date}T12:00:00Z`, GIT_AUTHOR_DATE: `${date}T12:00:00Z` },
  });
}

it("dates an article by its last edit, not by the commit or shallow clone that added it", () => {
  const repo = mkdtempSync(join(tmpdir(), "blogdawg-dates-")), posts = join(repo, "site/content/posts");
  mkdirSync(posts, { recursive: true });
  for (const slug of ["edited", "copied"]) writeFileSync(join(posts, `${slug}.md`), "first\n");
  git(repo, "2026-01-05", "init", "-q");
  git(repo, "2026-01-05", "add", ".");
  git(repo, "2026-01-05", "commit", "-qm", "add");
  expect(revisionDates(posts).size).toBe(0);
  for (const [text, date] of [["second\n", "2026-02-01"], ["third\n", "2026-03-01"]] as const) {
    writeFileSync(join(posts, "edited.md"), text);
    git(repo, date, "commit", "-qam", "edit");
  }
  expect([...revisionDates(posts)]).toEqual([["edited", "2026-03-01"]]);
  const shallow = join(repo, "shallow");
  git(repo, "2026-03-02", "clone", "-q", "--depth", "1", `file://${repo}`, shallow);
  expect(revisionDates(join(shallow, "site/content/posts")).size).toBe(0);
});

it("knows no dates outside git", () => {
  expect(revisionDates(mkdtempSync(join(tmpdir(), "blogdawg-nogit-"))).size).toBe(0);
});
