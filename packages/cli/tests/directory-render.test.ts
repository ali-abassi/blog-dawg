import { afterEach, expect, it } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decodeHTML } from "entities";
import { runConfig } from "../src/commands/config.js";
import { parseArgs } from "../src/commands/shared.js";
import { renderAll } from "../src/core/build.js";
import { directoryIndex } from "../src/core/directory.js";
import { buildSitemaps, extraPaths, ogJobs, rowTwin, searchIndex, writeBuild } from "../src/core/emit.js";
import { seoClass, seoElements, seoHtml, seoReadableElements, seoText } from "../src/core/seo-html.js";
import { seoReport } from "../src/core/seo.js";
import { loadSite, type Site } from "../src/core/site.js";
import type { DataRecord, DirectoryKind } from "../src/core/types.js";
import { outputFile } from "../src/core/urls.js";
import { renderBody } from "../src/core/markdown.js";

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

const names = ["Aurora motion laboratory", "Beacon narration studio", "Canvas composition workbench", "Delta outline notebook", "Echo editorial workshop", "Hidden draft preview", "Private unindexed reference"];
const vocabulary = [
  "camera frame movement lens angle scene lighting shadow contrast focus depth motion capture footage cinema visual",
  "voice speech narrator delivery tone accent recording microphone clarity dialogue pronunciation rhythm pacing volume spoken sound",
  "canvas drawing composition proportion shape perspective palette color brush illustration texture stroke layers artwork image design",
  "outline chapter paragraph draft thesis structure section argument introduction transition revision manuscript essay heading sentence idea",
  "editor review grammar proofread spelling punctuation vocabulary clarity syntax readership copy publishing style editing language author",
];

function item(index: number) {
  return {
    slug: names[index]!.toLowerCase().replaceAll(" ", "-"), title: names[index]!,
    description: `${names[index]} supports ${vocabulary[index % vocabulary.length]!.split(" ").slice(0, 5).join(", ")}.`,
    category: index < 3 ? "motion" : "writing", body: `## How it works\n\n${Array.from({ length: 7 }, () => `${vocabulary[index % vocabulary.length]}.`).join(" ")}\n\n## Practical limits\n\nReview the original documentation before choosing this resource.`,
    sources: [`https://sources.example/resource/${index}`], snapshot: "2026-01-02", website: `https://providers.example/${index}`,
    draft: index === 5, noindex: index === 6, bestFor: index < 3 ? "Visual projects" : "Written projects",
  };
}

function fixture(options: { basePath?: string; trailingSlash?: boolean; families?: string[] } = {}): { root: string; site: Site } {
  const root = mkdtempSync(join(tmpdir(), "blogdawg-directory-render-")); roots.push(root);
  const families = options.families ?? ["tools"];
  mkdirSync(join(root, "content", "data"), { recursive: true });
  mkdirSync(join(root, "templates"));
  writeFileSync(join(root, "blog.config.json"), JSON.stringify({
    siteName: "Field Notes", description: "Evidence and practical resources for creative teams.", origin: "https://field.example",
    basePath: options.basePath ?? "/journal", trailingSlash: options.trailingSlash ?? true,
    nav: { homeLabel: "Field Notes", homeUrl: "/" }, article: { downloadPdf: false, listen: false, aiLinks: false },
    families: families.map(name => ({ name, urlPattern: `${name}/{slug}`, template: "family-directory.html", titleCompose: "{title}", descriptionCompose: "{description}", minimums: { minWords: 80, minExamples: 0, uniqueDataRatio: 0 } })),
    directories: families.map((family, index) => ({ family, title: index ? "Education library" : "Resource library", description: index ? "Lessons for independent creative practice." : "Practical tools with documented capabilities and limitations.", pageSize: 2,
      categories: [{ slug: "motion", name: "Motion tools", description: "Explore tools for producing and refining visual projects." }, { slug: "writing", name: "Writing tools", description: "Explore tools for structuring and editing written projects." }, { slug: "empty", name: "Empty collection", description: "A category awaiting useful entries." }],
    })),
  }));
  for (const [familyIndex, family] of families.entries()) {
    const entries = Array.from({ length: familyIndex ? 1 : 7 }, (_, index) => item(index));
    if (familyIndex) for (const entry of entries) {
      entry.title = "Focused learning curriculum"; entry.description = "A practical learning path through independent creative exercises.";
      entry.body = Array.from({ length: 7 }, () => "Lesson practice exercise learner curriculum instruction study understanding education progress feedback teacher student course workshop tutorial.").join(" ");
    }
    writeFileSync(join(root, "content", "data", `${family}.json`), JSON.stringify(entries));
  }
  return { root, site: loadSite(root) };
}

function render(site: Site) { return renderAll(site, extraPaths(site)); }
function elements(output: string) { return seoElements(seoHtml(output)); }
function cardLinks(output: string): string[] {
  return elements(output).filter(node => seoClass(node, "bk-directory-item")).map(node => seoElements(node).find(child => child.tag === "a")!.attributes.get("href")!);
}
function schemas(output: string): Record<string, unknown>[] {
  return elements(output).filter(node => node.tag === "script" && node.attributes.get("type") === "application/ld+json").map(node => JSON.parse(node.children.filter(child => typeof child === "string").join("")));
}

it.each([true, false])("keeps a listing image and its alt text in Markdown using the rendered page URL (trailingSlash=%s)", trailingSlash => {
  const { site } = fixture({ trailingSlash }); const row = site.rows[0]!;
  row.data.image = "../images/a%20picture.png"; row.data.imageAlt = 'An [editor] & "their" desk';
  const rendered = render(site), path = trailingSlash ? `/journal/${row.path}/` : `/journal/${row.path}`;
  expect(rendered.pages.get(path)).toContain('src="../images/a%20picture.png"');
  const twin = rowTwin(site, row);
  expect(twin).toContain(`![An \\[editor\\] & "their" desk](${new URL("../images/a%20picture.png", `${site.config.origin}${path}`).href})`);
});

it.each([true, false])("resolves listing body and related links against the HTML page in its Markdown twin (trailingSlash=%s)", async trailingSlash => {
  const { site } = fixture({ trailingSlash }); const row = site.rows[0]!, target = trailingSlash ? "../" : "../tools";
  row.data.body = `${row.data.body}\n\n## Guide\n\n[Read the guide](${target}) and ![Example](https://images.example/image.png).`;
  row.html = renderBody(String(row.data.body), "test", "");
  row.data.related = [{ label: "More details", href: target }];
  const page = `${site.config.origin}/journal/${row.path}${trailingSlash ? "/" : ""}`;
  const rendered = render(site), output = mkdtempSync(join(tmpdir(), "directory-link-parity-")); roots.push(output);
  const html = rendered.pages.get(new URL(page).pathname)!;
  expect(html, JSON.stringify(rendered.report.errors)).toContain(`href="${target}"`);
  await writeBuild(rendered.kept, rendered, output);
  const twin = readFileSync(join(output, `journal/${row.path}.md`), "utf8");
  expect(twin).toContain(`[Read the guide](${new URL(target, page).href})`);
  expect(twin).toContain("![Example](https://images.example/image.png)");
  expect(twin).toContain(`[More details](${new URL(target, page).href})`);
});

it("renders crawlable category pagination with only the visible slice in collection schema", () => {
  const { site } = fixture(), rendered = render(site);
  expect(rendered.report.errors).toEqual([]);
  const paths = [...rendered.pages.keys()];
  expect(paths).toContain("/journal/tools/page/3/");
  expect(paths).toContain("/journal/tools/category/motion/page/2/");
  expect(paths.some(path => path.includes("/category/empty/"))).toBe(false);
  const first = rendered.pages.get("/journal/tools/")!;
  expect(cardLinks(first)).toEqual(["/journal/tools/aurora-motion-laboratory/", "/journal/tools/beacon-narration-studio/"]);
  const second = rendered.pages.get("/journal/tools/category/motion/page/2/")!;
  expect(cardLinks(second)).toEqual(["/journal/tools/canvas-composition-workbench/"]);
  expect(second).toContain('href="/journal/tools/category/motion/" rel="prev"');
  const collection = schemas(second).find(schema => schema["@type"] === "CollectionPage")!;
  expect(collection.url).toBe("https://field.example/journal/tools/category/motion/page/2/");
  const list = collection.mainEntity as { itemListElement: { url: string }[] };
  expect(list.itemListElement.map(entry => entry.url)).toEqual(["https://field.example/journal/tools/canvas-composition-workbench/"]);
});

it.each([true, false])("keeps paginated directory cards and links in their emitted Markdown (trailingSlash=%s)", async trailingSlash => {
  const { site } = fixture({ trailingSlash }), rendered = render(site);
  const output = mkdtempSync(join(tmpdir(), "directory-page-parity-")); roots.push(output);
  await writeBuild(rendered.kept, rendered, output);
  for (const suffix of ["tools/page/2", "tools/page/3", "tools/category/motion/page/2"]) {
    const path = `/journal/${suffix}${trailingSlash ? "/" : ""}`;
    const html = rendered.pages.get(path)!;
    expect(html).toBeDefined();
    const markdown = readFileSync(join(output, `journal/${suffix}.md`), "utf8");
    const links = cardLinks(html);
    expect(links.length).toBeGreaterThan(0);
    for (const link of links) expect(markdown).toContain(`](${site.config.origin}${link})`);
    for (const row of site.rows.filter(row => !row.draft && !row.noindex)) {
      const href = `/journal/${row.path}${trailingSlash ? "/" : ""}`;
      expect(markdown.includes(`](${site.config.origin}${href})`)).toBe(links.includes(href));
    }
    expect(markdown).toContain(`url: "${site.config.origin}${path}"`);
  }
});

it("gives every directory page a visible heading, unique title, canonical and appropriate schema", () => {
  const { site } = fixture(), rendered = render(site), titles: string[] = [];
  expect(rendered.report.errors).toEqual([]);
  for (const [path, output] of rendered.pages) {
    if (!path.startsWith("/journal/tools/")) continue;
    const nodes = elements(output), title = nodes.filter(node => node.tag === "title");
    expect(title).toHaveLength(1);
    titles.push(decodeHTML(title[0]!.children.filter(child => typeof child === "string").join("")));
    const headings = seoReadableElements(seoHtml(output)).filter(node => node.tag === "h1");
    expect(headings).toHaveLength(1); expect(seoText(headings[0]!)).not.toBe("");
    expect(nodes.filter(node => node.tag === "link" && node.attributes.get("rel") === "canonical").map(node => node.attributes.get("href"))).toEqual([`https://field.example${path}`]);
    expect(schemas(output).some(schema => ["CollectionPage", "WebPage"].includes(String(schema["@type"])) && schema.url === `https://field.example${path}`)).toBe(true);
  }
  expect(titles.length).toBeGreaterThan(5);
  expect(new Set(titles).size).toBe(titles.length);
  const report = seoReport(site, rendered.report, rendered.pages);
  expect(report.summaries.some(summary => summary.path === "/journal/tools/")).toBe(true);
  expect(report.checks.filter(check => check.group === "Directory").every(check => check.status === "green")).toBe(true);
});

it("omits drafts and noindex entries from HTML, search, sitemaps, and planned assets", () => {
  const { site } = fixture(), rendered = render(site), maps = buildSitemaps(rendered.kept, rendered);
  const directory = site.config.directories![0]!;
  const indexes = directoryIndex(rendered.kept, directory) + searchIndex(rendered.kept, rendered);
  const outputs = [...rendered.pages.values()].join("") + Object.values(maps).join("") + indexes + [...extraPaths(rendered.kept)].join("\n");
  for (const slug of ["hidden-draft-preview", "private-unindexed-reference"]) expect(outputs).not.toContain(slug);
  expect(JSON.parse(directoryIndex(rendered.kept, directory))).toHaveLength(5);
  expect(maps.pages).toContain("/journal/tools/category/motion/page/2/");
  expect(maps.rows).toContain("/journal/tools/aurora-motion-laboratory/");
  const entry = site.rows.find(row => row.slug === "aurora-motion-laboratory")!;
  expect(rowTwin(site, entry)).toContain("https://sources.example/resource/0");
  expect(rendered.pages.get("/journal/tools/aurora-motion-laboratory/")).toContain('href="https://field.example/journal/tools/aurora-motion-laboratory.md"');
});

it.each(["tools", "tools/page/2", "tools/category/motion", "tools/letter/a"])("fails closed when a static page claims derived route %s", slug => {
  const { site } = fixture();
  site.pages.push({ slug, title: "Conflicting destination", description: "A separate authored page occupying an existing generated route.", html: "<p>A separate static destination that should never overwrite generated content.</p>", words: 100 });
  const rendered = render(site), path = `/journal/${slug}/`;
  expect(rendered.report.errors.some(error => ["DUP-PATH", "BAD-SLUG"].includes(error.code) && error.path === path)).toBe(true);
  expect(rendered.pages.has(path)).toBe(false);
  expect(rendered.omitted).toContain(path);
  for (const directory of rendered.kept.config.directories ?? []) {
    const entries = JSON.parse(directoryIndex(rendered.kept, directory)) as { url: string }[];
    expect(entries.every(entry => rendered.pages.has(entry.url))).toBe(true);
  }
});

it.each(["", "/knowledge"])("supports slashless canonicals, pagination, assets and output files at mount %s", basePath => {
  const { site } = fixture({ basePath, trailingSlash: false }), rendered = render(site);
  expect(rendered.report.errors).toEqual([]);
  expect(rendered.pages.has(`${basePath}/tools/page/2`)).toBe(true);
  const first = rendered.pages.get(`${basePath}/tools`)!;
  expect(first).toContain(`href="https://field.example${basePath}/tools"`);
  expect(first).toContain(`src="${basePath}/directory.js"`);
  expect(first).toContain(`data-directory-index="${basePath}/directory-index/tools.json"`);
  expect(cardLinks(first)[0]).toBe(`${basePath}/tools/aurora-motion-laboratory`);
  expect(outputFile("dist", `${basePath}/tools/page/2`, false)).toBe(`dist${basePath}/tools/page/2.html`);
  expect(JSON.parse(directoryIndex(rendered.kept, site.config.directories![0]!))[0].url).toBe(`${basePath}/tools/aurora-motion-laboratory`);
});

it("rejects a template override with a second title and hidden-only heading", () => {
  const { root, site } = fixture();
  writeFileSync(join(root, "templates", "directory-entry.html"), '<!doctype html><html><head>{{{head}}}<title>Conflicting title</title></head><body><main hidden>{{{main}}}</main></body></html>');
  const rendered = render(site);
  expect(rendered.report.errors.some(error => error.code === "SEO-DIRECTORY" && error.message.includes("title"))).toBe(true);
  expect(rendered.report.errors.some(error => error.code === "SEO-DIRECTORY" && error.message.includes("visible H1"))).toBe(true);
  expect(rendered.pages.has("/journal/tools/aurora-motion-laboratory/")).toBe(false);
});

it("keeps multiple directories, category links, search indexes and metadata separate", () => {
  const { site } = fixture({ families: ["tools", "education"] }), rendered = render(site);
  expect(rendered.report.errors).toEqual([]);
  expect(rendered.pages.has("/journal/tools/")).toBe(true);
  expect(rendered.pages.has("/journal/education/")).toBe(true);
  expect(rendered.pages.has("/journal/education/category/motion/")).toBe(true);
  const second = rendered.pages.get("/journal/education/")!;
  expect(second).toContain("<h1>Education library</h1>");
  expect(second).toContain('data-directory-index="/journal/directory-index/education.json"');
  expect(cardLinks(second)).toEqual(["/journal/education/aurora-motion-laboratory/"]);
  const indexes = site.config.directories!.map(directory => JSON.parse(directoryIndex(rendered.kept, directory)));
  expect(indexes.map(index => index.length)).toEqual([5, 1]);
  expect(indexes[1][0].title).toBe("Focused learning curriculum");
});

it("preserves authored Markdown, facts and links with quote-safe metadata", () => {
  const { site } = fixture(), entry = site.rows[0]!;
  entry.title = 'Aurora: "field notes"\nA second line';
  entry.description = 'A practical guide: "quoted" details.\nRead the method.';
  entry.data.facts = [{ label: "Input format", value: "A reference image" }, { label: "Output", value: "A short video" }];
  entry.data.related = [{ label: "Method notes", href: "https://sources.example/method" }];
  const twin = rowTwin(site, entry), frontmatter = twin.split("\n---\n")[0]!.slice(4);
  const metadata = Object.fromEntries(frontmatter.split("\n").map(line => {
    const colon = line.indexOf(":");
    return [line.slice(0, colon), JSON.parse(line.slice(colon + 1).trim())];
  }));
  expect(metadata).toEqual({ title: entry.title, description: entry.description, url: "https://field.example/journal/tools/aurora-motion-laboratory/", snapshot: "2026-01-02" });
  expect(twin).toContain(entry.data.body);
  expect(twin).toContain("## How it works\n\n");
  expect(twin).toContain("## Practical limits\n\n");
  expect(twin).toContain("- **bestFor:** Visual projects");
  expect(twin).toContain("- **Input format:** A reference image");
  expect(twin).toContain("- **Output:** A short video");
  expect(twin).toContain("Website: <https://providers.example/0>");
  expect(twin).toContain("## Sources\n\n- <https://sources.example/resource/0>");
  expect(twin).toContain("[Method notes](https://sources.example/method)");
  expect(twin).not.toContain("<h2");
});

it.each(["hero", "body"])("omits a directory entry with a missing local %s image from every index", placement => {
  const { site } = fixture(), entry = site.rows[0]!;
  if (placement === "hero") { entry.data.image = "/journal/covers/missing.webp"; entry.data.imageAlt = "A reference scene"; }
  else entry.html += '<img src="/journal/covers/missing.webp" alt="A reference scene" width="1200" height="675">';
  const rendered = render(site), path = "/journal/tools/aurora-motion-laboratory/";
  expect(rendered.report.errors.some(error => error.code === "DIRECTORY-IMAGE" && error.path === path)).toBe(true);
  expect(rendered.pages.has(path)).toBe(false);
  expect(rendered.omitted).toContain(path);
  expect(rendered.kept.rows.some(row => row.slug === entry.slug)).toBe(false);
  expect(directoryIndex(rendered.kept, site.config.directories![0]!)).not.toContain(entry.slug);
  expect(searchIndex(rendered.kept, rendered)).not.toContain(entry.slug);
  expect(buildSitemaps(rendered.kept, rendered).rows).not.toContain(entry.slug);
});

it("warns about large local directory images while keeping the page publishable", () => {
  const { root, site } = fixture(), entry = site.rows[0]!;
  const folder = join(root, "static", "covers"); mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "large.svg"), `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="675">${" ".repeat(512 * 1024)}</svg>`);
  entry.data.image = "/journal/covers/large.svg"; entry.data.imageAlt = "A reserved landscape canvas";
  const rendered = render(site), path = "/journal/tools/aurora-motion-laboratory/";
  expect(rendered.report.errors).toEqual([]);
  expect(rendered.report.warnings.some(warning => warning.code === "DIRECTORY-IMAGE-SIZE" && warning.path === path)).toBe(true);
  expect(rendered.pages.has(path)).toBe(true);
});

it("does not treat an encoded path outside static as a published directory image", () => {
  const { root, site } = fixture(), entry = site.rows[0]!;
  writeFileSync(join(root, "private.webp"), "An authored file outside public assets.");
  entry.html += '<img src="/journal/%2e%2e%2fprivate.webp" alt="Invalid local reference" width="1200" height="675">';
  const rendered = render(site), path = "/journal/tools/aurora-motion-laboratory/";
  expect(rendered.report.errors.some(error => error.code === "DIRECTORY-IMAGE" && error.path === path)).toBe(true);
  expect(rendered.pages.has(path)).toBe(false);
});

function businessProfile(): DataRecord {
  return {
    kind: "business", phone: "+1 (604) 555-0110", email: "hello@clinic.example",
    bookingUrl: "https://booking.example/harbor", bookingLabel: "Request a visit", website: "https://clinic.example", websiteLabel: "Clinic website",
    services: ["Dental cleaning", "Clear aligners"], serviceAreas: ["North Vancouver", "West Vancouver"], languages: ["English", "French"], accessibility: ["Step-free entrance"],
    locations: [
      { label: "Harbor clinic", street: "101 Harbor Avenue", locality: "North Vancouver", region: "British Columbia", postalCode: "V7M 1A1", country: "CA", mapUrl: "https://maps.example/harbor", phone: "+1 (604) 555-0111" },
      { label: "Park clinic", street: "202 Park Road", locality: "West Vancouver", region: "British Columbia", postalCode: "V7V 1A1", country: "CA", mapUrl: "https://maps.example/park" },
    ],
    hours: [{ label: "Monday–Friday", value: "09:00–17:00" }, { label: "Weekends", value: "By appointment" }],
    profiles: [{ label: "Professional profile", href: "https://profiles.example/harbor" }], facts: [{ label: "Appointments", value: "Request online" }],
  };
}

function populateBusiness(site: Site) {
  const entry = site.rows[0]!;
  entry.title = "Harbor Dental Collective"; entry.description = "Dental appointments across two local clinics with published services and contact details.";
  entry.data = { ...entry.data, ...businessProfile() };
  return entry;
}

it.each<DirectoryKind>(["resource", "business", "person", "place", "course"])("renders sparse %s listings without empty optional modules or invented claims", kind => {
  const { site } = fixture(), entry = site.rows[0]!;
  entry.data.kind = kind;
  for (const field of ["category", "bestFor", "website"]) delete entry.data[field];
  const rendered = render(site), output = rendered.pages.get("/journal/tools/aurora-motion-laboratory/")!;
  expect(rendered.report.errors).toEqual([]);
  expect(output).toBeTruthy();
  const headings = seoReadableElements(seoHtml(output)).filter(node => node.tag === "h2").map(node => seoText(node));
  expect(headings).toContain("Sources");
  for (const heading of ["At a glance", "Contact", "Locations", "Hours", "Services", "Areas served", "Languages", "Accessibility", "Elsewhere"]) expect(headings).not.toContain(heading);
  expect(elements(output).some(node => seoClass(node, "bk-directory-actions"))).toBe(false);
  const schema = JSON.stringify(schemas(output));
  expect(schema).not.toContain("aggregateRating"); expect(schema).not.toContain('"review"');
  const main = schemas(output).find(node => node["@type"] === "WebPage")!.mainEntity as Record<string, unknown> | undefined;
  if (["business", "person", "place"].includes(kind)) expect(main?.["@type"]).toBe(({ business: "LocalBusiness", person: "Person", place: "Place" } as Record<string, string>)[kind]);
});

it("renders real business contact, booking, location and service facts with matching LocalBusiness schema", () => {
  const { site } = fixture(), entry = populateBusiness(site), rendered = render(site), output = rendered.pages.get("/journal/tools/aurora-motion-laboratory/")!;
  expect(rendered.report.errors).toEqual([]);
  const visible = seoText(seoHtml(output)), links = elements(output).filter(node => node.tag === "a").map(node => ({ href: node.attributes.get("href"), label: seoText(node) }));
  for (const value of ["Harbor Dental Collective", "Dental cleaning", "Clear aligners", "North Vancouver", "West Vancouver", "English", "French", "Step-free entrance", "101 Harbor Avenue", "202 Park Road", "09:00–17:00", "By appointment", "Request online", "sources.example"]) expect(visible).toContain(value);
  expect(links).toContainEqual({ href: "https://booking.example/harbor", label: "Request a visit" });
  expect(links.some(link => link.href === "tel:+16045550110")).toBe(true);
  expect(links.some(link => decodeURIComponent(link.href ?? "") === "mailto:hello@clinic.example")).toBe(true);
  expect(links).toContainEqual({ href: "https://maps.example/park", label: "View map ↗" });
  expect(links.some(link => link.href === entry.sources[0])).toBe(true);
  const entity = schemas(output).find(schema => schema["@type"] === "WebPage")!.mainEntity as Record<string, unknown>;
  expect(entity).toMatchObject({ "@type": "LocalBusiness", "@id": "https://field.example/journal/tools/aurora-motion-laboratory/#listing", name: entry.title, description: entry.description, url: "https://clinic.example", telephone: "+1 (604) 555-0110", email: "hello@clinic.example", sameAs: ["https://profiles.example/harbor"], areaServed: ["North Vancouver", "West Vancouver"] });
  expect(entity.address).toEqual([
    { "@type": "PostalAddress", streetAddress: "101 Harbor Avenue", addressLocality: "North Vancouver", addressRegion: "British Columbia", postalCode: "V7M 1A1", addressCountry: "CA" },
    { "@type": "PostalAddress", streetAddress: "202 Park Road", addressLocality: "West Vancouver", addressRegion: "British Columbia", postalCode: "V7V 1A1", addressCountry: "CA" },
  ]);
  for (const field of ["aggregateRating", "review", "ratingValue", "openingHoursSpecification"]) expect(entity).not.toHaveProperty(field);
});

it("exports business details faithfully in the Markdown twin", () => {
  const { site } = fixture(), entry = populateBusiness(site), twin = rowTwin(site, entry);
  for (const value of ["Dental cleaning", "Clear aligners", "North Vancouver", "West Vancouver", "English", "French", "Step-free entrance", "101 Harbor Avenue", "202 Park Road", "V7M 1A1", "V7V 1A1", "09:00–17:00", "By appointment", "hello@clinic.example", "+1 (604) 555-0110", "https://booking.example/harbor", "Request a visit", "https://maps.example/park", "https://profiles.example/harbor", "https://sources.example/resource/0"]) expect(twin).toContain(value);
  expect(twin).toContain(entry.data.body);
});

it("keeps a public phone extension separate from the dialed number", () => {
  const { site } = fixture(), entry = populateBusiness(site);
  entry.data.phone = "+1 (604) 555-0110 ext. 123";
  const rendered = render(site), output = rendered.pages.get("/journal/tools/aurora-motion-laboratory/")!;
  expect(rendered.report.errors).toEqual([]);
  const phones = elements(output).filter(node => node.tag === "a" && node.attributes.get("href")?.startsWith("tel:")).map(node => node.attributes.get("href"));
  expect(phones).toContain("tel:+16045550110;ext=123");
  expect(phones).not.toContain("tel:+16045550110123");
});

it("includes service and address terms in the client search payload", () => {
  const { site } = fixture(), entry = populateBusiness(site), directory = site.config.directories![0]!;
  directory.search = "client";
  const index = JSON.parse(directoryIndex(site, directory)) as { title: string; keywords?: string[]; locations?: string[]; location?: string }[];
  const listing = index.find(row => row.title === entry.title)!;
  expect(listing.location).toBe("North Vancouver");
  const searchable = [...(listing.keywords ?? []), ...(listing.locations ?? [])].join(" ").toLowerCase();
  for (const query of ["dental cleaning", "clear aligners", "north vancouver", "west vancouver", "101 harbor avenue", "v7m 1a1"]) expect(searchable).toContain(query);
});

it("omits bulk directory search output in off mode while retaining crawlable pages and Markdown", async () => {
  const { root, site } = fixture(), directory = site.config.directories![0]!;
  directory.search = "off"; directory.labels = { singular: "practice", plural: "practices" };
  const rendered = render(site), paths = extraPaths(rendered.kept), first = rendered.pages.get("/journal/tools/")!;
  expect(rendered.report.errors).toEqual([]);
  expect(first).toContain("All practices"); expect(first).toContain("5 practices");
  expect(first).not.toContain("data-directory-index="); expect(first).not.toContain('type="search"'); expect(first).not.toContain('src="/journal/directory.js"');
  expect(paths.has("/journal/directory.js")).toBe(false); expect(paths.has("/journal/directory-index/tools.json")).toBe(false);
  expect(JSON.parse(searchIndex(rendered.kept, rendered))).toEqual([]);
  expect(rendered.pages.has("/journal/tools/category/motion/page/2/")).toBe(true);
  expect(rendered.pages.has("/journal/tools/letter/a/")).toBe(true);
  expect(first).toContain('href="/journal/tools/letter/a/" aria-label="A, 1 practice"');
  expect(buildSitemaps(rendered.kept, rendered).pages).not.toContain("/journal/tools/letter/a/");
  expect(rendered.pages.get("/journal/tools/letter/a/")).toContain('name="robots" content="noindex, follow"');
  expect(buildSitemaps(rendered.kept, rendered).rows).toContain("/journal/tools/aurora-motion-laboratory/");
  const output = join(root, "dist");
  await writeBuild(rendered.kept, rendered, output);
  expect(existsSync(join(output, "journal", "directory-index", "tools.json"))).toBe(false);
  expect(existsSync(join(output, "journal", "directory.js"))).toBe(false);
  expect(JSON.parse(readFileSync(join(output, "journal", "search.json"), "utf8"))).toEqual([]);
  expect(readFileSync(join(output, "journal", "tools", "aurora-motion-laboratory.md"), "utf8")).toContain("## How it works");
  expect(existsSync(join(output, "journal", "tools", "category", "motion", "page", "2", "index.html"))).toBe(true);
  expect(existsSync(join(output, "journal", "tools", "letter", "a", "index.html"))).toBe(true);
  expect(readFileSync(join(output, "journal", "tools", "letter", "a.md"), "utf8")).toContain("noindex: true");
  for (const [file, mime, itemTag] of [["feed.xml", "rss", "item"], ["atom.xml", "atom", "entry"]]) {
    expect(paths.has(`/journal/tools/${file}`)).toBe(true);
    expect(first).toContain(`type="application/${mime}+xml" title="Resource library" href="https://field.example/journal/tools/${file}"`);
    const feed = readFileSync(join(output, "journal", "tools", file!), "utf8");
    expect(feed.match(new RegExp(`<${itemTag}>`, "g"))).toHaveLength(5);
    expect(feed).toContain("https://field.example/journal/tools/aurora-motion-laboratory/");
    for (const slug of ["hidden-draft-preview", "private-unindexed-reference"]) expect(feed).not.toContain(slug);
    expect(feed).not.toContain("## How it works");
  }
});

it("isolates search-off directories from client-search directories on the same site", () => {
  const { site } = fixture({ families: ["tools", "education"] });
  site.config.directories![0]!.search = "off"; site.config.directories![1]!.search = "client";
  const rendered = render(site), paths = extraPaths(rendered.kept), global = JSON.parse(searchIndex(rendered.kept, rendered)) as { url: string }[];
  expect(rendered.report.errors).toEqual([]);
  expect(paths.has("/journal/directory-index/tools.json")).toBe(false);
  expect(paths.has("/journal/directory-index/education.json")).toBe(true);
  expect(paths.has("/journal/directory.js")).toBe(true);
  expect(global.map(entry => entry.url)).toEqual(["https://field.example/journal/education/aurora-motion-laboratory/"]);
  expect(rendered.pages.get("/journal/tools/")).not.toContain("data-directory-index=");
  expect(rendered.pages.get("/journal/education/")).toContain('data-directory-index="/journal/directory-index/education.json"');
});

it("emits populated alphabetical pages with canonical schema, crawlable links and matching search buckets", () => {
  const { site } = fixture(), rendered = render(site), maps = buildSitemaps(rendered.kept, rendered);
  expect(rendered.report.errors).toEqual([]);
  const paths = [...rendered.pages.keys()].filter(path => path.includes("/letter/"));
  expect(paths).toEqual(["a", "b", "c", "d", "e"].map(letter => `/journal/tools/letter/${letter}/`));
  const index = JSON.parse(directoryIndex(rendered.kept, site.config.directories![0]!)) as { letter: string; url: string }[];
  expect(index.map(entry => entry.letter)).toEqual(["a", "b", "c", "d", "e"]);
  const home = rendered.pages.get("/journal/tools/")!;
  expect(home).toContain('<span aria-disabled="true">Z</span>');
  for (const [position, path] of paths.entries()) {
    const output = rendered.pages.get(path)!, nodes = elements(output), letter = index[position]!.letter;
    expect(home).toContain(`href="${path}"`);
    expect(maps.pages).not.toContain(`<loc>https://field.example${path}</loc>`);
    expect(output).toContain('name="robots" content="noindex, follow"');
    expect(output).toContain(`<h1>Names beginning with ${letter.toUpperCase()}</h1>`);
    expect(output).toContain(`data-letter="${letter}"`);
    expect(nodes.some(node => node.tag === "link" && node.attributes.get("rel") === "canonical" && node.attributes.get("href") === `https://field.example${path}`)).toBe(true);
    expect(nodes.some(node => node.tag === "a" && node.attributes.get("href") === path && node.attributes.get("aria-current") === "page")).toBe(true);
    expect(cardLinks(output)).toEqual([index[position]!.url]);
    const collection = schemas(output).find(schema => schema["@type"] === "CollectionPage")!;
    expect(collection.url).toBe(`https://field.example${path}`);
    expect(collection.mainEntity).toMatchObject({ itemListElement: [{ url: `https://field.example${index[position]!.url}` }] });
  }
  expect(paths.some(path => path.includes("/category/"))).toBe(false);
});

it("paginates one alphabetical bucket with its own canonical and only visible schema items", () => {
  const { site } = fixture();
  for (const [position, title] of ["Alpine motion laboratory", "Amber narration studio", "Atlas composition workbench"].entries()) site.rows[position]!.title = title;
  const rendered = render(site), output = rendered.pages.get("/journal/tools/letter/a/page/2/")!;
  expect(rendered.report.errors).toEqual([]);
  expect(cardLinks(output)).toEqual(["/journal/tools/canvas-composition-workbench/"]);
  expect(output).toContain('href="/journal/tools/letter/a/" rel="prev"');
  const collection = schemas(output).find(schema => schema["@type"] === "CollectionPage")!;
  expect(collection.url).toBe("https://field.example/journal/tools/letter/a/page/2/");
  expect(collection.mainEntity).toMatchObject({ itemListElement: [{ url: "https://field.example/journal/tools/canvas-composition-workbench/" }] });
  expect(output).toContain('name="robots" content="noindex, follow"');
  expect(output).toContain('rel="canonical" href="https://field.example/journal/tools/letter/a/page/2/"');
  expect(buildSitemaps(rendered.kept, rendered).pages).not.toContain("/journal/tools/letter/a/page/2/");
  site.config.directories![0]!.indexing = { letter: true };
  const indexed = render(site), indexedPage = indexed.pages.get("/journal/tools/letter/a/page/2/")!;
  expect(indexedPage).toContain('name="robots" content="index, follow');
  expect(indexedPage).toContain('rel="canonical" href="https://field.example/journal/tools/letter/a/page/2/"');
  expect(buildSitemaps(indexed.kept, indexed).pages).toContain("/journal/tools/letter/a/page/2/");
});

it("disables alphabetical pages and navigation without removing categories or listing search", () => {
  const { site } = fixture(); site.config.directories![0]!.alphabetical = false;
  const rendered = render(site), first = rendered.pages.get("/journal/tools/")!;
  expect(rendered.report.errors).toEqual([]);
  expect([...rendered.pages.keys()].some(path => path.includes("/letter/"))).toBe(false);
  expect(first).not.toContain("bk-directory-alphabet");
  expect(buildSitemaps(rendered.kept, rendered).pages).not.toContain("/letter/");
  expect(rendered.pages.has("/journal/tools/category/motion/page/2/")).toBe(true);
  expect(first).toContain('data-directory-index="/journal/directory-index/tools.json"');
});

it("switches directory social cards through config and safely cleans stale images on rebuild", async () => {
  const { root } = fixture({ families: ["tools", "education"] }), output = join(root, "dist");
  const build = async () => { const site = loadSite(root), rendered = render(site); expect(rendered.report.errors).toEqual([]); await writeBuild(rendered.kept, rendered, output); return rendered; };
  const listing = "tools/aurora-motion-laboratory", individual = join(output, "journal", "og", "tools-aurora-motion-laboratory.png");
  let rendered = await build();
  expect(existsSync(individual)).toBe(true);
  expect(readdirSync(join(output, "journal", "og")).filter(name => name.startsWith("tools-")).length).toBe(5);
  expect(rendered.pages.get(`/journal/${listing}/`)).toContain("/journal/og/tools-aurora-motion-laboratory.png");
  const configSet = (value: string) => { const args = parseArgs(["set", "site", "directories[0].socialImage", "--value", value, "--root", root]); return runConfig(args.positional, args.flags, true); };
  expect(() => configSet('"invalid"')).toThrow(/socialImage/);
  configSet('"directory"');
  rendered = await build();
  const html = rendered.pages.get(`/journal/${listing}/`)!;
  expect(html).toContain('property="og:image" content="https://field.example/journal/og/family-tools.png"');
  expect(html).toContain('name="twitter:image" content="https://field.example/journal/og/family-tools.png"');
  expect(html).toContain('property="og:image:alt" content="Resource library"');
  expect(buildSitemaps(rendered.kept, rendered).rows).toContain("https://field.example/journal/og/family-tools.png");
  rendered.pages.delete("/journal/tools/");
  expect(ogJobs(rendered.kept, rendered).some(job => job.file === "og/family-tools.png")).toBe(true);
  const noHubOutput = join(root, "dist-no-hub");
  await writeBuild(rendered.kept, rendered, noHubOutput);
  expect(existsSync(join(noHubOutput, "journal", "og", "family-tools.png"))).toBe(true);
  expect(readFileSync(join(noHubOutput, "journal", "sitemap-rows.xml"), "utf8")).toContain("https://field.example/journal/og/family-tools.png");
  expect(existsSync(individual)).toBe(false);
  expect(readdirSync(join(output, "journal", "og")).filter(name => name.startsWith("tools-")).length).toBe(0);
  expect(existsSync(join(output, "journal", "og", "family-tools.png"))).toBe(true);
  expect(existsSync(join(output, "journal", "og", "education-aurora-motion-laboratory.png"))).toBe(true);
  expect(existsSync(join(output, "journal", `${listing}.md`))).toBe(true);
  expect(existsSync(join(output, "journal", listing, "index.html"))).toBe(true);
  configSet('"listing"');
  await build();
  expect(existsSync(individual)).toBe(true);
});

it("shows authored listing FAQs in both the HTML page and its Markdown twin", () => {
  const { root } = fixture(), data = join(root, "content/data/tools.json"), rows = JSON.parse(readFileSync(data, "utf8"));
  rows[0].faq = [{ question: "Can beginners use this?", answer: "Yes, with the documented starter course." }];
  writeFileSync(data, JSON.stringify(rows));
  const site = loadSite(root), row = site.rows.find(item => item.slug === "aurora-motion-laboratory")!, page = render(site).pages.get("/journal/tools/aurora-motion-laboratory/")!, twin = rowTwin(site, row);
  const article = seoElements(seoHtml(page)).find(node => node.tag === "article")!;
  expect(seoText(article)).toContain("Can beginners use this?");
  expect(seoText(article)).toContain("Yes, with the documented starter course.");
  expect(twin).toContain("Can beginners use this?");
  expect(twin).toContain("Yes, with the documented starter course.");
  expect(twin.match(/Can beginners use this\?/g)).toHaveLength(1);
  expect(twin.match(/Yes, with the documented starter course\./g)).toHaveLength(1);
});

it("retains listing FAQs when a custom family template omits them", () => {
  const { root } = fixture(), data = join(root, "content/data/tools.json"), rows = JSON.parse(readFileSync(data, "utf8"));
  rows[0].faq = [{ question: "Are <beginners> welcome?", answer: "Yes & the starter course is documented." }];
  writeFileSync(data, JSON.stringify(rows));
  writeFileSync(join(root, "templates/family-directory.html"), "{{{body_html}}}<div hidden>{{#faq}}<h3>{{question}}</h3><p>{{answer}}</p>{{/faq}}</div>");
  const site = loadSite(root), row = site.rows.find(item => item.slug === "aurora-motion-laboratory")!, page = render(site).pages.get("/journal/tools/aurora-motion-laboratory/")!, twin = rowTwin(site, row);
  const article = seoElements(seoHtml(page)).find(node => node.tag === "article")!;
  expect(seoText(article)).toContain("Are <beginners> welcome?");
  expect(seoText(article)).toContain("Yes & the starter course is documented.");
  expect(page).toContain("Are &lt;beginners&gt; welcome?");
  expect(twin).toContain("Are \\<beginners\\> welcome?");
  expect(twin.match(/starter course is documented/g)).toHaveLength(1);
});
