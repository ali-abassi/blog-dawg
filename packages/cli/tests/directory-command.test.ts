import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, expect, it } from "vitest";
import { runDirectory } from "../src/commands/directory.js";
import { parseArgs } from "../src/commands/shared.js";
import { loadConfig } from "../src/core/config.js";
import { loadDirectory, parseDirectoryJson, validateDirectoryRows } from "../src/core/directory-data.js";

const roots: string[] = [];
function fixture(): string {
  const root = mkdtempSync(join(tmpdir(), "blogdawg-directory-")); roots.push(root);
  cpSync(resolve("tests/fixtures/site"), root, { recursive: true }); return root;
}
function command(root: string, argv: string[]) {
  const parsed = parseArgs([...argv, "--root", root]); return runDirectory(parsed.positional, parsed.flags, true);
}
function json(root: string, name: string, value: unknown): string { const path = join(root, name); writeFileSync(path, JSON.stringify(value)); return path; }
function initialize(root: string): void {
  const categories = json(root, "categories.json", [{ slug: "creative-tools", name: "Creative tools", description: "Tools that support visual storytelling." }]);
  command(root, ["init", "providers", "--title", "Provider directory", "--description", "A carefully researched collection of providers.", "--categories", categories]);
}
function draft(slug = "example-tool") { return { slug, title: `About ${slug}`, description: `A carefully researched description of ${slug}.`, category: "creative-tools", body: "## First-hand notes\n\nAn unfinished review.", tags: ["video"], facts: [{ label: "API", value: "Available" }] }; }
function published(slug = "example-tool") {
  return { ...draft(slug), draft: false, snapshot: "2026-01-01", sources: ["https://example.com/docs"], body: `${"A useful first hand observation explains how the tool behaves under a documented test. ".repeat(7)}\n\n## Limitations\n\nKeep evaluating changes against the dated evidence.` };
}
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

it("initializes a directory without changing existing settings and dry runs leave no changes", () => {
  const root = fixture(), source = join(root, "blog.config.json"), before = readFileSync(source, "utf8");
  const args = ["init", "providers", "--title", "Provider directory", "--description", "A carefully researched collection of providers."];
  expect(command(root, [...args, "--dry-run"]).data).toMatchObject({ dryRun: true, rebuildRequired: false });
  expect(readFileSync(source, "utf8")).toBe(before); command(root, args);
  const original = JSON.parse(before), updated = JSON.parse(readFileSync(source, "utf8"));
  for (const key of Object.keys(original)) if (key !== "families") expect(updated[key]).toEqual(original[key]);
  expect(loadConfig(root).directories).toEqual([{ family: "providers", title: "Provider directory", description: "A carefully researched collection of providers.", categories: [], pageSize: 24, alphabetical: true }]);
  expect(loadDirectory(root, loadConfig(root), "providers").entries).toEqual([]);
  expect(() => command(root, args)).toThrow("already exists");
});

it("round-trips complete Markdown, facts, URLs and typed input through get, export and import", () => {
  const root = fixture(); initialize(root);
  const entry = { ...published(), website: "https://example.com/", websiteLabel: "Official documentation", image: "/blog/covers/tiny.svg", imageAlt: "The provider's logo", related: [{ label: "Editorial overview", href: "/blog/alpha/" }], faq: [{ question: "Does this support video?", answer: "The dated review describes its supported workflows." }] };
  const file = json(root, "item.json", entry); command(root, ["put", "providers", "--from", file]);
  const get = command(root, ["get", "providers", entry.slug]);
  expect(get.data.entry).toEqual({ ...entry, kind: "resource", draft: "false", noindex: "false" });
  expect(command(root, ["list"]).data.directories).toEqual([expect.objectContaining({ family: "providers", entries: 1, published: 1 })]);
  const output = join(root, "export.json"); command(root, ["export", "providers", "--out", output]);
  command(root, ["import", "providers", "--from", output, "--replace"]);
  expect(command(root, ["get", "providers"]).data.entries).toEqual([get.data.entry]);
  expect(() => command(root, ["export", "providers", "--out", output])).toThrow("new file");
});

it("defaults new entries to drafts and requires explicit replacement and exact deletion", () => {
  const root = fixture(); initialize(root); const file = json(root, "draft.json", draft());
  command(root, ["put", "providers", "--from", file]);
  expect(command(root, ["get", "providers", "example-tool"]).data.entry).toMatchObject({ draft: "true", noindex: "false" });
  expect(() => command(root, ["put", "providers", "--from", file])).toThrow("--replace");
  expect(() => command(root, ["put", "providers", "different-slug", "--from", file, "--replace"])).toThrow("match");
  expect(() => command(root, ["remove", "providers", "missing"])).toThrow("does not exist");
  command(root, ["remove", "providers", "example-tool", "--dry-run"]);
  expect(command(root, ["get", "providers"]).data.entries).toHaveLength(1);
  command(root, ["remove", "providers", "example-tool"]);
  expect(command(root, ["get", "providers"]).data.entries).toEqual([]);
});

it("keeps the old dataset byte-for-byte after invalid replacements and imports", () => {
  const root = fixture(); initialize(root); const target = join(root, "content/data/providers.json");
  command(root, ["put", "providers", "--from", json(root, "draft.json", draft())]);
  const before = readFileSync(target, "utf8");
  const invalid = [
    { ...published(), category: "unknown" }, { ...published(), slug: "category" }, { ...published(), slug: "../../escape" },
    { ...published(), website: "javascript:alert(1)" }, { ...published(), image: "//evil.test/image.png", imageAlt: "Example" },
    { ...published(), image: "/blog/covers/tiny.svg" }, { ...published(), sources: [] }, { ...published(), snapshot: "2026-02-30" },
    { ...published(), body: "Thin." }, { ...published(), mysteryField: "do not discard" }, { ...published(), body: null },
  ];
  for (const [index, item] of invalid.entries()) {
    const file = json(root, `invalid-${index}.json`, item);
    expect(() => command(root, ["put", "providers", "--from", file, "--replace"])).toThrow();
    expect(readFileSync(target, "utf8")).toBe(before);
  }
  const duplicates = json(root, "duplicate.json", [draft(), draft()]);
  expect(() => command(root, ["import", "providers", "--from", duplicates, "--replace"])).toThrow("duplicate slug");
  expect(readFileSync(target, "utf8")).toBe(before);
});

it("rejects invalid settings and unsupported flags before changing config", () => {
  const root = fixture(), target = join(root, "blog.config.json"), before = readFileSync(target, "utf8");
  for (const extra of [["--page-size", "49"], ["--page-size", "0"], ["--page-size", "NaN"], ["--mystery", "value"]]) {
    expect(() => command(root, ["init", "providers", "--title", "Providers", "--description", "Useful provider facts.", ...extra])).toThrow();
    expect(readFileSync(target, "utf8")).toBe(before);
  }
  expect(() => command(root, ["init", "author", "--title", "Authors", "--description", "Reserved route."])).toThrow("reserved");
  const categories = json(root, "categories.json", [{ slug: "creative", name: "Creative", description: "First." }, { slug: "creative", name: "Creative", description: "Second." }]);
  expect(() => command(root, ["init", "providers", "--title", "Providers", "--description", "Useful provider facts.", "--categories", categories])).toThrow("duplicates");
  expect(readFileSync(target, "utf8")).toBe(before);
});

it("rejects symlink inputs and export parents without modifying their targets", () => {
  const root = fixture(); initialize(root); const input = json(root, "item.json", draft()); symlinkSync(input, join(root, "linked.json"));
  expect(() => command(root, ["put", "providers", "--from", join(root, "linked.json")])).toThrow("symlink");
  command(root, ["put", "providers", "--from", input]);
  const external = fixture(); symlinkSync(external, join(root, "linked-output"));
  expect(() => command(root, ["export", "providers", "--out", join(root, "linked-output/export.json")])).toThrow("symlink");
  expect(existsSync(join(external, "export.json"))).toBe(false);
});

it("enforces the same validation for build input and detects competing datasets", () => {
  const root = fixture(); initialize(root); const config = loadConfig(root);
  expect(validateDirectoryRows(config, "providers", parseDirectoryJson(JSON.stringify(draft()), "test"))[0]?.draft).toBe("true");
  expect(() => validateDirectoryRows(config, "providers", parseDirectoryJson(JSON.stringify({ ...published(), related: [{ label: "Bad URL", href: "/%2e%2e/private" }] }), "test"))).toThrow("escape");
  expect(() => parseDirectoryJson('{"slug":"one","constructor":"unsafe"}', "test")).toThrow("unknown");
  expect(() => parseDirectoryJson(JSON.stringify({ ...draft(), facts: [{ label: "Price", value: "Free", rating: 5 }] }), "test")).toThrow("exactly");
  writeFileSync(join(root, "content/data/providers.csv"), "slug,title\none,One");
  expect(() => command(root, ["get", "providers"])).toThrow("Consolidate");
});

it("repairs invalid dataset JSON through a validated whole-collection import", () => {
  const root = fixture(); initialize(root); const target = join(root, "content/data/providers.json");
  writeFileSync(target, "{malformed");
  const file = json(root, "replacement.json", [draft()]);
  expect(() => command(root, ["import", "providers", "--from", file])).toThrow("--replace");
  expect(readFileSync(target, "utf8")).toBe("{malformed");
  command(root, ["import", "providers", "--from", file, "--replace"]);
  expect(command(root, ["get", "providers"]).data.entries).toEqual([expect.objectContaining({ slug: "example-tool", draft: "true" })]);
});

it("rejects raw HTML and unsafe Markdown URLs before overwriting directory source", () => {
  const root = fixture(); initialize(root); const target = join(root, "content/data/providers.json");
  const file = json(root, "draft.json", draft()); command(root, ["put", "providers", "--from", file]);
  const before = readFileSync(target, "utf8");
  const unsafe = [
    '<script>alert(1)</script>', '<img src="x" alt="image" onerror="alert(1)">', '> <script>alert(1)</script>',
    '- **nested <iframe src="https://example.com"></iframe>**', '[Open](javascript:alert%281%29)',
    '[Open](java&#x73;cript:alert)', '[Open](javascript%3Aalert)', '[Open](java&#9;script:alert)',
    '![Image](data:image/svg+xml;base64,AAAA)', '[Open](/%2fexample.com/path)', '[Open](/%2e%2e/private)',
    '[Open](https://example.com/%0aattack)', '[Open](https://user:password@example.com)',
    '[Open][reference]\n\n[reference]: javascript:alert',
  ];
  for (const [index, body] of unsafe.entries()) {
    const input = json(root, `unsafe-body-${index}.json`, { ...draft(), body });
    expect(() => command(root, ["put", "providers", "--from", input, "--replace"])).toThrow(/Markdown|Directory bodies/);
    expect(readFileSync(target, "utf8")).toBe(before);
    writeFileSync(target, JSON.stringify([{ ...draft(), body }]));
    expect(() => loadDirectory(root, loadConfig(root), "providers")).toThrow(/Markdown|Directory bodies/);
    writeFileSync(target, before);
  }
});

it("allows safe Markdown, reference links, anchors, escaped HTML and fenced HTML examples", () => {
  const root = fixture(); initialize(root);
  const body = '## Reference\n\n[Docs](https://example.com/?q=a%20b&mode=notes) and [local](/blog/alpha/) and [section](#reference).\n\n![Example](/blog/covers/tiny.svg)\n\n**[Nested](https://example.com/)**\n\n&lt;script&gt; renders as text.\n\n`<img onerror="example">`\n\n```html\n<script>alert(1)</script>\n<img src="x" onerror="alert(1)">\n```\n\n[Reference][docs]\n\n[docs]: https://example.com/docs';
  const file = json(root, "safe-body.json", { ...draft(), body });
  command(root, ["put", "providers", "--from", file]);
  expect(command(root, ["get", "providers", "example-tool"]).data.entry).toMatchObject({ body });
  command(root, ["init", "resources", "--title", "Resources", "--description", "Useful resources for production work."]);
  expect(loadConfig(root).directories?.some(directory => directory.family === "resources")).toBe(true);
});

it("round-trips a multi-office business and preserves optional service and contact details", () => {
  const root = fixture();
  command(root, ["init", "law-firms", "--title", "Vancouver law firms", "--description", "Independently researched local legal practices.", "--item-label", "law firm", "--items-label", "law firms"]);
  const entry = {
    ...published("example-practice"), category: "", kind: "business", phone: "+1 (604) 555-0100 ext. 2", email: "hello+directory@example.com",
    bookingUrl: "https://example.com/consultation", bookingLabel: "Request a consultation",
    locations: [
      { label: "Downtown office", street: "100 Example Street", locality: "Vancouver", region: "BC", postalCode: "V6B 1A1", country: "CA", mapUrl: "https://maps.example/office", phone: "+1 604 555 0101" },
      { locality: "Burnaby", region: "BC", country: "CA" },
    ],
    services: ["Business law", "Estate planning"], serviceAreas: ["Vancouver", "Burnaby"], languages: ["English", "French"], accessibility: ["Step-free entrance"],
    hours: [{ label: "Monday to Friday", value: "09:00–17:00 by appointment" }, { label: "Weekends", value: "Closed" }],
    profiles: [{ label: "Professional register", href: "https://register.example/practice" }],
  };
  command(root, ["put", "law-firms", "--from", json(root, "business.json", entry)]);
  const result = command(root, ["get", "law-firms", "example-practice"]);
  expect(result.data.directory).toMatchObject({ labels: { singular: "law firm", plural: "law firms" } });
  expect(result.data.entry).toEqual({ ...entry, draft: "false", noindex: "false" });
  const output = join(root, "business-export.json"); command(root, ["export", "law-firms", "--out", output]);
  command(root, ["import", "law-firms", "--from", output, "--replace"]);
  expect(command(root, ["get", "law-firms", "example-practice"]).data.entry).toEqual(result.data.entry);
});

it("validates universal kinds, contact values, locations and profile links without dropping fields", () => {
  const root = fixture(); initialize(root); const target = join(root, "content/data/providers.json");
  command(root, ["put", "providers", "--from", json(root, "first.json", draft())]);
  const before = readFileSync(target, "utf8");
  for (const [index, extra] of [
    { kind: "restaurant" }, { phone: "tel:+16045550100?attack=1" }, { phone: "hello" }, { email: "person@example.com\nBcc: other@example.com" },
    { email: "not-an-email" }, { bookingUrl: "javascript:alert(1)" }, { locations: [{ street: "100 Example Street" }] },
    { locations: [{ locality: "Vancouver", rating: "5" }] }, { locations: [{ locality: "Vancouver", phone: "invalid" }] },
    { locations: [{ locality: "Vancouver", mapUrl: "//evil.example" }] }, { locations: { locality: "Vancouver" } },
    { profiles: [{ label: "Profile", href: "data:text/html,bad" }] }, { hours: [{ label: "Weekends", closes: "17:00" }] },
    { services: ["Business law", "Business law"] }, { serviceAreas: [null] }, { languages: "English" },
  ].entries()) {
    const file = json(root, `business-invalid-${index}.json`, { ...draft(), ...extra });
    expect(() => command(root, ["put", "providers", "--from", file, "--replace"])).toThrow();
    expect(readFileSync(target, "utf8")).toBe(before);
  }
  for (const kind of ["resource", "business", "person", "place", "course"]) {
    command(root, ["put", "providers", "--from", json(root, `kind-${kind}.json`, { ...draft(kind), kind })]);
    expect(command(root, ["get", "providers", kind]).data.entry).toMatchObject({ kind });
  }
});

it("rejects invalid listing labels and defaults missing configured label values", () => {
  const root = fixture(), source = join(root, "blog.config.json"), before = readFileSync(source, "utf8");
  const init = ["init", "dentists", "--title", "Dentists", "--description", "Local dental practices with checked contact details."];
  for (const extra of [["--item-label", ""], ["--items-label", "   "], ["--item-label", "Bad\nlabel"]]) {
    expect(() => command(root, [...init, ...extra])).toThrow(); expect(readFileSync(source, "utf8")).toBe(before);
  }
  command(root, [...init, "--items-label", "dental practices"]);
  expect(loadConfig(root).directories?.[0]?.labels).toEqual({ singular: "listing", plural: "dental practices" });
});

it("configures client or disabled search and rejects invalid search modes before writing", () => {
  const root = fixture(), source = join(root, "blog.config.json"), before = readFileSync(source, "utf8");
  const init = ["init", "practices", "--title", "Local practices", "--description", "Useful facts on local practices."];
  for (const mode of ["unknown", "", "false"]) {
    expect(() => command(root, [...init, "--search", mode])).toThrow("search");
    expect(readFileSync(source, "utf8")).toBe(before);
  }
  command(root, [...init, "--search", "off"]);
  expect(loadConfig(root).directories?.[0]?.search).toBe("off");
  command(root, ["init", "courses", "--title", "Courses", "--description", "Courses with checked source details.", "--search", "client"]);
  expect(loadConfig(root).directories?.[1]?.search).toBe("client");
});

it("configures alphabetical browsing explicitly and rejects ambiguous values without writing", () => {
  const root = fixture(), source = join(root, "blog.config.json"), before = readFileSync(source, "utf8");
  const init = ["init", "practices", "--title", "Local practices", "--description", "Useful facts on local practices."];
  for (const value of ["yes", "", "0", "TRUE"]) {
    expect(() => command(root, [...init, "--alphabetical", value])).toThrow("alphabetical");
    expect(readFileSync(source, "utf8")).toBe(before);
  }
  command(root, [...init, "--alphabetical", "false"]);
  expect(loadConfig(root).directories?.[0]?.alphabetical).toBe(false);
  command(root, ["init", "courses", "--title", "Courses", "--description", "Courses with checked source details.", "--alphabetical", "true"]);
  expect(loadConfig(root).directories?.[1]?.alphabetical).toBe(true);
});

it("audits published directory maintenance gaps without changing data or reporting drafts", () => {
  const root = fixture(); initialize(root);
  const old = { ...published("old-business"), kind: "business", category: "", snapshot: new Date(Date.now() - 100 * 86400000).toISOString().slice(0, 10) };
  const complete = { ...published("current-business"), kind: "business", snapshot: new Date().toISOString().slice(0, 10), website: "https://example.com/current", serviceAreas: ["Vancouver"], related: [{ label: "Buying guide", href: "https://example.com/guide" }] };
  const file = json(root, "audit-input.json", [old, complete, draft("unfinished"), { ...published("excluded"), noindex: true }]);
  command(root, ["import", "providers", "--from", file]);
  const target = join(root, "content/data/providers.json"), before = readFileSync(target, "utf8"), config = readFileSync(join(root, "blog.config.json"), "utf8");
  const audit = command(root, ["audit", "providers"]).data;
  expect(audit).toMatchObject({ published: 2, drafts: 1, excluded: 1, staleDays: 90 });
  const findings = audit.findings as { slug: string; code: string; action: string }[];
  expect(findings.map(finding => finding.code)).toEqual(["stale", "category", "next-step", "coverage", "editorial-link"]);
  expect(findings.every(finding => finding.slug === "old-business" && finding.action.length > 10)).toBe(true);
  const relaxed = command(root, ["audit", "providers", "--stale-days", "3650"]).data.findings as { code: string }[];
  expect(relaxed.some(finding => finding.code === "stale")).toBe(false);
  for (const value of ["0", "3651", "2.5", "NaN"]) expect(() => command(root, ["audit", "providers", "--stale-days", value])).toThrow("stale-days");
  expect(readFileSync(target, "utf8")).toBe(before);
  expect(readFileSync(join(root, "blog.config.json"), "utf8")).toBe(config);
});
