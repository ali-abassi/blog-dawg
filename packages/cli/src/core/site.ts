import { loadDirectory } from "./directory-data.js";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { escapeAttr, escapeHtml } from "./util.js";
import { loadConfig } from "./config.js";
import { fileMtime, loadAuthorPages, loadDataset, loadPosts, loadStaticPages } from "./content.js";
import { familyByName, familyTemplate, renderRow, resolveFamilies, toGeneratedRow, type FamilyDef } from "./family.js";
import type { AuthorPage, BlogConfig, GeneratedRow, HubPageModel, Post, StaticPage } from "./types.js";

export interface Site {
  root: string;
  themeDir: string;
  config: BlogConfig;
  posts: Post[];
  authors: AuthorPage[];
  pages: StaticPage[];
  families: FamilyDef[];
  rows: GeneratedRow[];
  hubs: HubPageModel[];
  ctaHtml: string;
}

export function themeDir(): string {
  return join(fileURLToPath(new URL(".", import.meta.url)), "..", "themes", "default");
}

export function renderCta(config: BlogConfig): string {
  if (config.cta.title === "") return "";
  const link = config.cta.linkHref === "" || config.cta.linkLabel === ""
    ? ""
    : `<a class="bk-button" href="${escapeAttr(config.cta.linkHref)}">${escapeHtml(config.cta.linkLabel)}</a>`;
  return `<div class="bk-cta"><div><h2>${escapeHtml(config.cta.title)}</h2><p>${escapeHtml(config.cta.body)}</p></div>${link}</div>`;
}

function datasetMtime(path: string): string {
  return fileMtime(path);
}

function generatedFiles(root: string, family: string): string[] {
  const dir = join(root, "content", "generated", family);
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((name) => name.endsWith(".json")).map((name) => join(dir, name));
}

function familyFiles(root: string, family: FamilyDef): string[] {
  const datasets = [`content/data/${family.name}.json`, `content/data/${family.name}.csv`]
    .map((rel) => join(root, rel))
    .filter((path) => existsSync(path));
  return [...datasets, ...generatedFiles(root, family.name)];
}

function oneFamilyRows(family: FamilyDef, files: string[], template: string): GeneratedRow[] {
  const rows: GeneratedRow[] = [];
  for (const path of files) {
    const snapshot = datasetMtime(path);
    for (const row of loadDataset(path)) {
      rows.push(toGeneratedRow(family, row, renderRow(family, row, template, snapshot), snapshot));
    }
  }
  return rows;
}

function loadFamilyRows(root: string, themePath: string, families: FamilyDef[], config: BlogConfig): GeneratedRow[] {
  const rows: GeneratedRow[] = [];
  for (const family of families) {
    if (config.directories?.some(directory => directory.family === family.name)) {
      const entries = loadDirectory(root, config, family.name).entries;
      const template = entries.length ? familyTemplate(themePath, root, family) : "";
      for (const row of entries) {
        const snapshot = typeof row.snapshot === "string" ? row.snapshot : "";
        rows.push(toGeneratedRow(family, row, renderRow(family, row, template, snapshot), snapshot));
      }
      continue;
    }
    const files = familyFiles(root, family);
    const template = files.length === 0 ? "" : familyTemplate(themePath, root, family);
    rows.push(...oneFamilyRows(family, files, template));
  }
  return rows;
}

function buildHubs(config: BlogConfig, posts: Post[], rows: GeneratedRow[]): HubPageModel[] {
  return config.hubs.map((hub) => {
    const hubPosts = posts.filter((post) => post.hubs.includes(hub.key) || post.cluster === hub.key);
    const hubRows = rows.filter((row) => row.hubs.includes(hub.key));
    return { key: hub.key, name: hub.name, heading: hub.heading, kind: hub.kind, path: hub.key, blurb: hub.blurb, accent: hub.accent, posts: hubPosts, rows: hubRows, familyName: "", facts: hub.facts, provenance: hub.provenance, cover: hub.cover, examples: hub.examples, examplesHeading: hub.examplesHeading, link: hub.link };
  });
}

export function loadSite(root: string): Site {
  const config = loadConfig(root);
  const ctaHtml = renderCta(config);
  const themePath = themeDir();
  const posts = loadPosts(root, ctaHtml).sort((a, b) => b.date.localeCompare(a.date) || a.title.localeCompare(b.title));
  const families = resolveFamilies(config);
  const rows = loadFamilyRows(root, themePath, families, config);
  const authors = loadAuthorPages(root, config, posts, ctaHtml);
  return {
    root,
    themeDir: themePath,
    config,
    posts,
    authors,
    pages: loadStaticPages(root, ctaHtml),
    families,
    rows,
    hubs: buildHubs(config, posts, rows),
    ctaHtml,
  };
}

export function publishedPosts(site: Site): Post[] {
  return site.posts.filter((post) => !post.draft && !post.noindex);
}

export function publishedRows(site: Site): GeneratedRow[] {
  return site.rows.filter((row) => !row.draft && !row.noindex);
}

export function publishedHubs(site: Site): HubPageModel[] {
  const flags = new Map(site.config.hubs.map((hub) => [hub.key, hub.published]));
  return site.hubs.filter((hub) => flags.get(hub.key) === true);
}

export function familyOf(site: Site, name: string): FamilyDef {
  return familyByName(site.families, name);
}
