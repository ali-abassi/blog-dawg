export interface NavLink {
  label: string;
  href: string;
}

export interface BrandTokens {
  accent: string;
  ink: string;
  paper: string;
  muted: string;
  hairline: string;
  wash: string;
  radius: number;
  fontDisplay: string;
  fontBody: string;
  fontMono: string;
  logo: string;
}

export interface HubConfig {
  key: string;
  name: string;
  heading: string;
  kind: string;
  blurb: string;
  published: boolean;
  accent: string;
  facts: { label: string; value: string }[];
  provenance: string;
  cover: string;
  examples: HubExample[];
  examplesHeading: string;
  link: HubLink | null;
}

export interface HubLink {
  label: string;
  href: string;
}

export interface HubExample {
  title: string;
  facts: string;
  link: string;
  image: string;
  linkLabel: string;
}

export interface HomeConfig {
  coverStrip: number;
}

export interface AuthorConfig {
  id: string;
  name: string;
  type?: "Person" | "Organization";
  role: string;
  avatar: string;
  bio: string;
  location: string;
  website: string;
  socials: Record<string, string>;
  sameAs: string[];
}

export interface FamilyMinimums {
  minWords: number;
  minExamples: number;
  uniqueDataRatio: number;
}

export interface CustomFamily {
  name: string;
  urlPattern: string;
  template: string;
  titleCompose: string;
  descriptionCompose: string;
  minimums: FamilyMinimums;
}

export interface DirectoryCategory {
  slug: string;
  name: string;
  description: string;
}

export type DirectoryKind = "resource" | "business" | "person" | "place" | "course";

export interface DirectoryLocation extends DataRecord {
  locality: string;
  label?: string;
  street?: string;
  region?: string;
  postalCode?: string;
  country?: string;
  mapUrl?: string;
  phone?: string;
}

export interface DirectoryLabels {
  singular: string;
  plural: string;
}

export interface DirectoryFacetValues { [key: string]: string[] }

export interface DirectoryFacet {
  key: string;
  label: string;
  type: "enum" | "multi";
  values: { slug: string; label: string }[];
}

export interface DirectoryFilters {
  category?: string;
  facets?: DirectoryFacetValues;
  location?: { country: string; region?: string; city?: string };
}

export interface DirectoryCollection {
  slug: string;
  title: string;
  description: string;
  intro: string;
  filters: DirectoryFilters;
  index?: boolean;
}

export interface DirectoryIndexing {
  root?: boolean;
  category?: boolean;
  letter?: boolean;
  collection?: boolean;
}

export interface DirectoryConfig {
  family: string;
  title: string;
  description: string;
  categories: DirectoryCategory[];
  pageSize: number;
  labels?: DirectoryLabels;
  search?: "client" | "off";
  searchProvider?: "json" | "pagefind";
  socialImage?: "listing" | "directory";
  alphabetical?: boolean;
  indexing?: DirectoryIndexing;
  facets?: DirectoryFacet[];
  collections?: DirectoryCollection[];
}

export interface PublisherConfig {
  type: string;
  name: string;
  logo: string;
  sameAs: string[];
}

export interface CtaConfig {
  title: string;
  body: string;
  linkLabel: string;
  linkHref: string;
}

export interface RobotsConfig {
  maxImagePreview: "none" | "standard" | "large";
  maxSnippet?: number;
  maxVideoPreview?: number;
}

export interface BlogConfig {
  article?: { contents: boolean; readingProgress?: boolean; downloadPdf?: boolean; listen?: boolean; aiLinks?: boolean; aiPrompt?: string; infographic?: boolean; infographicPosition: "after-intro" | "mid-article" | "article-end" };
  robots?: RobotsConfig;
  directories?: DirectoryConfig[];
  theme: "default" | "editorial" | "studio" | "guide" | "ledger";
  footerNote: string;
  siteName: string;
  headline: string;
  provenance: string;
  origin: string;
  basePath: string;
  lang: string;
  trailingSlash: boolean;
  description: string;
  publisher: PublisherConfig;
  homeLabel: string;
  homeUrl: string;
  navLinks: NavLink[];
  hostPaths: string[];
  brand: BrandTokens;
  home: HomeConfig;
  hubs: HubConfig[];
  authors: AuthorConfig[];
  families: CustomFamily[];
  cta: CtaConfig;
  verification: Record<string, string>;
  analyticsSnippet: string;
  templateMinimums: Record<string, FamilyMinimums>;
}

export interface FaqEntry {
  question: string;
  answer: string;
}

export interface Post {
  slug: string;
  title: string;
  description: string;
  date: string;
  updated: string;
  html: string;
  source: string;
  words: number;
  minutes: number;
  cluster: string;
  hubs: string[];
  template: string;
  tags: string[];
  authors: string[];
  faq: FaqEntry[];
  draft: boolean;
  noindex: boolean;
  featured: boolean;
  popular: boolean;
  canonicalUrl: string;
  cover: string;
  coverAlt: string;
  textCover: boolean;
  howMade: string;
  mtime: string;
}

export interface AuthorPage {
  id: string;
  name: string;
  role: string;
  avatar: string;
  bio: string;
  location: string;
  website: string;
  socials: Record<string, string>;
  sameAs: string[];
  html: string;
  posts: Post[];
}

export interface HubPageModel {
  key: string;
  name: string;
  heading: string;
  kind: string;
  path: string;
  blurb: string;
  accent: string;
  posts: Post[];
  rows: GeneratedRow[];
  familyName: string;
  facts: { label: string; value: string }[];
  provenance: string;
  cover: string;
  examples: HubExample[];
  examplesHeading: string;
  link: HubLink | null;
}

export type DataValue = string | string[] | DataRecord[] | DirectoryFacetValues;

export interface DataRecord {
  [key: string]: DataValue | undefined;
}

export interface GeneratedRow {
  family: string;
  slug: string;
  title: string;
  description: string;
  path: string;
  html: string;
  words: number;
  faq: FaqEntry[];
  hubs: string[];
  data: DataRecord;
  sources: string[];
  snapshot: string;
  draft: boolean;
  noindex: boolean;
}

export interface StaticPage {
  slug: string;
  title: string;
  description: string;
  html: string;
  words: number;
}

export interface GateIssue {
  code: string;
  message: string;
  path: string;
}

export interface GateReport {
  errors: GateIssue[];
  warnings: GateIssue[];
}

export interface JsonLd {
  readonly [key: string]: string | number | boolean | JsonLd | readonly JsonLdValue[];
}

export type JsonLdValue = string | number | boolean | JsonLd | readonly JsonLdValue[];

export type CheckStatus = "published" | "draft" | "queued";
