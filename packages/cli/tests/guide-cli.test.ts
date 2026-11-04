import { expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "../src/core/config.js";

const executable = fileURLToPath(new URL("../dist/cli.js", import.meta.url));

it("lets an owner discover, initialize and configure Guide entirely through the CLI", () => {
  const folder = mkdtempSync(join(tmpdir(), "blogdawg-guide-cli-"));
  const root = join(folder, "blog");
  function cli(at: string, ...args: string[]): { data: Record<string, any> } {
    const result = spawnSync(process.execPath, [executable, ...args, "--root", at, "--json"], { encoding: "utf8", timeout: 15000 });
    expect(result.error).toBeUndefined();
    expect(result.status, `${args.join(" ")}\n${result.stdout}\n${result.stderr}`).toBe(0);
    const response = JSON.parse(result.stdout);
    expect(response.ok).toBe(true);
    return response;
  }
  try {
    expect(cli(folder, "theme", "list").data.themes).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: "guide", name: "Guide" }),
      expect.objectContaining({ id: "ledger", name: "Ledger" }),
    ]));
    cli(folder, "init", "blog", "--theme", "guide", "--site", "Field Notes", "--origin", "https://field.example.test");
    expect(loadConfig(root)).toMatchObject({ theme: "guide", brand: {
      accent: "#256f9d", ink: "#333b37", paper: "#f6f7f3", muted: "#626c64", hairline: "#dfe4dc", wash: "#ecefe8", radius: 8,
    } });
    cli(root, "config", "set", "site", "brand.accent", JSON.stringify("#295942"));
    cli(root, "theme", "use", "studio");
    cli(root, "theme", "use", "guide");
    expect(loadConfig(root)).toMatchObject({ theme: "guide", brand: { accent: "#295942", paper: "#f6f7f3" } });
    cli(root, "config", "set", "site", "theme", JSON.stringify("editorial"));
    cli(root, "config", "set", "site", "theme", JSON.stringify("guide"));
    cli(root, "config", "validate", "site");
    cli(root, "config", "set", "site", "article.readingProgress", "false");
    expect(loadConfig(root).article?.readingProgress).toBe(false);
    cli(root, "config", "set", "site", "article.readingProgress", "true");
    expect(loadConfig(root).article?.readingProgress).toBe(true);
    for (const field of ["downloadPdf", "listen", "aiLinks"]) {
      cli(root, "config", "set", "site", `article.${field}`, "false");
      expect(loadConfig(root).article?.[field as "downloadPdf" | "listen" | "aiLinks"]).toBe(false);
      cli(root, "config", "set", "site", `article.${field}`, "true");
    }
    cli(root, "config", "set", "site", "article.aiPrompt", JSON.stringify("Read {url} from {brand}."));
    expect(loadConfig(root).article?.aiPrompt).toBe("Read {url} from {brand}.");
    expect(loadConfig(root)).toMatchObject({ theme: "guide", brand: { accent: "#295942" } });
    expect(JSON.parse(readFileSync(join(root, "blog.config.json"), "utf8")).theme).toBe("guide");
  } finally { rmSync(folder, { recursive: true, force: true }); }
}, 30000);

it("prints a runnable setup command for a separate root containing spaces and shell characters", () => {
  const folder = mkdtempSync(join(tmpdir(), "blogdawg-setup-"));
  const name = `Maya's $(touch injected) notes`, root = join(folder, name);
  try {
    const init = spawnSync(process.execPath, [executable, "init", name, "--root", folder, "--site", "Field Notes", "--origin", "https://field.example.test"], { encoding: "utf8" });
    expect(init.status, init.stderr).toBe(0);
    const next = init.stdout.match(/then run (.+)\.\n/)?.[1];
    expect(next).toBeDefined();
    const check = spawnSync("/bin/sh", ["-c", `blogdawg() { "${process.execPath}" "$BLOGDAWG_ENTRY" "$@" --json; }; ${next}`], {
      cwd: folder, encoding: "utf8", env: { ...process.env, BLOGDAWG_ENTRY: executable },
    });
    expect(check.status, check.stderr).toBe(0);
    expect(JSON.parse(check.stdout)).toMatchObject({ ok: true, command: "check", errors: [] });
    expect(existsSync(join(folder, "injected"))).toBe(false);
    expect(loadConfig(root).siteName).toBe("Field Notes");
  } finally { rmSync(folder, { recursive: true, force: true }); }
});
