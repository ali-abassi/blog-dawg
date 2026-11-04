import { absoluteUrl, pageUrl } from "./urls.js";
import { escapeJsonLd } from "./util.js";
import type { BlogConfig, JsonLd, Post } from "./types.js";

export function jsonLdTag(data: JsonLd): string {
  return `<script type="application/ld+json">${escapeJsonLd(JSON.stringify({ "@context": "https://schema.org", ...data }))}</script>`;
}

function trim(schema: Record<string, string | number | JsonLd | readonly (string | number | JsonLd)[] | null | undefined>): JsonLd {
  const out: Record<string, string | number | JsonLd | readonly (string | number | JsonLd)[]> = {};
  for (const [key, value] of Object.entries(schema)) {
    if (value !== null && value !== undefined) out[key] = value;
  }
  return out as JsonLd;
}

export function organizationNode(config: BlogConfig): JsonLd {
  return trim({
    "@type": "Organization",
    name: config.publisher.name,
    url: `${config.origin}/`,
    logo: config.publisher.logo === "" ? null : absoluteUrl(config, config.publisher.logo),
    sameAs: config.publisher.sameAs.length === 0 ? null : config.publisher.sameAs,
  });
}

function orNull(value: string): string | null {
  return value === "" ? null : value;
}

export function personNode(config: BlogConfig, authorId: string): JsonLd {
  const author = config.authors.find((entry) => entry.id === authorId);
  if (!author) return trim({ "@type": "Person", name: authorId });
  return trim({
    "@type": author.type ?? "Person",
    name: author.name,
    url: pageUrl(config, `author/${author.id}`),
    image: author.avatar === "" ? null : absoluteUrl(config, author.avatar),
    jobTitle: author.type === "Organization" ? null : orNull(author.role),
    description: orNull(author.bio),
    sameAs: author.sameAs.length === 0 ? null : author.sameAs,
  });
}

export function blogPosting(config: BlogConfig, post: Post, url: string, image: string): JsonLd {
  return trim({
    "@type": "BlogPosting",
    headline: post.title,
    description: post.description,
    image: absoluteUrl(config, image),
    datePublished: post.date,
    dateModified: post.updated,
    wordCount: post.words,
    inLanguage: config.lang,
    url,
    mainEntityOfPage: url,
    author: post.authors.map((id) => personNode(config, id)),
    publisher: organizationNode(config),
    keywords: post.tags.length === 0 ? null : post.tags.join(", "),
  });
}

export function breadcrumbList(trail: { name: string; path: string | null }[]): JsonLd {
  return {
    "@type": "BreadcrumbList",
    itemListElement: trail.map((crumb, index) => trim({
      "@type": "ListItem",
      position: index + 1,
      name: crumb.name,
      item: crumb.path,
    })),
  };
}

export function collectionPage(_config: BlogConfig, name: string, url: string, posts: { title: string; url: string }[]): JsonLd {
  return trim({
    "@type": "CollectionPage",
    name,
    url,
    mainEntity: {
      "@type": "ItemList",
      itemListElement: posts.map((post, index) => trim({ "@type": "ListItem", position: index + 1, name: post.title, url: post.url })),
    },
  });
}

export function blogNode(config: BlogConfig, url: string, posts: { title: string; url: string; date: string }[]): JsonLd {
  return {
    "@type": "Blog",
    name: `${config.siteName} blog`,
    url,
    publisher: organizationNode(config),
    blogPost: posts.map((post) => trim({ "@type": "BlogPosting", headline: post.title, url: post.url, datePublished: post.date })),
  };
}

export function profilePage(config: BlogConfig, authorId: string): JsonLd {
  return trim({
    "@type": "ProfilePage",
    mainEntity: personNode(config, authorId),
  });
}

export function webPage(config: BlogConfig, title: string, description: string, url: string): JsonLd {
  return {
    "@type": "WebPage",
    name: title,
    description,
    url,
    isPartOf: trim({ "@type": "Blog", name: `${config.siteName} blog`, url: `${config.origin}${config.basePath}/` }),
  };
}
