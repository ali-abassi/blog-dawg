# Protect bulk access and keep public reading usable

Blog Dawg 0.8 preserves public HTML, canonical links, sitemaps and individual
Markdown. It removes redundant bulk exports and can generate a Cloudflare Worker
that throttles requests before static assets are served. Public pages remain
copyable, including by slow or distributed clients. Confidential content needs
authentication and must stay out of a public build.

## Prepare a protected deployment

Use Pagefind for directory search, or turn directory search off. Pagefind keeps
search usable without a single complete directory JSON response; its fragments are
still downloadable public data. Update each directory that currently uses JSON:

```sh
npm install --save-dev pagefind@1.5.2
blogdawg config set site 'directories[0].searchProvider' '"pagefind"' --root ./blog
blogdawg build --root ./blog --out ./dist
blogdawg cloudflare init --root ./blog --out ./dist --name my-blog --protect-content --dry-run --json
blogdawg cloudflare init --root ./blog --out ./dist --name my-blog --protect-content
```

Review the generated validation, local-preview and deploy command arrays. Existing
application Workers remain owner-controlled: initialization refuses unrelated or
edited files. Later initialization must retain `--protect-content`, preventing
accidental removal. Assets-only initialization remains available for a fresh target.

The configuration enables `assets.run_worker_first: true`, binds `ASSETS`, and adds
native rate-limit bindings. Cache hits, HTML/Markdown aliases, HEAD, conditional and
range requests pass through the guard. All requests invoke the Worker, including
media/styles: review account usage and billing. Other origins and old deployments
do not inherit protection.

Defaults are 180 requests per minute per client IP, plus a 60-per-minute budget for
shared search assets, Pagefind, feeds and sitemaps. Override with
`--requests-per-minute` and `--bulk-per-minute`. These are starting thresholds;
Cloudflare counters are approximate per location. Shared networks may be affected;
rotating IPs can evade limits. Tune against real traffic and HTTP 429s. Binding
namespaces derive from origin, Worker name and budget; review account namespace use.

The guard uses Cloudflare's `CF-Connecting-IP`, never `X-Forwarded-For`, User-Agent
or a client verification header. Trusted edge `botManagement.verifiedBot` metadata
can exempt known crawlers from the ordinary budget; bulk access stays bounded. That
signal depends on account capabilities. Without it, LLMs/search bots receive the
ordinary budget and can still read normally. A different bot name gives no bypass.

Excess requests return 429 with `Retry-After: 60` and `Cache-Control: no-store`.
Missing identity or limiter bindings fail closed with 503. Private paths are denied
and nested encodings rejected. No CAPTCHA, JavaScript challenge, login, training
policy change or blanket AI-crawler block is added. Existing restrictive security
headers are preserved; a limited CSP adds base/object/frame restrictions.

**Generation does not deploy or activate protection.** Validate with current
Wrangler, deploy to the intended publication, then verify actual responses. The
older `--protect-directories` option remains a disabled WAF proposal, not an enabled
rule or substitute for the runtime guard.

## LLM discovery and export boundaries

Every build emits `<basePath>/llms.txt`: retained navigation, selected public
articles, canonical/individual Markdown links and a sitemap pointer. It contains no
full article text or all-listing export. HTML heads link to it; the protected Worker
adds an HTTP discovery link. This is a navigation aid, not an indexing/citation
guarantee. Site-wide robots policy remains owner-controlled and is not security.

Individual HTML and Markdown expose the intended public material. Markdown stays
fetchable with Cloudflare noindex headers; HTML remains canonical. RSS/Atom provide
summaries and links for at most 50 recent articles. Directory feeds retain bounded
summaries. Pagefind listings are omitted from redundant shared `search.json` while
on-site search remains available.

## Private-file safeguards and migration

Builds reject static symlinks, multi-linked files and known private names such as
`.env*`, `.dev.vars*`, `.git`, `.blogdawg` (and the pre-0.12 `.blogdawg`), `.wrangler`, `node_modules` and Wrangler configuration.
Use ordinary copies of intentional public assets. Copying uses no-follow
descriptors, file-identity checks and bounded chunks. This does not protect against
an adversarial process replacing directory ancestors concurrently, or detect every
secret stored under an innocent name.

Use a clean build output after upgrading; review prior deployments for files copied
through aliases. Keep credentials, leads and editorial receipts outside public
inputs. Local lead collection remains preview-only; static hosting does not supply
production form storage or delivery.

## Evidence

Local tests cover private aliases, ownership, spoofed headers, request variants,
fail-closed behavior and bounded discovery. Wrangler 4.156.2 schema validation,
deploy dry-run and local workerd were exercised: HTML, Markdown and discovery
returned 200; a bounded burst hit its configured limit and returned 429. Local
evidence does not prove production enforcement, real crawler identity or rankings.

- [Workers rate limits and accuracy](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/)
- [Worker before assets](https://developers.cloudflare.com/workers/static-assets/routing/worker-script/)
- [Bot Management signals](https://developers.cloudflare.com/bots/reference/bot-management-variables/)
- [OpenAI crawler roles](https://developers.openai.com/api/docs/bots)
- [Google robots guidance](https://developers.google.com/search/docs/crawling-indexing/robots/intro)
