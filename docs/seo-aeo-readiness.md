# SEO and answer access readiness

Reviewed 2026-10-24 against the current source and the primary documentation below. This is a local template audit, not evidence of deployment, indexing, AI citations or ranking gains. Example `.example` origins are placeholders and cannot establish crawlability.

## Concrete gaps and changes

1. **A metadata-complete template could omit the article.** The new `Readable article text` publishing check requires static prose in the actual reading region. Header text, infographic labels, hidden/inert markup, prompt textareas and `.bk-article-tools` do not satisfy it. A summary button, playback JSON or PDF cannot replace the HTML article. There is no AEO word minimum.
2. **Source-link presence was overstated.** Source checks now inspect named external HTTP(S) anchors in accessible authored content. Comments, script/template examples, hidden links, misleading attribute text and same-origin links cannot earn a pass. Link presence does not verify the destination or support for a claim. Original observations may need a reproducible method instead of an external citation.
3. **Snippet boundaries and authorship needed reader-level checks.** A new check detects prose wholly covered by supported `data-nosnippet` containers, including inherited boundaries and boolean values such as `false`. Another checks named author links and retained local profile pages. Schema author identity accepts an absolute `url` or `sameAs` alternative. None of these establish expertise or identity authenticity.
4. **HTML examples could masquerade as metadata.** Canonicals must occur in the actual head. Commented links, JSON examples inside script text and inert template fragments are ignored by the metadata inspector. Existing critical noindex/schema/head checks remain in force.

`blogdawg check --root <blog> --json` includes these checks with actionable messages. `Readable article text` is a red publishing failure. Missing opening paragraphs, wholly excluded snippet text and missing visible profile links are amber review items. An opening paragraph produces an **unknown**, with its excerpt, because code cannot establish whether it answers the reader's question. A self-canonical green measures configuration only; another preferred URL is amber context rather than an automatic error.

The inspector handles static HTML attributes and structure, not browser layout, arbitrary CSS or JavaScript. It does not certify that every sentence survived a custom template. Review the rendered page at the actual target widths.

## Current source checklist

| Primary guidance | Consequence for Blog Dawg |
| --- | --- |
| [Google AI features](https://developers.google.com/search/docs/appearance/ai-features) | Ordinary Search eligibility and useful text apply. No special AI schema or AI text file is required. Snippet controls matter; inclusion remains uncertain. |
| [Google technical requirements](https://developers.google.com/search/docs/essentials/technical) | Verify public HTTP success, crawler access and indexable content on the deployed origin. A local build cannot prove these. |
| [Google people-first content](https://developers.google.com/search/docs/fundamentals/creating-helpful-content) | Review the actual answer, original contribution, evidence, accurate authorship and limitations. Content recommendations are not mechanical ranking rules. |
| [Google Article author identity](https://developers.google.com/search/docs/appearance/structured-data/article) | Accurate author names plus identifying `url` or `sameAs` can disambiguate authors. Existing author settings already support these fields. |
| [Google snippet controls](https://developers.google.com/search/docs/crawling-indexing/robots-meta-tag) | Inspect robots directives and `data-nosnippet` on `div`, `span` and `section`. Any value makes that attribute active. HTTP headers need separate verification. |
| [OpenAI crawler documentation](https://developers.openai.com/api/docs/bots) | `OAI-SearchBot` controls automatic ChatGPT search access; `GPTBot` concerns training. `ChatGPT-User` is user initiated, and robots rules may not apply. These are separate choices. |
| [Anthropic crawler documentation](https://support.claude.com/en/articles/8896518-does-anthropic-crawl-data-from-the-web-and-how-can-site-owners-block-the-crawler) | `Claude-SearchBot` supports search and `Claude-User` user-directed retrieval. `ClaudeBot` concerns training. Review each intended policy separately. |

Answer-first openings, descriptive headings, worked examples, visible source links and useful visuals are editorial practices to evaluate for the reader. Their presence is not proof of accuracy or answer-engine preference. ChatGPT/Claude query links are optional reading utilities; they do not submit the site to an index or guarantee that a provider retrieves the URL, follows the prompt or cites the article correctly.

## Hosting and robots guidance

Keep the site's existing root `robots.txt` policy; do not overwrite a host-wide policy from a blog subdirectory. The published sitemap should use the real origin, for example `Sitemap: https://publication.example/blog/sitemap.xml` (illustrative only). Decide search access independently from training permissions. Do not automatically allow every bot or block training on the owner's behalf. Google's Search AI features use Googlebot access; Google-Extended is a separate control for other uses, not a replacement for that policy.

Check the deployed root robots file, article and image URLs, redirects, response headers, authentication, CDN/WAF challenges and actual retrieval. Validate provider requests using their current official verification instructions rather than trusting a spoofable user-agent string. The local report deliberately leaves AI crawler delivery and citation/answer quality unknown.

### PDF duplicates

For an equivalent generated PDF, configure its HTTP response with the owner's preferred article canonical, using `post.canonicalUrl` when set and the constructed article URL otherwise. [Google supports canonical response headers for non-HTML documents such as PDFs.](https://developers.google.com/search/docs/crawling-indexing/consolidate-duplicate-urls)

```http
HTTP/1.1 200 OK
Content-Type: application/pdf
Link: <https://publication.example/blog/article/>; rel="canonical"
```

This is an illustrative per-file mapping for `/downloads/*.pdf`, not a host configuration ready to apply. Do not blanket-disallow PDFs in robots.txt: the crawler needs access to receive the canonical header. A preview server header proves local behavior only. The production host must apply and verify the same mapping. Canonical hints do not guarantee Google's selected canonical.

### Markdown access across the publication

Every retained content page has a Markdown alternate: articles, generated
listings, the blog home, topic hubs, tags, authors, static pages, directory
collections, categories, A–Z pages and pagination. Existing article and listing
twins keep their URLs and source format. Other page exports follow the rendered
main content, preserving headings, links, lists, tables, code and descriptive
images while omitting the site shell, ads, lead forms, scripts and hidden
controls. They do not invent source citations or verification dates.

The home is `<basePath>/index.md`; other paths lose their trailing slash and gain
`.md`, such as `/blog/author/ann.md` or `/blog/tools/page/2.md`. This mapping stays
the same under both trailing-slash settings. HTML heads advertise an absolute
`rel="alternate"` link with `type="text/markdown"`. Filename collisions,
including a home export conflicting with an article named `index`, fail before
writing. Renaming or omitting a page removes its previous owned Markdown on the
next successful build.

The search utility also has a Markdown export containing its heading and
JavaScript-free browse fallback. Its frontmatter retains `noindex: true`; it
does not claim to contain interactive search results. Frontmatter is descriptive
metadata, not an HTTP crawler directive. Serve Markdown as `text/markdown`, and
apply the chosen HTTP `X-Robots-Tag` and canonical `Link` headers at the host.
Markdown is intentionally public content: search-off settings and request limits
do not make these files confidential. The alternate format improves portability
and agent access, but does not establish indexing, citations or ranking gains.

## Integration responsibilities and remaining unknowns

- UI/settings: keep authored prose in `.bk-body`; retain `.bk-article-tools` for utility controls. Place prompts in textarea/script data rather than additional apparent article paragraphs. Query links should use the preferred canonical and clear utility wording. Do not claim that a localhost, preview or `.example` URL is accessible to a remote AI service.
- PDF/hosting: emit the article as a complete primary HTML reading surface and make PDF canonical mappings available to the deployer. The hosting provider is not established here, so no production header configuration was changed by this audit.
- Identity: reuse existing author `sameAs`/profile controls; verify the real person or organization and their claims. A profile URL is not an identity verification service.
- Human/live review: confirm content completeness, evidence accuracy, truthful dates, accessible rendered controls, real HTTP delivery, snippet policy, deployed canonical agreement, provider retrieval and actual answer/citation quality. The audit introduces no new AEO schema, universal CTR target, keyword-density rule or ranking promise.

## Local verification

The focused SEO/AEO, existing SEO audit/infographic, build and build-fixpoint suite passed **28 tests in five files**, after compiling the CLI. The actual compiled CLI check against `examples/showcase-blog` retained **nine pages with zero errors**. Its three articles passed the static prose/snippet/profile checks; opening-answer quality, live AI crawler access and citations remained unknown. The new CLI regression confirms that a custom template containing only metadata and utility copies is rejected. No live provider query or production-host verification was performed by this audit.

## Inspect delivery and use current AI reports

Run `blogdawg seo inspect --root blog --url https://your-domain.com` for a bounded
HTTP diagnostic of delivered canonicals, robots, sitemaps and missing-page status.
See [inspection limits](seo-inspect.md). Local checks and HTTP 200 do not prove indexing.

Use `blogdawg ai-performance --root blog --file ai-pages.csv --dimension page`
for impressions-only Google AI Search exports. Keep these separate from ordinary
click/CTR/position reports; AI impressions are already included in Web totals.
See [AI reporting](ai-performance.md). Check the owner's [Search Console inclusion
control](https://support.google.com/webmasters/answer/16908024) deliberately.

An infographic is optional when it adds no useful information:
`blogdawg config set site article.infographic false --root blog`.
The default remains enabled. Disabling removes its automatic HTML, checks and
exports on rebuild; authored source specifications are preserved. This is an
editorial choice, not an SEO score. Useful FAQs remain useful to readers, but
Google's [documentation changelog](https://developers.google.com/search/updates)
records the end of FAQ rich results on May 7, 2026.
