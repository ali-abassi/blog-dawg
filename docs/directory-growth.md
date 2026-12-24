# Directory growth, feeds and answer access

Blog Dawg's directory is a publishing format, not a source of demand or a ranking guarantee. Use it to answer a real selection question with specific, checked information: a Vancouver law-firm profile, a dental practice's services and locations, or an AI model's tested capabilities.

## What the template supplies

| Capability | Current behavior | Your responsibility |
| --- | --- | --- |
| Crawlable pages | Full static collection, category, pagination and detail HTML; browsing does not require JavaScript. | Publish a real useful selection and give the collection an internal link. |
| Stable URLs | One canonical URL per listing, with the configured mount and slash policy. | Keep slugs stable. Add host redirects when a public URL changes. |
| Search presentation | Specific titles/descriptions, canonical links, Open Graph/X tags and generated share images. | Write accurate summaries and inspect the real search result. |
| Discovery | XML sitemap index and shards include retained directory pages. Empty categories and draft/noindex entries are omitted. | Use the production origin and submit/check the sitemap in Search Console. |
| Structure | CollectionPage/ItemList and breadcrumbs; detail WebPage, plus LocalBusiness, Person or Place when the declared kind supports it. | Keep the visible facts and schema accurate. No ratings, credentials or opening-hours claims are inferred. |
| Answer access | Readable HTML, visible source links and checked dates; per-entry Markdown includes the authored body and structured facts. | Supply original evidence, explain limitations, and make the page answer a clear question. |
| Quality checks | CLI gates detect invalid data, broken links, duplicate/thin content, route collisions and important rendered metadata faults. | A passing check cannot establish accuracy, expertise or reader value. |
| Maintenance | Complete CLI reads/writes, whole-item replacement, import/export, drafts and removal. Rebuilds remove stale owned output. | Recheck changed facts and update dates only after reviewing the evidence. |
| Subscriptions | Per-directory RSS and Atom provide the latest 50 checked public listing summaries. | Offer the feed where repeat visitors can find it and verify it on the deployed origin. |

Blog articles retain their own article, author, infographic, PDF/listening and SEO checks. A directory does not turn a generic profile into an article review or transfer firsthand expertise to it.

## RSS and Atom

For a directory named `law-firms` mounted under `/blog`, the feeds are:

- `/blog/law-firms/feed.xml` — RSS 2.0
- `/blog/law-firms/atom.xml` — Atom

The site-wide blog feeds remain `/blog/feed.xml` and `/blog/atom.xml`. They serve articles; the directory feeds let a reader subscribe to one collection. Both feed formats use the site's mount-level `/blog/feed.xsl` preview stylesheet.

Directory feeds sort by the verified `snapshot` date, newest first, with stable canonical URLs as identifiers. Dates are not refreshed merely because a build ran. Drafts, noindex entries, invalid dates and future dates are excluded. A feed includes at most 50 entries, each with a bounded title and description, a category when supplied, the checked date and a link to the detail page. It does not export entire bodies, contact records or all directory data. An RSS reader's handling of updates to an existing identifier varies.

Feeds remain public when `search` is `off`. That setting removes convenient bulk search indexes; it is not a no-copy control. Public HTML, schema, per-entry Markdown, sitemaps and bounded feeds can still be read or copied. Apply Cloudflare request controls carefully and verify that wanted search crawlers and feed readers can still reach the site.

## A useful publishing loop

1. Define the reader and selection question. Pick categories that help someone choose; do not publish every city × service × category combination.
2. Gather each listing's primary sources. Write a specific body explaining its scope, practical fit and limitations. For a real review, add your own method and evidence.
3. Use the structured fields for facts: locations, services, pricing, contacts and official profiles. Leave unknown facts absent. A city-only location is preferable to an invented street address.
4. Link relevant editorial guides to the directory and individual listings. Use each listing's `related` field for genuinely helpful next steps. Category navigation and populated static letter pages provide predictable A–Z browsing; they do not justify empty letter or keyword pages.
5. Run `blogdawg check --root <site> --json`, repair actual failures, build, and review representative pages on desktop and mobile. Check the plain HTML and Markdown as well as the visual page.
6. After deployment, verify page/asset/feed responses, canonical URLs, robots policy, sitemap delivery and Cloudflare challenges. Review actual Search Console evidence using the documented `performance` commands.
7. Recheck source changes, repair broken destinations, and update the `snapshot` after verification. Remove or draft listings that no longer provide a useful supported answer, then rebuild.

The CLI strategy workflow helps organize article topics and evidence tasks; it does not automatically create researched directory data or perform live keyword research. See [content strategy](content-strategy.md), [directory commands and schema](directories.md), and [Cloudflare hosting](cloudflare.md).

## SEO and AEO boundaries

Useful visible text, accessible links, stable canonical URLs, current evidence and clear entity facts are the foundations. Google states that its AI search features do not require special AI markup or an AI-specific text file. RSS, Markdown and schema provide alternate ways to read and understand the publication; their presence does not establish indexing, recommendations or citations. [Google AI features guidance](https://developers.google.com/search/docs/appearance/ai-features)

Do not generate thin location pages, fabricated reviews or interchangeable descriptions to fill an index. Google's guidance emphasizes helpful content and original evidence for reviews, and its spam policies cover scaled content created primarily to manipulate rankings. [Helpful content](https://developers.google.com/search/docs/fundamentals/creating-helpful-content), [review guidance](https://developers.google.com/search/docs/specialty/ecommerce/write-high-quality-reviews), [spam policies](https://developers.google.com/search/docs/essentials/spam-policies)

A local green report proves the checks it names. It does not prove crawl delivery, Google's chosen canonical, rich-result eligibility, rankings, conversions or AI citation quality. Measure those on the deployed site. The optional “Ask ChatGPT/Claude” article links are reader utilities and do not submit a brand to an index or create a ranking signal.

## Scale controls

Listing pages contain at most the configured `pageSize` (1–48) entries. Search
loads its summary index on demand and reveals results in bounded batches.
`search: "off"` uses static categories, letters and pagination alone. A client
index still scales with the collection's total size; choose off mode or a
separately measured segmented search system for very large catalogs.

Sitemaps split before 45,000 URLs or 45 MiB of actual UTF-8 XML per file. The
sitemap index lists every shard; output ownership removes obsolete generated
shards on rebuild. A 45,001-URL integration check verifies the second shard.
The implementation uses conservative headroom below the protocol maximum.
[Google sitemap limits](https://developers.google.com/search/docs/crawling-indexing/sitemaps/build-sitemap)

Page, asset and build counts still matter: each listing produces HTML, Markdown
and a share image. Check the target Cloudflare plan's current asset limits and
measure a representative complete build before importing a very large dataset.
A local render benchmark is not a production capacity or traffic guarantee.

Run `directory audit <family> --stale-days 90 --json` as a maintenance queue,
then use the existing strategy and Search Console workflows to decide which
real queries deserve new guides, comparisons or researched categories.

## Segmented search and scale

Set `searchProvider: "pagefind"` on a searchable directory to enable a pinned,
managed full-text index, and install the search program it needs:
`npm install --save-dev pagefind@1.5.2` (56 MB, so it is not part of the default
install). The global `/search/` page searches retained articles
and opted-in listings. Directory pages restrict results to their family and
current category, letter or curated collection. Exact facets use OR within a
field and AND across fields; counts respect the other active selections.

Search code loads after the first query or filter selection. Only the visible
result records are fetched; “Show more” loads the next batch. No hosted search
service is needed. Build ownership protects unrelated files and removes stale
search output. `search: "off"` omits listings from both public search indexes;
HTML, Markdown, sitemap and bounded feeds remain public.

Use `scripts/benchmark-pagefind.mjs` to measure synthetic index generation at
100, 1,000 and 10,000 records. Pass `--check` to fail if index byte or file
count budgets regress or Pagefind reports an index error. Counts and bytes cover
the emitted search files and license, excluding the unused Pagefind UI bundles.
The synthetic check does not measure browser search latency.
`tests/page-weight.test.ts` gates uncompressed showcase HTML and shared CSS/JS
byte budgets; it excludes images, compression and external assets. Neither check
establishes production latency or Core Web Vitals.

Run `node scripts/benchmark-build.mjs --repeat 3` after building the CLI to
measure fresh builds and rebuilds at 100, 1,000 and 10,000 synthetic listings.
Pass `--search pagefind` to measure the complete build with segmented search;
compare it only against a baseline made with the same option.
It reports elapsed time, CLI-process peak RSS, generated pages, file count and
bytes, and writes a report in a temporary directory. Compare a later run with
`--baseline <report.json> --repeat 3`; it exits nonzero if a median time or
memory figure or maximum file count or output size rises by more than 20%.
Adjust that threshold with `--max-regression`. Comparisons require matching
fixture fingerprints and machine, CPU, platform, architecture and Node version.
Timings are sensitive to load and caches; process RSS excludes child processes,
and the fixture uses shared listing images. Listing search is disabled unless
`--search pagefind` is passed. These
measurements do not establish browser performance or production behavior.

Use `--phase check` instead of the default build phases to benchmark the full
CLI SEO check at those scales. The report includes elapsed time, peak CLI RSS,
JSON bytes, and the numbers of checks and summaries. Compare a check report to
a check baseline from the same fixture and machine; the comparison fails if
check or summary counts differ, or if time, memory, or JSON size exceeds the
regression threshold. Matching counts alone do not prove the checks are
semantically identical. This measures local processing, not search rankings
or browser performance.

Pagefind creates many small files, including a fragment per indexed page. Run
`cloudflare init --dry-run` against the actual output before deploying; the
capacity check counts search artifacts, Markdown, images and the rest of the
upload after `.assetsignore`. A “5,000 listings” claim alone says nothing about
whether a complete site fits the account's asset limit.

## Planning programmatic pages

Start with a reader decision and an evidence source, then generate only pages
that answer it. For example, an AI video tool profile can record supported
formats, pricing and tests; a curated alternatives page can explain the
tradeoffs between genuinely comparable tools; a Vancouver dentist profile can
show verified services and location. A city-by-service page needs a useful,
locally relevant selection. Swapping a city or product name into otherwise
identical copy is not enough. Google's [spam policies](https://developers.google.com/search/docs/essentials/spam-policies)
cover scaled content and doorway pages, regardless of how they are created.

The current directory CLI supplies drafts, dated sources, duplicate checks,
curated collections and an audit queue. It does not prove demand, verify facts,
conduct product tests, or create comparison pages from a trusted relationship
graph. Prioritize these potential improvements before bulk publication:

1. A CLI-readable opportunity inventory connecting actual query evidence,
   page intent, available data and ownership; keep pages without a clear
   answer or sufficient evidence as drafts.
2. Typed, dated source records and provenance for individual facts, with a
   review queue when sources change, go stale or contradict one another.
3. Explicit product-comparison, alternatives and location-selection templates
   with evidence, criteria, limitations, disclosure and links to related items;
   never fabricate tests, rankings or reviews.
4. A route planner showing candidate URLs, collisions, duplicates and the
   reasons to include or exclude each page before a bounded batch is written.
5. A post-launch report by page family, combining Search Console exports with
   local publication and audit status. Keep crawled, indexed, clicked and
   converted distinct, and compare cohorts over time; URL-level indexing data
   requires a suitable external source, not inference from a sitemap.

Use descriptive links and crawlable pagination to connect retained pages.
Avoid generating filter combinations indiscriminately; Google's [faceted
navigation guidance](https://developers.google.com/crawling/docs/faceted-navigation)
explains why these combinations can multiply crawler requests. Blocking a URL
in robots.txt prevents Google from seeing a `noindex` rule on that URL; consult
[Google's noindex guidance](https://developers.google.com/search/docs/crawling-indexing/block-indexing)
when retiring existing pages. Check real HTTP behavior on the target host.

For AI search, prioritize original, attributable information and visible text.
Google's [AI optimization guidance](https://developers.google.com/search/docs/fundamentals/ai-optimization-guide)
says its AI features use the same core Search foundations; no markup or
Markdown file guarantees inclusion. Review schema only when its claims are
visible and accurate, and follow [review markup rules](https://developers.google.com/search/docs/appearance/structured-data/review-snippet)
rather than generating ratings.
