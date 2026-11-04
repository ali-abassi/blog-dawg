// Shared test fixtures: a minimal valid config and post factory.
import type { BlogConfig, Post } from "../src/core/types.js";

export function makeConfig(): BlogConfig {
  return {
    siteName: "Demo",
    headline: "Demo blog",
    provenance: "",
    origin: "https://demo.test",
    basePath: "/blog",
    lang: "en",
    trailingSlash: true,
    description: "A demo blog for tests.",
    publisher: { type: "Organization", name: "Demo", logo: "/blog/logo.png", sameAs: ["https://x.com/demo"] },
    homeLabel: "Demo",
    homeUrl: "/",
    navLinks: [],
    hostPaths: [],
    brand: {
      accent: "#0071e3", ink: "#1d1d1f", paper: "#ffffff", muted: "#6e6e73",
      hairline: "#e2e2e6", wash: "#f5f5f7", radius: 10,
      fontDisplay: "system-ui, sans-serif", fontBody: "system-ui, sans-serif",
      fontMono: "ui-monospace, monospace", logo: "/blog/logo.svg",
    },
    hubs: [{ key: "category/news", name: "News", kind: "category", blurb: "News blurbs that stay under the limit.", published: true, facts: [], provenance: "", cover: "", examples: [] }],
    authors: [{ id: "ann", name: "Ann", role: "Writer", avatar: "/blog/ann.png", bio: "Ann writes.", location: "", website: "", socials: {}, sameAs: [] }],
    families: [],
    cta: { title: "", body: "", linkLabel: "", linkHref: "" },
    verification: {},
    analyticsSnippet: "",
    templateMinimums: {},
  };
}

export function makePost(overrides: Partial<Post> = {}): Post {
  return {
    slug: "hello",
    title: "Hello world",
    description: "A first post that says hello to the world properly.",
    date: "2026-01-02",
    updated: "2026-01-03",
    html: "<p>Hello world, this is a test post body.</p>",
    source: "Hello world, this is a test post body.",
    words: 8,
    minutes: 1,
    cluster: "guides",
    hubs: ["category/news"],
    template: "essay",
    tags: [],
    authors: ["ann"],
    faq: [],
    draft: false,
    noindex: false,
    featured: false,
    popular: false,
    canonicalUrl: "",
    cover: "",
    coverAlt: "",
    textCover: false,
    howMade: "",
    mtime: "2026-01-03",
    ...overrides,
  };
}
