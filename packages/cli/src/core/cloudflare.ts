import { createHash } from "node:crypto";
import { existsSync, mkdirSync, statSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { seoElements, seoHtml } from "./seo-html.js";
import { loadSite, publishedPosts, type Site } from "./site.js";
import { readConfigText, safeOutputFile, writeConfigText } from "./files.js";
import { canonicalPath, outputFile, pagePath } from "./urls.js";
import { articlePdfPath } from "./article-pdf.js";
import { contentProtection, contentWorkerPath, type ContentProtectionOptions } from "./cloudflare-content.js";
import { checkDirectorySearchOutput, directoryIndexExclusions, directoryProtection, type DirectoryProtection } from "./cloudflare-protection.js";
import { CLOUDFLARE_ASSET_BYTES, assertCloudflareCapacity, assertCloudflareRedirectCapacity, scanCloudflareAssets, type CloudflareCapacity } from "./cloudflare-capacity.js";
import { checkRedirectOutput, cloudflareRedirects, loadRedirects } from "./redirects.js";
import { stateDir } from "./state.js";

interface FilePlan { path: string; content: string; previous: string | undefined }
interface SavedPlan { version: 1; files: { path: string; sha256: string }[] }
export interface CloudflarePlan {
  config: string;
  out: string;
  name: string;
  files: FilePlan[];
  warnings: string[];
  state: string;
  stateBefore: string | undefined;
  protection: DirectoryProtection | null;
  indexExclusions: string[];
  capacity: CloudflareCapacity;
  redirectCapacity: ReturnType<typeof assertCloudflareRedirectCapacity>;
  redirects: number;
  contentProtection: ReturnType<typeof contentProtection> | null;
}

const hash = (text: string): string => createHash("sha256").update(text).digest("hex");
const inside = (parent: string, child: string): boolean => child === parent || child.startsWith(`${parent}${sep}`);

function savedFiles(text: string | undefined): SavedPlan["files"] {
  if (!text) return [];
  let value: unknown;
  try { value = JSON.parse(text); } catch { throw new Error("Invalid Blog Dawg Cloudflare ownership record."); }
  const saved = value as SavedPlan | null;
  if (!saved || saved.version !== 1 || !Array.isArray(saved.files) || saved.files.some(file => !file || typeof file.path !== "string" || !/^[a-f0-9]{64}$/.test(file.sha256))) throw new Error("Invalid Blog Dawg Cloudflare ownership record.");
  return saved.files;
}

function pdfHeaders(site: Site, out: string): string[] {
  if (site.config.article?.downloadPdf === false) return [];
  const rules: string[] = [];
  for (const post of publishedPosts(site)) {
    const pdf = articlePdfPath(site.config, post.slug);
    if (!existsSync(outputFile(out, pdf))) continue;
    safeOutputFile(outputFile(out, pdf));
    const path = canonicalPath(site.config, pagePath(site.config, post.slug));
    const html = readConfigText(outputFile(out, path, site.config.trailingSlash));
    const tree = seoHtml(html ?? ""), nodes = seoElements(tree), head = nodes.find(node => node.tag === "head") ?? tree;
    const links = seoElements(head).filter(node => {
      if (node.tag !== "link" || !(node.attributes.get("rel") ?? "").toLowerCase().split(/\s+/).includes("canonical")) return false;
      for (let parent = node.parent; parent && parent !== head; parent = parent.parent) if (["template", "noscript", "textarea"].includes(parent.tag)) return false;
      return true;
    });
    if (links.length !== 1 || !links[0]!.attributes.get("href")) throw new Error(`Built article ${path} must have exactly one canonical link. Rebuild before Cloudflare initialization.`);
    const canonical = links[0]!.attributes.get("href")!;
    let url: URL;
    try { url = new URL(canonical); } catch { throw new Error(`Unsafe PDF canonical URL for ${path}.`); }
    if (!/^https?:$/.test(url.protocol) || url.username || url.password || /[\s<>"\u0000-\u001f]/.test(canonical)) throw new Error(`Unsafe PDF canonical URL for ${path}.`);
    rules.push(`${pdf}\n  Link: <${canonical}>; rel="canonical"`);
  }
  return rules;
}

export function planCloudflare(rootInput: string, outInput: string, name: string, configInput?: string, protectDirectories = false, tier = "free", contentOptions?: ContentProtectionOptions): CloudflarePlan {
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(name)) throw new Error("Cloudflare name must contain 1–63 lowercase letters, digits or hyphens and start with a letter or digit.");
  const root = resolve(rootInput), out = resolve(outInput), config = resolve(configInput || join(root, "wrangler.jsonc"));
  if (!/\.jsonc?$/.test(basename(config))) throw new Error("Cloudflare --config must end in .json or .jsonc.");
  if (!existsSync(out) || !statSync(out).isDirectory()) throw new Error("Cloudflare --out must be an existing built site directory. Run build first.");
  if (inside(out, root) || inside(out, config)) throw new Error("Cloudflare assets must not contain the blog source or Wrangler configuration.");
  for (const directory of ["content", "authors", "templates", "static", ".git", ".blogdawg", ".blogkit"]) {
    if (inside(join(root, directory), out) || inside(join(root, directory), config)) throw new Error(`Cloudflare output/config must not overwrite authored ${directory} inputs.`);
  }
  safeOutputFile(join(out, "_headers"));
  safeOutputFile(config);
  const site = loadSite(root), builtHome = outputFile(out, canonicalPath(site.config, site.config.basePath || "/"), site.config.trailingSlash);
  if (readConfigText(builtHome) === undefined) throw new Error("The built output does not contain this blog's homepage. Check --root and --out, then rebuild.");
  const state = safeOutputFile(join(stateDir(root), `cloudflare-${hash(config).slice(0, 16)}.json`));
  const stateBefore = readConfigText(state), owned = savedFiles(stateBefore), warnings: string[] = [];
  if (!contentOptions && owned.some(file => file.path === contentWorkerPath(config))) throw new Error("This deployment owns a content protection Worker. Keep --protect-content to prevent accidentally removing protection; use a fresh target for an intentional assets-only deployment.");
  const contentGuard = contentOptions ? contentProtection(site.config, name, config, contentOptions) : null;
  if (contentGuard) {
    const exposed = (site.config.directories ?? []).filter(directory => directory.search !== "off" && directory.searchProvider !== "pagefind");
    if (exposed.length) throw new Error(`Protected deployment needs segmented search or search off. Set directories[].searchProvider to pagefind for ${exposed.map(directory => directory.family).join(", ")} and rebuild; full-directory JSON indexes are not protected exports.`);
    const raw = readConfigText(outputFile(out, `${site.config.basePath}/search.json`), CLOUDFLARE_ASSET_BYTES);
    let entries: unknown;
    try { entries = JSON.parse(raw ?? ""); } catch { throw new Error("Rebuild before protected initialization: search.json is missing or invalid."); }
    if (!Array.isArray(entries)) throw new Error("Rebuild before protected initialization: search.json is invalid.");
    const prefixes = (site.config.directories ?? []).map(directory => `${site.config.basePath}/${directory.family}/`);
    for (const entry of entries) {
      if (!entry || typeof entry.url !== "string" || !entry.url) throw new Error("Rebuild before protected initialization: search.json has an invalid URL.");
      let path: string;
      try { path = decodeURIComponent(new URL(entry.url, site.config.origin).pathname).replace(/\/+/g, "/"); } catch { throw new Error("Rebuild before protected initialization: search.json has an invalid URL."); }
      if (prefixes.some(prefix => path.startsWith(prefix) || ["", ".html", ".md"].some(suffix => path === `${prefix.slice(0, -1)}${suffix}`))) throw new Error("Rebuild before protected initialization: search.json still exposes directory records.");
    }
    warnings.push("Content guard is generated, not deployed. Requests invoke a Worker before static assets; review Workers usage, approximate per-location limits and shared-IP impact. Public content remains copyable.");
  }
  const indexExclusions = directoryIndexExclusions(site.config);
  checkDirectorySearchOutput(site.config, out);
  const protection = protectDirectories ? directoryProtection(site.config, config) : null;
  if (protection) {
    warnings.push("Directory WAF protection is a disabled proposal requiring account/plan review; no Cloudflare rules were applied. Published pages, structured data and individual Markdown remain public and copyable.");
    if (protection.clientSearch.length) warnings.push(`Client search still exposes downloadable directory data for: ${protection.clientSearch.join(", ")}. Set each directory's search to off and rebuild to remove those downloads; authored configuration was not changed.`);
  }
  const prefix = site.config.basePath;
  const rules = [`${prefix}/*\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: strict-origin-when-cross-origin\n  Permissions-Policy: camera=(), microphone=(), geolocation=()`, `${prefix}/downloads/*\n  X-Robots-Tag: noindex`, `${prefix}/*.md\n  Content-Type: text/markdown; charset=utf-8\n  X-Robots-Tag: noindex`];
  if (!new URL(site.config.origin).hostname.endsWith(".workers.dev")) rules.push("https://:worker.:account.workers.dev/*\n  X-Robots-Tag: noindex", "https://:version.:worker.:account.workers.dev/*\n  X-Robots-Tag: noindex");
  const pdfs = pdfHeaders(site, out);
  if (rules.length + pdfs.length <= 100) rules.push(...pdfs);
  else warnings.push("PDF canonical headers exceed Cloudflare's 100-rule limit; PDFs remain noindex and the HTML articles retain their canonical links.");
  if (rules.some(rule => rule.split("\n").some(line => line.length > 2000))) throw new Error("Cloudflare header lines must not exceed 2,000 characters. Shorten the configured canonical URL.");
  let assets = relative(dirname(config), out).split(sep).join("/");
  if (!assets.startsWith(".")) assets = `./${assets}`;
  const settings = { name, compatibility_date: contentGuard ? "2026-11-02" : "2026-10-13", assets: { directory: assets, html_handling: "auto-trailing-slash", not_found_handling: "404-page", ...(contentGuard ? { binding: "ASSETS", run_worker_first: true } : {}) }, ...(contentGuard ? { main: `./${basename(contentGuard.path)}`, ratelimits: contentGuard.ratelimits } : {}) };
  const ignored = ["**/.git/**", "**/.env*", "**/.dev.vars*", "**/node_modules/**", "**/.DS_Store", "**/.blogdawg/**", "**/.blogkit/**", "**/blogdawg-build-manifest.json", "**/blogkit-build-manifest.json", "**/wrangler.json", "**/wrangler.jsonc", "**/wrangler.toml", "**/*.directory-protection.json", "_worker.js", "_routes.json", ".assetsignore", ...indexExclusions];
  if (contentGuard) ignored.push(`${prefix}/directory-index/**`, "**/*.content-worker.mjs");
  ignored.push("**/.wrangler/**");
  const redirects = loadRedirects(root), redirectText = cloudflareRedirects(redirects), redirectFile = join(out, "_redirects");
  const files = [
    { path: config, content: `${JSON.stringify(settings, null, 2)}\n` },
    { path: join(out, "_headers"), content: `${rules.join("\n\n")}\n` },
    { path: join(out, ".assetsignore"), content: `${ignored.join("\n")}\n` },
    ...(redirects.length || owned.some(file => file.path === redirectFile) ? [{ path: redirectFile, content: redirectText }] : []),
    ...(protection ? [{ path: protection.path, content: protection.content }] : []),
    ...(contentGuard ? [{ path: contentGuard.path, content: contentGuard.content }] : []),
  ].map(file => ({ ...file, previous: readConfigText(file.path) }));
  for (const file of files) {
    const owner = owned.find(entry => entry.path === file.path);
    if (file.previous !== undefined && file.previous !== file.content && (!owner || owner.sha256 !== hash(file.previous))) throw new Error(`Cloudflare initialization would overwrite an unrelated or edited file: ${file.path}. Preserve it and merge the documented settings manually, or use a fresh target.`);
  }
  const assetsInventory = scanCloudflareAssets(out, `${ignored.join("\n")}\n`), capacity = assertCloudflareCapacity(assetsInventory, tier);
  const redirectCapacity = assertCloudflareRedirectCapacity(files.find(file => file.path === redirectFile)?.content ?? readConfigText(redirectFile) ?? "");
  checkRedirectOutput(redirects, out, site.config.trailingSlash, new Set(assetsInventory.map(file => file.path)));
  warnings.push("Local lead collection is preview-only. Configure a production form endpoint before accepting submissions.");
  return { config, out, name, files, warnings, state, stateBefore, protection, indexExclusions, capacity, redirectCapacity, redirects: redirects.length, contentProtection: contentGuard };
}

export function writeCloudflare(plan: CloudflarePlan): void {
  if (readConfigText(plan.state) !== plan.stateBefore || plan.files.some(file => readConfigText(file.path) !== file.previous)) throw new Error("Cloudflare files changed after validation; retry initialization.");
  for (const file of plan.files) {
    mkdirSync(dirname(file.path), { recursive: true });
    if (file.previous !== file.content) writeConfigText(file.path, file.content);
  }
  mkdirSync(dirname(plan.state), { recursive: true });
  const retained = savedFiles(plan.stateBefore).filter(saved => !plan.files.some(file => file.path === saved.path));
  writeConfigText(plan.state, `${JSON.stringify({ version: 1, files: [...retained, ...plan.files.map(file => ({ path: file.path, sha256: hash(file.content) }))] } satisfies SavedPlan, null, 2)}\n`);
}
