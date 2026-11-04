# Check the site you actually serve

```sh
blogdawg seo inspect --root blog --url https://your-publication.example --json
blogdawg seo inspect --root blog --url http://localhost:4177 --limit 8
```

This is a read-only HTTP diagnostic. It first requires local publication checks to pass, then samples delivered HTML, canonicals, index directives, root robots.txt, sitemap membership and a deliberately nonexistent URL. It makes no content changes, account calls or indexing submissions. `--url` is an HTTP(S) origin, without path, credentials, query or fragment; it defaults to the configured origin. The configured base path is added automatically. A preview can retain the configured production canonicals.

`--limit` selects 1–20 page samples (default 8). The sample prioritizes different page types and an intentional noindex utility when present. `--timeout` is 100–30,000 milliseconds per request chain (default 8,000). Up to eight sitemap documents, 2 MiB per response and five redirect hops are inspected. Redirects outside the selected/configured origin are reported without following. Results include observation time, requests, checks and limits; failures exit 1, usage errors exit 2.

The robots result interprets fetched rules for named search crawlers. It does **not** impersonate or verify a real Googlebot/OpenAI/Claude request. A missing robots.txt alone is a warning; HTTP errors, blocked sampled indexable pages, unexpected noindex headers, incorrect canonicals, sitemap conflicts and success responses for missing routes require attention. A sitemap containing more than eight documents leaves unvisited membership unknown.

Sampled page requests run in batches of at most four; checks stay in sample order. Robots matching includes final URL queries. A page delivered from another origin leaves its robots policy unknown. Sitemap comments and unrelated nested locations do not count; CDATA locations retain their literal text. Unsupported XML constructs and incomplete sitemap coverage leave absent membership unknown.

This command does not prove indexing, rankings, AI citations, conversions, or field Core Web Vitals. Record actual crawler logs and dated Search Console/URL Inspection evidence separately. Keep the owner's Search Console AI inclusion choice separate from robots and training controls. Use `blogdawg ai-performance` for impressions-only AI report exports; those impressions are already part of Web totals.

See [Google crawler guidance](https://developers.google.com/search/docs/crawling-indexing/robots/intro), [URL Inspection API limits](https://developers.google.com/webmaster-tools/v1/urlInspection.index/inspect) and [Core Web Vitals](https://developers.google.com/search/docs/appearance/core-web-vitals).
