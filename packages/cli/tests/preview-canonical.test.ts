import { expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createPreviewServer } from "../src/commands/serve.js";

it.each([true, false])("normalizes preview page URLs without losing query strings (trailingSlash=%s)", async trailingSlash => {
  const root = mkdtempSync(join(tmpdir(), "blogdawg-preview-")), out = join(root, "out");
  mkdirSync(join(out, "blog", "article"), { recursive: true });
  writeFileSync(join(out, "blog", "article", "index.html"), "directory page");
  writeFileSync(join(out, "blog", "flat.html"), "flat page");
  writeFileSync(join(out, "blog", "article.md"), "markdown");
  const server = createPreviewServer(root, out, trailingSlash);
  try {
    await new Promise<void>((done, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", done); });
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("missing server address");
    const origin = `http://127.0.0.1:${address.port}`;
    const path = trailingSlash ? "/blog/article?utm=test" : "/blog/flat/?utm=test";
    const redirect = await fetch(`${origin}${path}`, { redirect: "manual" });
    expect(redirect.status).toBe(trailingSlash ? 302 : 307);
    expect(redirect.headers.get("location")).toBe(trailingSlash ? "/blog/article/?utm=test" : "/blog/flat?utm=test");
    expect((await fetch(`${origin}/blog/article.md`, { redirect: "manual" })).status).toBe(200);
    expect((await fetch(`${origin}/blog/missing/`, { redirect: "manual" })).status).toBe(404);
    if (!trailingSlash) expect((await fetch(`${origin}/blog/article/`, { redirect: "manual" })).status).toBe(200);
  } finally {
    server.closeAllConnections();
    await new Promise<void>(done => server.close(() => done()));
    rmSync(root, { recursive: true, force: true });
  }
});
