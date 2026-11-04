import { expect, it } from "vitest";
import { headTags, titleWithSite } from "../src/core/head.js";
import {
  blogNode, blogPosting, breadcrumbList, collectionPage, organizationNode, personNode, profilePage, webPage,
} from "../src/core/schema.js";
import { makeConfig, makePost } from "./helpers.js";

const IMAGE = { url: "https://demo.test/blog/og/post-hello.png", alt: "Hello world", width: 1200, height: 630 };

it("preserves authored titles and builds a complete indexable head", () => {
  expect(titleWithSite("Short", "Demo")).toBe("Short | Demo");
  expect(titleWithSite("A very long page title that would overflow sixty characters total", "Demo")).toBe("A very long page title that would overflow sixty characters total");
  const head = headTags(makeConfig(), {
    title: "Hello world | Demo", description: "A first post.", canonical: "https://demo.test/blog/hello/",
    type: "article", published: "2026-01-02", modified: "2026-01-03", image: IMAGE,
    jsonLd: [], noindex: false, paged: false, iconHref: "/blog/logo.svg", cssHref: "/blog/blog.css", markdownHref: "",
  });
  expect(head).toContain('<link rel="canonical" href="https://demo.test/blog/hello/">');
  expect(head).toContain('name="robots" content="index, follow, max-image-preview:large"');
  expect(head).toContain('property="og:type" content="article"');
  expect(head).toContain('property="article:published_time" content="2026-01-02"');
  expect(head).toContain('name="twitter:card" content="summary_large_image"');
  expect(head).toContain('type="application/rss+xml"');
  expect(head).toContain('type="application/atom+xml"');
  expect(head.match(/og:type/g)).toHaveLength(1);
});

it("noindexes drafts and skips schema on paged archives", () => {
  const config = makeConfig();
  const draft = headTags(config, {
    title: "D", description: "D", canonical: "https://demo.test/blog/d/", type: "website",
    published: "", modified: "", image: IMAGE, jsonLd: [webPage(config, "D", "D", "https://demo.test/blog/d/")],
    noindex: true, paged: false, iconHref: "", cssHref: "/blog/blog.css", markdownHref: "",
  });
  expect(draft).toContain('content="noindex, nofollow"');
  expect(draft).not.toContain("canonical");
  const paged = headTags(config, {
    title: "L", description: "L", canonical: "https://demo.test/blog/page/2/", type: "website",
    published: "", modified: "", image: IMAGE, jsonLd: [webPage(config, "L", "L", "https://demo.test/blog/")],
    noindex: false, paged: true, iconHref: "", cssHref: "/blog/blog.css", markdownHref: "",
  });
  expect(paged).toContain('<link rel="canonical" href="https://demo.test/blog/page/2/">');
  expect(paged).not.toContain("application/ld+json");
});

it("shapes BlogPosting, breadcrumbs, collections, profiles, and org nodes", () => {
  const config = makeConfig();
  const post = makePost();
  const article = blogPosting(config, post, "https://demo.test/blog/hello/", IMAGE.url);
  expect(article["@type"]).toBe("BlogPosting");
  expect(article["headline"]).toBe("Hello world");
  expect(article["mainEntityOfPage"]).toBe("https://demo.test/blog/hello/");
  expect(article["author"]).toHaveLength(1);
  const crumbs = breadcrumbList([{ name: "Blog", path: "https://demo.test/blog/" }, { name: "Hello", path: null }]);
  expect(crumbs["@type"]).toBe("BreadcrumbList");
  const collection = collectionPage(config, "News category", "https://demo.test/blog/category/news/", [{ title: "T", url: "https://demo.test/blog/t/" }]);
  expect(collection["@type"]).toBe("CollectionPage");
  expect(profilePage(config, "ann")["@type"]).toBe("ProfilePage");
  expect(organizationNode(config)["@type"]).toBe("Organization");
  expect(personNode(config, "ann")["name"]).toBe("Ann");
  expect(blogNode(config, "https://demo.test/blog/", [])["@type"]).toBe("Blog");
});
