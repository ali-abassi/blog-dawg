import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { contrast, parseColor, proposeBrand, type Capture, type Styled } from "../src/core/brand.js";
import { findChrome } from "../src/core/chrome.js";

const CLI = new URL("../dist/cli.js", import.meta.url).pathname;
const roots: string[] = [];
let server: Server, base = "";
afterAll(() => { server?.close(); for (const root of roots) rmSync(root, { recursive: true, force: true }); });

const styled = (over: Partial<Styled>): Styled => ({ tag: "div", text: "", color: "rgb(20, 20, 20)", background: "rgba(0, 0, 0, 0)", fontFamily: "Inter, sans-serif", fontSize: "16px", fontWeight: "400", letterSpacing: "normal", lineHeight: "24px", borderRadius: "0px", borderColor: "rgb(20, 20, 20)", borderWidth: "0px", boxShadow: "none", padding: "0px", textTransform: "none", ...over });
const capture = (over: Partial<Capture>): Capture => ({ url: "https://harbor.test", capturedAt: "", title: "", description: "", themeColor: "", pageBg: "rgb(255, 255, 255)", body: styled({}), h1: styled({ color: "rgb(17, 24, 39)" }), h2: null, p: styled({ color: "rgb(55, 65, 81)" }), small: null, code: null, card: null, buttons: [], links: [], header: null, footer: null, logo: null, icon: "", vars: {}, fonts: [], copy: { headline: "", sub: "", ctas: [] }, ...over });

it("parses colours and measures contrast", () => {
  expect(parseColor("#0a6b4f")).toEqual([10, 107, 79]);
  expect(parseColor("rgb(255, 0, 0)")).toEqual([255, 0, 0]);
  expect(parseColor("rgba(0, 0, 0, 0)")).toBeNull();
  expect(contrast([0, 0, 0], [255, 255, 255])).toBe(21);
});

it("proposes tokens: brand variables beat a promo button, links reach 4.5:1, cards set the radius", () => {
  const proposal = proposeBrand(capture({
    buttons: [styled({ background: "rgb(228, 242, 34)", borderRadius: "9999px", paddingLeft: "12px" } as Partial<Styled>)],
    links: ["rgb(120, 200, 255)", "rgb(120, 200, 255)"],
    vars: { "--color-brand": "#38bdf8" },
    card: styled({ borderRadius: "12px", background: "rgb(249, 250, 251)", borderColor: "rgb(229, 231, 235)" }),
  }));
  expect(proposal.accentCandidates[0]!.from).toContain("--color-brand");
  expect(proposal.contrast.accentOnPaper).toBeGreaterThanOrEqual(4.5);
  expect(proposal.tokens.radius).toBe(12);
  expect(proposal.tokens.paper).toBe("#FFFFFF");
  expect(proposal.notes.join(" ")).toContain("pill-shaped");
  expect(proposal.theme).toBe("guide");
  expect(proposeBrand(capture({ h1: styled({ fontFamily: "\"Tiempos Headline\", Georgia, serif" }) })).theme).toBe("editorial");
});

it("lightens the accent on dark sites and flags a weak accent", () => {
  const proposal = proposeBrand(capture({ pageBg: "rgb(8, 9, 10)", h1: styled({ color: "rgb(247, 248, 248)" }), p: styled({ color: "rgb(200, 200, 200)" }), buttons: [styled({ background: "rgb(60, 60, 200)" })] }));
  expect(proposal.contrast.accentOnPaper).toBeGreaterThanOrEqual(4.5);
  expect(proposal.notes.join(" ")).toMatch(/toward white|rests on one element/);
});

beforeAll(async () => {
  server = createServer((req, res) => {
    if (req.url === "/style.css") { res.writeHead(200, { "Content-Type": "text/css" }); res.end(":root{--brand-accent:#0a6b4f}body{background:#fbfaf7;color:#1c1b19;font-family:Georgia,serif}h1{color:#1c1b19}a.button{background:#0a6b4f;color:#fff;padding:10px 16px;border-radius:6px;display:inline-block}"); return; }
    res.writeHead(200, { "Content-Type": "text/html" });
    res.end("<!doctype html><html><head><link rel=stylesheet href=/style.css><meta name=description content='Tide tables'></head><body><header><svg width=40 height=20 viewBox='0 0 40 20'><rect width=40 height=20 fill=currentColor /></svg><a href=/>Harbor</a></header><main><h1>Know the tide</h1><p>Plan launches around high water.</p><a class=button href=/start>Start free</a></main><footer><p>Harbor Notes</p></footer></body></html>");
  });
  await new Promise<void>(done => server.listen(0, "127.0.0.1", () => done()));
  const address = server.address();
  base = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`;
});

it.skipIf(!findChrome())("captures a live page in Chrome and applies it to a blog", async () => {
  const dir = mkdtempSync(join(tmpdir(), "blogdawg-brand-")); roots.push(dir);
  const root = join(dir, "blog");
  expect(spawnSync(process.execPath, [CLI, "init", root, "--site", "Harbor Notes", "--origin", "https://harbor.test"]).status).toBe(0);
  // The page server lives in this process, so the CLI must run asynchronously.
  const captured = await new Promise<{ status: number | null; stdout: string; stderr: string }>(done => {
    const child = spawn(process.execPath, [CLI, "brand", "capture", "--url", base, "--root", root, "--json"]);
    let stdout = "", stderr = "";
    child.stdout.on("data", chunk => { stdout += chunk; }); child.stderr.on("data", chunk => { stderr += chunk; });
    child.on("close", status => done({ status, stdout, stderr }));
  });
  expect(captured.status, captured.stdout + captured.stderr).toBe(0);
  const data = JSON.parse(captured.stdout).data;
  expect(data.proposal.tokens.accent).toBe("#0A6B4F");
  expect(data.proposal.tokens.paper).toBe("#FBFAF7");
  expect(data.proposal.theme).toBe("editorial");
  expect(data.copy.headline).toBe("Know the tide");
  expect(existsSync(join(root, ".blogdawg/brand/site-1440.png"))).toBe(true);
  expect(readFileSync(join(root, ".blogdawg/brand/header.html"), "utf8")).toContain("<svg");
  const applied = spawnSync(process.execPath, [CLI, "brand", "apply", "--root", root, "--json"], { encoding: "utf8" });
  expect(applied.status, applied.stdout + applied.stderr).toBe(0);
  const config = JSON.parse(readFileSync(join(root, "blog.config.json"), "utf8"));
  expect(config.theme).toBe("editorial");
  expect(config.brand.accent).toBe("#0A6B4F");
  expect(config.brand.logo).toBe("/blog/brand/logo.svg");
  expect(readFileSync(join(root, "static/brand/logo.svg"), "utf8")).not.toContain("currentColor");
  expect(spawnSync(process.execPath, [CLI, "check", "--root", root]).status).toBe(0);
  writeFileSync(join(dir, "done"), "1");
}, 120_000);

it("gives a custom site shell the theme attribute the theme CSS keys on", () => {
  const dir = mkdtempSync(join(tmpdir(), "blogdawg-shell-")); roots.push(dir);
  const root = join(dir, "blog"), out = join(dir, "dist");
  expect(spawnSync(process.execPath, [CLI, "init", root, "--site", "Harbor Notes", "--origin", "https://harbor.test"]).status).toBe(0);
  writeFileSync(join(root, "templates/site.html"), "<!doctype html><html lang=\"{{lang}}\"><head>{{{head}}}</head><body class=\"site\">{{{header}}}<main class=\"{{mainClass}}\">{{{main}}}</main>{{{footer}}}{{{analytics}}}</body></html>");
  expect(spawnSync(process.execPath, [CLI, "build", "--root", root, "--out", out]).status).toBe(0);
  const home = readFileSync(join(out, "blog/index.html"), "utf8");
  expect(home).toMatch(/<body data-theme="[a-z]+" class="site">/);
  writeFileSync(join(root, "templates/site.html"), "<!doctype html><html><head>{{{head}}}</head><body data-theme=\"guide\">{{{header}}}<main>{{{main}}}</main>{{{footer}}}</body></html>");
  expect(spawnSync(process.execPath, [CLI, "build", "--root", root, "--out", out]).status).toBe(0);
  expect(readFileSync(join(out, "blog/index.html"), "utf8")).toContain("<body data-theme=\"guide\">");
});
