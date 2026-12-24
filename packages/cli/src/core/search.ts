import { readFileSync } from "node:fs";
import type { CustomRecord } from "pagefind";
import { directoryIndex } from "./directory.js";
import { seoHtml, seoElements, seoText } from "./seo-html.js";
import { canonicalPath, pagePath, outputFile } from "./urls.js";
import { publishedPosts, type Site } from "./site.js";
import type { RenderedSite } from "./build.js";

export function segmentedSearchEnabled(site: Site): boolean {
  return !!site.config.directories?.some(directory => directory.search !== "off" && directory.searchProvider === "pagefind");
}

export function searchRecords(site: Site, rendered: RenderedSite): CustomRecord[] {
  const records: CustomRecord[] = [];
  let language: string;
  try { language = new Intl.Locale(site.config.lang).language; }
  catch { throw new Error(`Search index: invalid site language ${JSON.stringify(site.config.lang)}; use a valid BCP 47 language tag`); }
  const content = (url: string): string => {
    const tree = seoHtml(rendered.pages.get(url) ?? "");
    return seoText(seoElements(tree).find(node => node.tag === "main") ?? tree, { omitTags: new Set(["nav", "footer", "form", "button", "aside"]), omitClasses: new Set(["bk-ad", "bk-optin"]) });
  };
  for (const directory of site.config.directories ?? []) {
    if (directory.search === "off" || directory.searchProvider !== "pagefind") continue;
    for (const row of JSON.parse(directoryIndex(site, directory))) {
      if (!rendered.pages.has(row.url)) continue;
      const filters: Record<string, string[]> = { kind: ["listing"], family: [directory.family], category: [row.category], letter: [row.letter], collection: row.collections };
      for (const [key, values] of Object.entries(row.facets)) filters[`facet.${key}`] = values as string[];
      records.push({ url: row.url, content: content(row.url), language, filters, meta: { title: row.title, description: row.description, label: row.label, location: row.location, pricing: row.pricing, type: row.type } });
    }
  }
  for (const post of publishedPosts(site)) {
    const url = canonicalPath(site.config, pagePath(site.config, post.slug));
    if (rendered.pages.has(url)) records.push({ url, content: content(url), language, filters: { kind: ["article"] }, meta: { title: post.title, description: post.description, label: "Article" } });
  }
  return records;
}

/** Pagefind is a 56 MB program that only full-text search needs, so it is installed on request. */
async function loadPagefind(): Promise<typeof import("pagefind")> {
  try { return await import("pagefind"); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ERR_MODULE_NOT_FOUND") throw error;
    throw new Error('A directory uses searchProvider "pagefind", which needs one more package. Run: npm install --save-dev pagefind@1.5.2');
  }
}

let queue: Promise<unknown> = Promise.resolve();
export async function segmentedSearchFiles(site: Site, rendered: RenderedSite, out: string): Promise<{path: string; bytes: Buffer}[]> {
  if (!segmentedSearchEnabled(site)) return [];
  const run = queue.then(async () => {
    const pagefind = await loadPagefind();
    const created = await pagefind.createIndex();
    if (!created.index || created.errors.length) throw new Error(`Search index: ${created.errors.join("; ")}`);
    try {
      for (const record of searchRecords(site, rendered)) {
        const result = await created.index.addCustomRecord(record);
        if (result.errors.length) throw new Error(`Search record ${record.url}: ${result.errors.join("; ")}`);
      }
      const result = await created.index.getFiles();
      if (result.errors.length) throw new Error(`Search files: ${result.errors.join("; ")}`);
      const files = result.files.filter(file => !/^pagefind-(?:ui|modular-ui|component-ui)\./.test(file.path)).map(file => ({ path: outputFile(out, `${site.config.basePath}/pagefind/${file.path}`), bytes: Buffer.from(file.content) }));
      files.push({ path: outputFile(out, `${site.config.basePath}/pagefind/LICENSE.txt`), bytes: readFileSync(new URL("../assets/licenses/pagefind.txt", import.meta.url)) });
      return files;
    } finally { await created.index.deleteIndex(); await pagefind.close(); }
  });
  queue = run.catch(() => undefined);
  return run;
}
