import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { defaultAccent, isHexColor } from "./accent.js";
import { parseDirectoryCollections, parseDirectoryFacets, parseDirectoryIndexing } from "./directory-config.js";
import type {
  AuthorConfig,
  BlogConfig,
  BrandTokens,
  CtaConfig,
  CustomFamily,
  DirectoryConfig,
  DirectoryLabels,
  FamilyMinimums,
  HomeConfig,
  HubConfig,
  HubExample,
  HubLink,
  NavLink,
  PublisherConfig,
  RobotsConfig,
} from "./types.js";

type Json = string | number | boolean | null | Json[] | { [key: string]: Json | undefined };
type Obj = { [key: string]: Json | undefined };

const KNOWN_TOP = new Set([
  "siteName", "headline", "provenance", "origin", "basePath", "lang", "trailingSlash", "description",
  "publisher", "nav", "brand", "home", "hubs", "authors", "templates", "analytics",
  "verification", "cta", "families", "directories",
  "hostPaths",
  "theme",
  "footerNote",
  "robots",
  "article",
]);

const SLUG = /^[a-z0-9-]+$/;
const HUB_KEY = /^[a-z0-9-]+\/[a-z0-9-]+$/;

function fail(message: string): never {
  throw new Error(`blog.config.json: ${message}`);
}

function isObj(value: Json | undefined): value is Obj {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function known(value: Obj, allowed: readonly string[], where: string): void {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) fail(`unknown key "${where}.${key}".`);
  }
}

function reqStr(value: Json | undefined, field: string): string {
  if (typeof value !== "string" || value === "") fail(`needs a non-empty "${field}".`);
  return value;
}

function optStr(value: Json | undefined, field: string): string {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") fail(`"${field}" must be a string.`);
  return value;
}

function optNum(value: Json | undefined, field: string, fallback: number): number {
  if (value === undefined || value === null) return fallback;
  if (typeof value !== "number" || !Number.isFinite(value)) fail(`"${field}" must be a finite number.`);
  return value;
}

function optStrOr(value: Json | undefined, field: string, fallback: string): string {
  return optStr(value, field) || fallback;
}

function optBool(value: Json | undefined, fallback: boolean): boolean {
  if (value === undefined || value === null) return fallback;
  if (typeof value !== "boolean") fail("boolean settings must be true or false.");
  return value;
}

function guardStrList(value: Json[], field: string): string[] {
  const out: string[] = [];
  for (const entry of value) {
    if (typeof entry !== "string") fail(`"${field}" must be a list of strings.`);
    out.push(entry);
  }
  return out;
}

function strList(value: Json | undefined, field: string): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) fail(`"${field}" must be a list of strings.`);
  return guardStrList(value, field);
}

function fillStrMap(value: Obj, field: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (["__proto__", "constructor", "prototype"].includes(key)) fail(`"${field}" contains a forbidden prototype property.`);
    if (typeof entry !== "string") fail(`"${field}.${key}" must be a string.`);
    out[key] = entry;
  }
  return out;
}

function strMap(value: Json | undefined, field: string): Record<string, string> {
  if (value === undefined || value === null) return {};
  if (!isObj(value)) fail(`"${field}" must be an object.`);
  return fillStrMap(value, field);
}

function defaultBrand(theme: BlogConfig["theme"]): BrandTokens {
  const base: BrandTokens = {
    accent: "#0071e3", ink: "#1d1d1f", paper: "#ffffff", muted: "#6e6e73",
    hairline: "#e2e2e6", wash: "#f5f5f7", radius: 10,
    fontDisplay: "system-ui, -apple-system, 'Segoe UI', sans-serif",
    fontBody: "system-ui, -apple-system, 'Segoe UI', sans-serif",
    fontMono: "ui-monospace, 'SF Mono', Menlo, monospace",
    logo: "",
  };
  if (theme === "editorial") return { ...base, accent: "#426343", ink: "#252922", paper: "#fcfcf9", muted: "#64695f", hairline: "#dfe2d8", wash: "#f0f2e9" };
  if (theme === "studio") return { ...base, accent: "#185bc4", ink: "#172536", paper: "#ffffff", muted: "#586579", hairline: "#dfe5ed", wash: "#eff4fb" };
  if (theme === "guide") return { ...base, accent: "#256f9d", ink: "#333b37", paper: "#f6f7f3", muted: "#626c64", hairline: "#dfe4dc", wash: "#ecefe8", radius: 8 };
  if (theme === "ledger") return { ...base, accent: "#8a4629", ink: "#302d26", paper: "#f7f3e9", muted: "#6c6558", hairline: "#d8d0bf", wash: "#eee7d8" };
  return base;
}

function parseBrand(value: Json | undefined, theme: BlogConfig["theme"]): BrandTokens {
  const brand = defaultBrand(theme);
  if (value === undefined || value === null) return brand;
  if (!isObj(value)) fail('"brand" must be an object.');
  known(value, ["accent", "ink", "paper", "muted", "hairline", "wash", "radius", "fontDisplay", "fontBody", "fontMono", "logo"], "brand");
  return {
    accent: optStrOr(value.accent, "brand.accent", brand.accent),
    ink: optStrOr(value.ink, "brand.ink", brand.ink),
    paper: optStrOr(value.paper, "brand.paper", brand.paper),
    muted: optStrOr(value.muted, "brand.muted", brand.muted),
    hairline: optStrOr(value.hairline, "brand.hairline", brand.hairline),
    wash: optStrOr(value.wash, "brand.wash", brand.wash),
    radius: optNum(value.radius, "brand.radius", brand.radius),
    fontDisplay: optStrOr(value.fontDisplay, "brand.fontDisplay", brand.fontDisplay),
    fontBody: optStrOr(value.fontBody, "brand.fontBody", brand.fontBody),
    fontMono: optStrOr(value.fontMono, "brand.fontMono", brand.fontMono),
    logo: optStr(value.logo, "brand.logo"),
  };
}

function parsePublisher(value: Json | undefined, siteName: string): PublisherConfig {
  if (value === undefined || value === null) return { type: "Organization", name: siteName, logo: "", sameAs: [] };
  if (!isObj(value)) fail('"publisher" must be an object.');
  known(value, ["type", "name", "logo", "sameAs"], "publisher");
  return {
    type: optStrOr(value.type, "publisher.type", "Organization"),
    name: optStrOr(value.name, "publisher.name", siteName),
    logo: optStr(value.logo, "publisher.logo"),
    sameAs: strList(value.sameAs, "publisher.sameAs"),
  };
}

function navLink(link: Json): NavLink {
  if (!isObj(link)) fail('"nav.links" entries must be objects.');
  known(link, ["label", "href"], "nav.links[]");
  return { label: reqStr(link.label, "nav.links[].label"), href: reqStr(link.href, "nav.links[].href") };
}

function parseNavLinks(rawLinks: Json | undefined): NavLink[] {
  if (rawLinks === undefined || rawLinks === null) return [];
  if (!Array.isArray(rawLinks)) fail('"nav.links" must be a list.');
  return rawLinks.map((link) => navLink(link));
}

function parseNav(value: Json | undefined, siteName: string): { homeLabel: string; homeUrl: string; links: NavLink[] } {
  if (value === undefined || value === null) return { homeLabel: siteName, homeUrl: "/", links: [] };
  if (!isObj(value)) fail('"nav" must be an object.');
  known(value, ["homeLabel", "homeUrl", "links"], "nav");
  return {
    homeLabel: optStrOr(value.homeLabel, "nav.homeLabel", siteName),
    homeUrl: optStrOr(value.homeUrl, "nav.homeUrl", "/"),
    links: parseNavLinks(value.links),
  };
}

function hubKind(key: string): string {
  const kind = key.split("/")[0];
  return kind === undefined ? "category" : kind;
}

function parseHubFacts(value: Json | undefined, where: string): { label: string; value: string }[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) fail(`"${where}" must be a list.`);
  return value.map((entry, index) => {
    if (!isObj(entry)) fail(`"${where}[${index}]" must be an object.`);
    known(entry, ["label", "value"], `${where}[${index}]`);
    return { label: reqStr(entry.label, `${where}[${index}].label`), value: reqStr(entry.value, `${where}[${index}].value`) };
  });
}

function parseHubExamples(value: Json | undefined, where: string): HubExample[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) fail(`"${where}" must be a list.`);
  return value.map((entry, index) => {
    if (!isObj(entry)) fail(`"${where}[${index}]" must be an object.`);
    const field = `${where}[${index}]`;
    known(entry, ["title", "facts", "link", "image", "linkLabel"], field);
    return { title: reqStr(entry.title, `${field}.title`), facts: reqStr(entry.facts, `${field}.facts`), link: reqStr(entry.link, `${field}.link`), image: optStr(entry.image, `${field}.image`), linkLabel: optStrOr(entry.linkLabel, `${field}.linkLabel`, "View example") };
  });
}

function parseHubLink(value: Json | undefined, where: string): HubLink | null {
  if (value === undefined || value === null) return null;
  if (!isObj(value)) fail(`"${where}" must be an object with a label and an href.`);
  known(value, ["label", "href"], where);
  return { label: reqStr(value.label, `${where}.label`), href: reqStr(value.href, `${where}.href`) };
}

function parseAccent(value: Json | undefined, key: string, where: string): string {
  const accent = optStr(value, where);
  if (accent === "") return defaultAccent(key);
  if (!isHexColor(accent)) fail(`"${where}" must be a #RRGGBB colour, got "${accent}".`);
  return accent;
}

function parseCoverStrip(value: Json | undefined): number {
  const count = optNum(value, "home.coverStrip", 0);
  if (!Number.isInteger(count) || count < 0 || count > 12) fail('"home.coverStrip" must be a whole number from 0 to 12.');
  return count;
}

function parseHome(value: Json | undefined): HomeConfig {
  if (value === undefined || value === null) return { coverStrip: 0 };
  if (!isObj(value)) fail('"home" must be an object.');
  known(value, ["coverStrip"], "home");
  return { coverStrip: parseCoverStrip(value.coverStrip) };
}

function parseHub(value: Json | undefined, index: number, fallbackAccent: string): HubConfig {
  const where = `hubs[${index}]`;
  if (!isObj(value)) fail(`${where} must be an object.`);
  known(value, ["key", "name", "heading", "kind", "blurb", "published", "accent", "facts", "provenance", "cover", "examples", "examplesHeading", "link"], where);
  const key = reqStr(value.key, `${where}.key`);
  if (!HUB_KEY.test(key)) fail(`${where}.key is "kind/<id>", got "${key}".`);
  const legacyKind = optStr(value.kind, `${where}.kind`);
  if (legacyKind && legacyKind !== hubKind(key)) fail(`${where}.kind must match the kind prefix of its key.`);
  return {
    key,
    name: reqStr(value.name, `${where}.name`),
    heading: optStrOr(value.heading, `${where}.heading`, reqStr(value.name, `${where}.name`)),
    kind: hubKind(key),
    blurb: reqStr(value.blurb, `${where}.blurb`),
    published: optBool(value.published, true),
    accent: value.accent == null && fallbackAccent !== "" ? fallbackAccent : parseAccent(value.accent, key, `${where}.accent`),
    facts: parseHubFacts(value.facts, `${where}.facts`),
    provenance: optStr(value.provenance, `${where}.provenance`),
    cover: optStr(value.cover, `${where}.cover`),
    examples: parseHubExamples(value.examples, `${where}.examples`),
    examplesHeading: optStrOr(value.examplesHeading, `${where}.examplesHeading`, "Examples"),
    link: parseHubLink(value.link, `${where}.link`),
  };
}

function parseHubs(value: Json | undefined, fallbackAccent: string): HubConfig[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) fail('"hubs" must be a list.');
  return value.map((hub, index) => parseHub(hub, index, fallbackAccent));
}

function parseAuthor(value: Json | undefined, index: number): AuthorConfig {
  const where = `authors[${index}]`;
  if (!isObj(value)) fail(`${where} must be an object.`);
  known(value, ["id", "name", "type", "role", "avatar", "bio", "location", "website", "socials", "sameAs"], where);
  const id = reqStr(value.id, `${where}.id`);
  if (!SLUG.test(id)) fail(`${where}.id must be lowercase-hyphen, got "${id}".`);
  const type = value.type == null ? "Person" : value.type;
  if (type !== "Person" && type !== "Organization") fail(`"${where}.type" must be "Person" or "Organization".`);
  return {
    id,
    name: reqStr(value.name, `${where}.name`),
    type,
    role: optStr(value.role, `${where}.role`),
    avatar: optStr(value.avatar, `${where}.avatar`),
    bio: optStr(value.bio, `${where}.bio`),
    location: optStr(value.location, `${where}.location`),
    website: optStr(value.website, `${where}.website`),
    socials: strMap(value.socials, `${where}.socials`),
    sameAs: strList(value.sameAs, `${where}.sameAs`),
  };
}

function parseAuthors(value: Json | undefined): AuthorConfig[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) fail('"authors" must be a list.');
  return value.map((author, index) => parseAuthor(author, index));
}

function defaultMinimums(): FamilyMinimums {
  return { minWords: 600, minExamples: 3, uniqueDataRatio: 0.4 };
}

function parseMinimums(value: Json | undefined, where: string): FamilyMinimums {
  const fallback = defaultMinimums();
  if (value === undefined || value === null) return fallback;
  if (!isObj(value)) fail(`"${where}" must be an object.`);
  known(value, ["minWords", "minExamples", "uniqueDataRatio"], where);
  return {
    minWords: optNum(value.minWords, `${where}.minWords`, fallback.minWords),
    minExamples: optNum(value.minExamples, `${where}.minExamples`, fallback.minExamples),
    uniqueDataRatio: optNum(value.uniqueDataRatio, `${where}.uniqueDataRatio`, fallback.uniqueDataRatio),
  };
}

function parseFamily(value: Json | undefined, index: number): CustomFamily {
  const where = `families[${index}]`;
  if (!isObj(value)) fail(`${where} must be an object.`);
  known(value, ["name", "urlPattern", "template", "titleCompose", "descriptionCompose", "minimums"], where);
  const name = reqStr(value.name, `${where}.name`);
  if (!SLUG.test(name)) fail(`${where}.name must be lowercase-hyphen, got "${name}".`);
  return {
    name,
    urlPattern: reqStr(value.urlPattern, `${where}.urlPattern`),
    template: reqStr(value.template, `${where}.template`),
    titleCompose: reqStr(value.titleCompose, `${where}.titleCompose`),
    descriptionCompose: reqStr(value.descriptionCompose, `${where}.descriptionCompose`),
    minimums: parseMinimums(value.minimums, `${where}.minimums`),
  };
}

function parseFamilies(value: Json | undefined): CustomFamily[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) fail('"families" must be a list.');
  return value.map((family, index) => parseFamily(family, index));
}

const DIRECTORY_RESERVED = new Set(["page", "category", "author", "tag", "search", "feed", "assets", "covers", "examples", "compare", "comparison", "alternatives", "how-to", "glossary"]);

function directorySlug(value: Json | undefined, where: string): string {
  const slug = reqStr(value, where);
  if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(slug) || DIRECTORY_RESERVED.has(slug)) fail(`${where} must be a descriptive lowercase slug outside reserved routes.`);
  return slug;
}

function parseDirectoryLabels(value: Json | undefined, where: string): DirectoryLabels | undefined {
  if (value === undefined) return undefined;
  if (!isObj(value)) fail(`${where} must be an object.`);
  known(value, ["singular", "plural"], where);
  const singular = value.singular === undefined ? "listing" : reqStr(value.singular, `${where}.singular`);
  const plural = value.plural === undefined ? "listings" : reqStr(value.plural, `${where}.plural`);
  if ([singular, plural].some(label => !label.trim() || label.length > 80 || /[\r\n\t]/.test(label))) fail(`${where} values must be nonempty single-line labels of at most 80 characters.`);
  return { singular, plural };
}

function parseDirectories(value: Json | undefined, families: CustomFamily[]): DirectoryConfig[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) fail('"directories" must be a list.');
  const seen = new Set<string>();
  return value.map((entry, index) => {
    const where = `directories[${index}]`;
    if (!isObj(entry)) fail(`${where} must be an object.`);
    known(entry, ["family", "title", "description", "categories", "pageSize", "labels", "search", "searchProvider", "socialImage", "alphabetical", "facets", "collections", "indexing"], where);
    const family = directorySlug(entry.family, `${where}.family`);
    if (seen.has(family)) fail(`${where}.family duplicates "${family}".`);
    seen.add(family);
    const matches = families.filter(candidate => candidate.name === family);
    if (matches.length !== 1 || matches[0]?.urlPattern !== `${family}/{slug}` || matches[0]?.template !== "family-directory.html") fail(`${where}.family needs one matching family with urlPattern "${family}/{slug}" and template "family-directory.html".`);
    if (entry.pageSize !== undefined && (typeof entry.pageSize !== "number" || !Number.isFinite(entry.pageSize))) fail(`${where}.pageSize must be a finite number.`);
    const pageSize = optNum(entry.pageSize, `${where}.pageSize`, 24);
    if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 48) fail(`${where}.pageSize must be an integer from 1 to 48.`);
    if (entry.categories !== undefined && !Array.isArray(entry.categories)) fail(`${where}.categories must be a list.`);
    const categories = (entry.categories ?? []) as Json[];
    const categorySlugs = new Set<string>();
    const labels = parseDirectoryLabels(entry.labels, `${where}.labels`);
    if (entry.alphabetical !== undefined && typeof entry.alphabetical !== "boolean") fail(`${where}.alphabetical must be a boolean.`);
    const search = entry.search;
    if (search !== undefined && search !== "client" && search !== "off") fail(`${where}.search must be client or off.`);
    const searchProvider = entry.searchProvider;
    if (searchProvider !== undefined && searchProvider !== "json" && searchProvider !== "pagefind") fail(`${where}.searchProvider must be json or pagefind.`);
    const socialImage = entry.socialImage;
    if (socialImage !== undefined && socialImage !== "listing" && socialImage !== "directory") fail(`${where}.socialImage must be listing or directory.`);
    const facets = entry.facets === undefined ? undefined : parseDirectoryFacets(entry.facets, `${where}.facets`);
    const parsedCategories = categories.map((category, at) => {
      const field = `${where}.categories[${at}]`;
      if (!isObj(category)) fail(`${field} must be an object.`);
      known(category, ["slug", "name", "description"], field);
      const slug = directorySlug(category.slug, `${field}.slug`);
      if (categorySlugs.has(slug)) fail(`${field}.slug duplicates "${slug}".`);
      categorySlugs.add(slug);
      return { slug, name: reqStr(category.name, `${field}.name`), description: reqStr(category.description, `${field}.description`) };
    });
    const collections = entry.collections === undefined ? undefined : parseDirectoryCollections(entry.collections, facets ?? [], parsedCategories, `${where}.collections`);
    const indexing = entry.indexing === undefined ? undefined : parseDirectoryIndexing(entry.indexing, `${where}.indexing`);
    return {
      family,
      title: reqStr(entry.title, `${where}.title`),
      description: reqStr(entry.description, `${where}.description`),
      pageSize,
      ...(labels ? { labels } : {}),
      ...(search ? { search } : {}),
      ...(searchProvider ? { searchProvider } : {}),
      ...(socialImage ? { socialImage } : {}),
      ...(entry.alphabetical !== undefined ? { alphabetical: entry.alphabetical as boolean } : {}),
      ...(facets ? { facets } : {}),
      ...(collections ? { collections } : {}),
      ...(indexing ? { indexing } : {}),
      categories: parsedCategories,
    };
  });
}

function parseTemplates(value: Json | undefined): Record<string, FamilyMinimums> {
  if (value === undefined || value === null) return {};
  if (!isObj(value)) fail('"templates" must be an object.');
  const out: Record<string, FamilyMinimums> = {};
  for (const [name, minimums] of Object.entries(value)) {
    if (["__proto__", "constructor", "prototype"].includes(name)) fail("templates contains a forbidden prototype property.");
    out[name] = parseMinimums(minimums, `templates.${name}`);
  }
  return out;
}

function parseCta(value: Json | undefined): CtaConfig {
  if (value === undefined || value === null) return { title: "", body: "", linkLabel: "", linkHref: "" };
  if (!isObj(value)) fail('"cta" must be an object.');
  known(value, ["title", "body", "linkLabel", "linkHref"], "cta");
  return {
    title: optStr(value.title, "cta.title"),
    body: optStr(value.body, "cta.body"),
    linkLabel: optStr(value.linkLabel, "cta.linkLabel"),
    linkHref: optStr(value.linkHref, "cta.linkHref"),
  };
}

function parseOrigin(value: Json | undefined): string {
  const origin = reqStr(value, "origin");
  if (!/^https:\/\/[a-z0-9.-]+(:\d+)?$/.test(origin)) fail(`"origin" is an https origin with no path, got "${origin}".`);
  return origin;
}

function guardBasePath(value: string): void {
  if (value === "" || /^\/[a-z0-9/-]*$/.test(value)) return;
  fail(`"basePath" starts with "/" or is "", got "${value}".`);
}

function parseBasePath(value: Json | undefined): string {
  if (value === undefined || value === null) return "/blog";
  if (typeof value !== "string") fail('"basePath" must be a string.');
  guardBasePath(value);
  return value === "/" ? "" : value;
}

function parseAnalytics(value: Json | undefined): string {
  if (value === undefined || value === null) return "";
  if (!isObj(value)) fail('"analytics" must be an object.');
  known(value, ["snippet", "provider"], "analytics");

  optStr(value.provider, "analytics.provider");
  return optStr(value.snippet, "analytics.snippet");
}

function guardKnownKeys(raw: Obj): void {
  for (const key of Object.keys(raw)) {
    if (!KNOWN_TOP.has(key)) fail(`unknown key "${key}".`);
  }
}

function parseArticle(value: Json | undefined): NonNullable<BlogConfig["article"]> {
  if (value === undefined) return { contents: true, readingProgress: true, downloadPdf: true, listen: true, aiLinks: true, aiPrompt: "", infographicPosition: "mid-article" };
  if (!isObj(value)) fail('"article" must be an object.');
  for (const key of Object.keys(value)) if (!["contents", "readingProgress", "downloadPdf", "listen", "aiLinks", "aiPrompt", "infographic", "infographicPosition"].includes(key)) fail(`unknown key "article.${key}".`);
  if (value.contents !== undefined && typeof value.contents !== "boolean") fail('"article.contents" must be true or false.');
  if (value.readingProgress !== undefined && typeof value.readingProgress !== "boolean") fail('"article.readingProgress" must be true or false.');
  for (const key of ["downloadPdf", "listen", "aiLinks", "infographic"]) {
    if (value[key] !== undefined && typeof value[key] !== "boolean") fail(`"article.${key}" must be true or false.`);
  }
  if (value.aiPrompt !== undefined && (typeof value.aiPrompt !== "string" || value.aiPrompt.length > 2000)) fail('"article.aiPrompt" must be a string of at most 2000 characters.');
  const position = value.infographicPosition === undefined ? "mid-article" : value.infographicPosition;
  if (position !== "after-intro" && position !== "mid-article" && position !== "article-end") fail('"article.infographicPosition" must be after-intro, mid-article or article-end.');
  return { contents: value.contents === undefined ? true : value.contents as boolean, readingProgress: value.readingProgress !== false, downloadPdf: value.downloadPdf !== false, listen: value.listen !== false, aiLinks: value.aiLinks !== false, aiPrompt: typeof value.aiPrompt === "string" ? value.aiPrompt : "", ...(value.infographic !== undefined ? { infographic: value.infographic as boolean } : {}), infographicPosition: position };
}

function parseRobots(value: Json | undefined): RobotsConfig {
  if (value === undefined) return { maxImagePreview: "large" };
  if (!isObj(value)) fail('"robots" must be an object.');
  const allowed = new Set(["maxImagePreview", "maxSnippet", "maxVideoPreview"]);
  for (const key of Object.keys(value)) if (!allowed.has(key)) fail(`unknown key "robots.${key}".`);
  const image = value.maxImagePreview === undefined ? "large" : value.maxImagePreview;
  if (image !== "none" && image !== "standard" && image !== "large") fail('"robots.maxImagePreview" must be none, standard or large.');
  const result: RobotsConfig = { maxImagePreview: image };
  for (const key of ["maxSnippet", "maxVideoPreview"] as const) {
    const number = value[key];
    if (number === undefined) continue;
    if (typeof number !== "number" || !Number.isSafeInteger(number) || number < -1) fail(`"robots.${key}" must be -1 or a nonnegative safe integer.`);
    result[key] = number;
  }
  return result;
}

export function loadConfig(root: string): BlogConfig {
  let text: string, raw: Json;
  try { text = readFileSync(join(root, "blog.config.json"), "utf8"); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    throw new Error(`No blog.config.json in ${resolve(root)}. Pass --root <blog folder>, or create one with blogdawg init.`);
  }
  try { raw = JSON.parse(text); }
  catch (error) { throw new Error(`blog.config.json is not valid JSON: ${(error as Error).message}`); }
  if (!isObj(raw)) fail("must be a JSON object.");
  guardKnownKeys(raw);
  const siteName = reqStr(raw.siteName, "siteName");
  const nav = parseNav(raw.nav, siteName);
  const theme = parseTheme(raw.theme);
  const brand = parseBrand(raw.brand, theme);
  const families = parseFamilies(raw.families);
  return {
    article: parseArticle(raw.article),
    robots: parseRobots(raw.robots),
    theme,
    footerNote: optStr(raw.footerNote, "footerNote"),
    siteName,
    headline: optStrOr(raw.headline, "headline", `${siteName} blog`),
    provenance: optStr(raw.provenance, "provenance"),
    origin: parseOrigin(raw.origin),
    basePath: parseBasePath(raw.basePath),
    lang: optStrOr(raw.lang, "lang", "en"),
    trailingSlash: optBool(raw.trailingSlash, true),
    description: reqStr(raw.description, "description"),
    publisher: parsePublisher(raw.publisher, siteName),
    homeLabel: nav.homeLabel,
    homeUrl: nav.homeUrl,
    navLinks: nav.links,
    hostPaths: strList(raw.hostPaths, "hostPaths"),
    brand,
    home: parseHome(raw.home),
    hubs: parseHubs(raw.hubs, theme === "default" ? "" : brand.accent),
    authors: parseAuthors(raw.authors),
    families,
    directories: parseDirectories(raw.directories, families),
    cta: parseCta(raw.cta),
    verification: strMap(raw.verification, "verification"),
    analyticsSnippet: parseAnalytics(raw.analytics),
    templateMinimums: parseTemplates(raw.templates),
  };
}

function parseTheme(value: Json | undefined): BlogConfig["theme"] {
  if (value === undefined) return "default";
  if (value === "default" || value === "editorial" || value === "studio" || value === "guide" || value === "ledger") return value;
  return fail('"theme" must be editorial, studio, guide, ledger, or default.');
}
