import { expect, it } from "vitest";
import { mkdtempSync, rmSync, existsSync, cpSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadSite } from "../src/core/site.js";
import { renderAll } from "../src/core/build.js";
import { extraPaths, themeAssetIssues, writeBuild } from "../src/core/emit.js";
import { runBuild } from "../src/commands/build.js";
import { createPreviewServer } from "../src/commands/serve.js";

it("ships Guide's optional timeline as a correctly served local asset and preserves a script-free setting", async () => {
  const temp = mkdtempSync(join(tmpdir(), "blogdawg-guide-progress-")), root = join(temp, "site"), out = join(temp, "out");
  // Building writes state into the site folder, and other tests copy the shared one meanwhile.
  cpSync(new URL("./fixtures/site", import.meta.url).pathname, root, { recursive: true });
  const site = loadSite(root);
  site.config.theme = "guide";
  for (const post of site.posts) post.mtime = post.updated;
  const server = createPreviewServer(root, out, true);
  try {
    const rendered = renderAll(site, extraPaths(site));
    expect(rendered.report.errors).toEqual([]);
    await writeBuild(site, rendered, out);
    await new Promise<void>((done, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", done); });
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("missing server address");
    const origin = `http://127.0.0.1:${address.port}`;
    const article = await (await fetch(`${origin}/blog/alpha/`)).text();
    expect(article).toContain('aria-label="Reading position"');
    expect(article).toContain('class="bk-reading-progress" hidden');
    const script = await fetch(`${origin}/blog/guide-progress.js`);
    expect(script.status).toBe(200);
    expect(script.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
    expect(script.headers.get("x-content-type-options")).toBe("nosniff");
    expect((await script.text()).length).toBeGreaterThan(500);
    expect(rendered.pages.get("/blog/")).not.toContain('guide-progress.js');

    site.config.article!.readingProgress = false;
    site.config.article!.listen = false;
    site.config.article!.aiLinks = false;
    const disabled = renderAll(site, extraPaths(site));
    expect(extraPaths(site).has("/blog/guide-progress.js")).toBe(false);
    expect(disabled.pages.get("/blog/alpha/")).not.toContain('guide-progress.js');
    expect(disabled.pages.get("/blog/alpha/")).toContain('class="bk-guide-rail"');
    const plain = join(out, "disabled");
    await writeBuild(site, disabled, plain);
    expect(existsSync(join(plain, "blog/guide-progress.js"))).toBe(false);
  } finally {
    server.closeAllConnections();
    await new Promise<void>(done => server.close(() => done()));
    rmSync(temp, { recursive: true, force: true });
  }
});


it("rejects a conflicting owner script before writing any build output", async () => {
  const root = mkdtempSync(join(tmpdir(), "blogdawg-guide-collision-"));
  try {
    cpSync(new URL("./fixtures/site", import.meta.url).pathname, root, { recursive: true });
    const path = join(root, "blog.config.json");
    const config = JSON.parse(readFileSync(path, "utf8"));
    config.theme = "guide";
    writeFileSync(path, JSON.stringify(config));
    const asset = join(root, "static/guide-progress.js");
    writeFileSync(asset, "// owner's script");
    const out = join(root, "output");
    const result = await runBuild([], { values: new Map([["root", root], ["out", out]]), bools: new Set() }, true);
    expect(result.ok).toBe(false);
    expect(result.errors).toContainEqual(expect.objectContaining({ code: "theme-asset", path: "static/guide-progress.js" }));
    expect(existsSync(out)).toBe(false);
    expect(readFileSync(asset, "utf8")).toBe("// owner's script");
    const site = loadSite(root);
    site.config.article!.readingProgress = false;
    expect(themeAssetIssues(site)).toEqual([]);
    site.config.article!.readingProgress = true;
    site.config.theme = "studio";
    expect(themeAssetIssues(site)).toEqual([]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
