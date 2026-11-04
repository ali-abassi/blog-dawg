# Cloudflare deployment

Blog Dawg builds static HTML, CSS, small progressive-enhancement scripts, images, feeds and article PDFs. Deploy that output through **Cloudflare Workers Static Assets**. The default assets-only mode needs no application handler. Optional `--protect-content` generates a Worker guard before asset delivery; it needs no database or reader-side JavaScript.

For anti-bulk limits with public LLM/search reading, follow [the security guide](security.md).
Use Pagefind or disabled directory search, rebuild, and add `--protect-content` to
initialization. It generates native rate-limit bindings and an owned Worker; deployment
and actual host verification are separate steps. The older `--protect-directories`
flag still produces only an unapplied WAF proposal.

## Initialize from the CLI

Install Wrangler in the host project and retain its lockfile. The commands below assume Blog Dawg is already installed there and the blog source is `./blog`.

```sh
npm install --save-dev wrangler
npx --no-install blogdawg check --root ./blog --json
npx --no-install blogdawg build --root ./blog --out ./dist --json
npx --no-install blogdawg cloudflare init --root ./blog --out ./dist --name my-publication --config ./wrangler.jsonc --dry-run --json
npx --no-install blogdawg cloudflare init --root ./blog --out ./dist --name my-publication --config ./wrangler.jsonc --json
npx --no-install wrangler deploy --dry-run --config ./wrangler.jsonc
npx --no-install wrangler dev --local --config ./wrangler.jsonc
```

Build the host application first, then build Blog Dawg into the same final output root. `--out` is the entire site output, not its `/blog` subdirectory. Blog Dawg retains its configured mount. Workers serves the host's other static files from the same directory.

Run `cloudflare init` after every fresh build so the deployment files and PDF canonical headers match the current output. If `--config` is omitted, it creates `wrangler.jsonc` inside the blog source root. Relative asset paths are calculated from the configuration file's directory.

`--dry-run` validates the same paths, source configuration, built homepage and ownership rules without writing. Its JSON response contains every proposed deployment file and argv arrays for Wrangler validation, preview and deployment. The command does not install packages, authenticate, provision resources or deploy.

When the local result is approved and the Cloudflare account is configured, deploy with:

```sh
npx --no-install wrangler deploy --config ./wrangler.jsonc
```

Set `blog.config.json`'s `origin` to the real HTTPS production origin before building. Attach the intended hostname using the host project's existing Cloudflare setup. The initializer intentionally does not guess account IDs, routes or domains.

## Generated files

The configuration contains `name`, a tested `compatibility_date`, and an `assets` directory. There is no `main`, asset binding, database, KV namespace or application runtime. `html_handling: auto-trailing-slash` respects directory-index pages and flat `.html` outputs. `not_found_handling: 404-page` returns a real 404 and uses the nearest available `404.html`; missing pages never become successful homepage responses.

The output `_headers` file adds mount-scoped MIME sniffing protection, a referrer policy, and restrictions on camera, microphone and location access. It leaves the site's inline scripts, analytics, advertising and form integration usable instead of imposing an incompatible blanket CSP.

Generated article PDFs receive a `Link` canonical header read from the actual built article. The downloads directory is also `noindex`, keeping downloadable copies from competing with the HTML publication. If individual canonical rules would exceed Cloudflare's 100-rule limit, the initializer reports that limitation and retains the downloads `noindex` policy. Every header line is validated against the documented length limit. Workers preview hostnames receive `noindex` unless a `workers.dev` hostname is deliberately configured as the production origin.

Markdown alternates under the blog mount receive `Content-Type: text/markdown; charset=utf-8` and `X-Robots-Tag: noindex`. A single wildcard rule covers the collection roots and nested pages at any directory size. These copies stay publicly fetchable by readers and agents; HTML remains the indexed publication. Per-page Markdown canonical headers are omitted to stay within the header-rule budget. Do not disallow these paths in robots.txt if crawlers need to read their `noindex` headers.

The output `.assetsignore` excludes ownership manifests, local Blog Dawg state, dependency folders, environment files and deployment configuration. A generated PDF remains publicly downloadable; secret content must never enter a public build.

The private `.blogdawg/cloudflare-*.json` ownership record allows subsequent runs to refresh files created by this command. Existing unrelated files and manually modified generated files are rejected before writing. A dry run has the same conflict checks. Preserve existing host configuration and merge the small settings manually when it already owns `_headers`, `.assetsignore` or Wrangler configuration; this command does not replace an established application Worker.

## Managed redirects

Store exact redirects in the blog source's `redirects.json`. This is an array of objects with `source`, `target`, and `status`. Status defaults to 301; 302, 303, 307 and 308 are also supported. Paths are case-sensitive, root-relative ASCII paths, including the configured blog mount. Queries, fragments, encoded paths, external targets, wildcards and placeholders are rejected. Incoming query strings are retained. Percent-encoded request paths do not match unencoded redirect sources in the local Cloudflare runtime; preview follows that exact matching behavior. Add slash and slashless source variants explicitly when both old URLs need to move.

```sh
npx --no-install blogdawg redirects put /blog/old-name/ --target /blog/new-name/ --root ./blog --out ./dist --dry-run --json
npx --no-install blogdawg redirects put /blog/old-name/ --target /blog/new-name/ --root ./blog --out ./dist --json
npx --no-install blogdawg redirects list --root ./blog --json
npx --no-install blogdawg redirects get /blog/old-name/ --root ./blog --json
npx --no-install blogdawg redirects check --root ./blog --out ./dist --json
npx --no-install blogdawg redirects export --root ./blog --out ./redirects-export.json --json
npx --no-install blogdawg redirects import --root ./blog --from ./redirects-export.json --replace --out ./dist --dry-run --json
npx --no-install blogdawg redirects remove /blog/old-name/ --root ./blog --dry-run --json
```

`put --replace` replaces an existing rule. `import --replace` replaces an existing map. Export writes only to a new file. Mutation and export commands support `--dry-run`; inputs are validated before atomic writes. `check` requires a built output. `put` and `import` can also use `--out` to check targets immediately. Without it, the response explicitly reports `targetsChecked: false`; build validates targets against retained canonical pages/assets before writing. Duplicate sources, loops, redirect chains, collisions with published pages and missing targets fail validation. Redirect maps do not create new content or bypass publication gates.

After rebuilding, rerun `cloudflare init`. It emits a root `_redirects` file with real HTTP redirects through the same ownership safeguards as `_headers`. Existing host-owned or edited redirects are preserved on conflict. Removing the last rule clears an earlier Blog Dawg-owned `_redirects`; projects without redirects receive no new redirect file. Local `serve` loads and validates the map when it starts and returns the selected status for GET/HEAD requests. Restart preview after changing the map. See [Cloudflare redirect syntax and behavior](https://developers.cloudflare.com/workers/static-assets/redirects/).

## Deployment capacity

`cloudflare init --plan free` is the default. Use `--plan paid` only to validate against an account's existing Workers Paid limits; the flag does not inspect, purchase or change a subscription. Both regular initialization and `--dry-run` fail before writes if the selected limits are exceeded.

The CLI walks the actual output, including host assets, using the proposed `.assetsignore` with gitignore semantics and Wrangler's root metadata exclusions. It reports `data.capacity.files`, `totalBytes`, `largestFile`, redirect counts and limits. Included symlinks fail safety validation. Individual files are measured before upload; total bytes are informational, not an invented aggregate quota.

| Limit | Free | Paid |
| --- | ---: | ---: |
| Included asset files per Worker version | 20,000 | 100,000 |
| Bytes per individual asset | 25 MiB | 25 MiB |
| Static redirect rules | 2,000 | 2,000 |
| Dynamic redirect rules in an existing host map | 100 | 100 |
| Characters per redirect rule | 1,000 | 1,000 |

The initializer checks an existing host `_redirects` for these capacity limits even when it does not own that file. Blog Dawg's managed map emits only static rules. `_headers`, `_redirects`, `.assetsignore` and ignored private files do not count as deployable assets. Each directory entry normally adds HTML, Markdown and a share image, plus shared listing/search assets; count the completed build rather than estimating one file per listing. Large media can move to R2 or Stream when the project needs it. The increased paid file limit requires Wrangler 4.34.0 or later. Limits verified against [Cloudflare Workers platform limits](https://developers.cloudflare.com/workers/platform/limits/#static-assets) and [asset ignore behavior](https://developers.cloudflare.com/workers/static-assets/binding/#ignoring-assets).

## Cache and performance

Workers Static Assets serves the files directly. Cloudflare's default browser policy is `public, max-age=0, must-revalidate`, paired with a content-based ETag. A returning browser can receive a 304 without downloading the document again, while changed content remains fresh.

Blog Dawg does not set year-long immutable caching on stable filenames such as `blog.css`; doing so would strand readers on old styling after a release. Keep Cloudflare's static delivery defaults. A host pipeline that produces fingerprinted filenames can explicitly add immutable browser caching for its own fingerprinted asset directory.

When client search is enabled, it operates on a downloaded summary index or Pagefind segments; there is no request-time database query. Segmentation reduces search transfer size but does not make public content private. Configure deliberate category landing pages and preserve canonical URLs rather than indexing every arbitrary filter combination.

## Reduce bulk extraction while preserving SEO

Public directories cannot be made impossible to copy while their pages remain available to readers and search engines. `--protect-directories` removes convenient bulk search downloads and prepares a scoped Cloudflare rate-limit proposal for review. That mode adds no Worker handler, paid resource or database. For generated request enforcement, use `--protect-content` as described above and verify the deployed Worker separately.

For a new collection, use `directory init ... --search off`. For an existing collection, inspect its configuration and set that collection's `search` value to `off`. This example changes the first configured directory:

```sh
npx --no-install blogdawg config get site directories --root ./blog --json
npx --no-install blogdawg config set site 'directories[0].search' '"off"' --root ./blog --json
npx --no-install blogdawg build --root ./blog --out ./dist --json
npx --no-install blogdawg cloudflare init --root ./blog --out ./dist --name my-publication --config ./wrangler.jsonc --protect-directories --dry-run --json
npx --no-install blogdawg cloudflare init --root ./blog --out ./dist --name my-publication --config ./wrangler.jsonc --protect-directories --json
```

`search: "off"` omits the collection's full summary index and search UI, and excludes its listings from the global search JSON. Browsing, categories, pagination, individual listing HTML, structured data, and individual Markdown pages remain public. Their public content is still copyable. The Cloudflare initializer additionally excludes off-directory index paths in `.assetsignore`, even without `--protect-directories`, so stale index files cannot be uploaded. It rejects an old global search file that still contains off-directory listings and asks for a rebuild.

`--protect-directories` writes `<config-stem>.directory-protection.json` beside the Wrangler configuration. For `wrangler.jsonc`, that is `wrangler.directory-protection.json`. The response's `data.protection` includes the proposal path, `applied: false`, `status: "review-required"`, client-search collections and excluded bulk paths. `data.bulkIndexExclusions` lists the ignored public index paths. A dry run returns the complete proposal in `data.files` without writing. Authored directory settings are never changed implicitly; client-search collections produce a warning that their bulk indexes remain available.

The proposal contains one disabled `http_ratelimit` rule combining directory paths. It includes slashless roots, `.html` and `.md` roots, descendants, and each collection's bulk JSON index path. It exempts `cf.client.bot`, Cloudflare's known-good crawler signal, and never trusts a request's User-Agent claim to be Googlebot. The shared Pagefind asset directory is outside this rule; its public search segments remain downloadable while search is enabled. A suggested starting threshold is 30 requests per IP over 10 seconds, with a Block action for 10 seconds. Cloudflare documents those period, counter and action choices for Free; the target account's available rule slot, expression fields, expression length and entitlements still require review. The account was not inspected, the rule is disabled, and neither Blog Dawg nor Wrangler applies this proposal. No plan upgrade is performed.

Before explicitly enabling a reviewed rule, check the production custom domain is proxied through the intended zone. A path-only zone rule can affect the same paths on other proxied hostnames; it does not protect a separate `workers.dev` URL. Review existing rules and **Normalize incoming URLs**. Test percent-encoded letters, repeated slashes, dot segments and `.html` aliases against every path representation the host accepts. The generated file documents these checks; it does not claim live WAF validation.

Free rate-limit expressions support Path and Verified Bot; Host becomes available on Pro and above. The proposal's `hostScope.expression` offers a replacement restricted to the configured origin hostname, explicitly marked as requiring a Pro-or-higher **zone** plan. Use it only after reviewing the existing account. The CLI's `--plan paid` selects Workers asset capacity and does not grant a zone WAF subscription or change the proposed rule.

Tune the threshold using actual traffic, including shared office/mobile IPs, and check legitimate readers and verified search crawlers in Security Events. IP limits are approximate and cannot stop low-rate or distributed scraping. Keep the public SEO pages accessible. The initializer does not enable domain-wide Bot Fight Mode, global CAPTCHA, or blanket AI-crawler blocking; those can conflict with the directory's discovery goals and need separate product decisions.

The whole proposal file is not a Rulesets API request. Review its `rule` object and account prerequisites before integrating it into an existing zone ruleset. Do not replace the zone's existing rules with this file.

Sources: [rate-limit availability](https://developers.cloudflare.com/waf/rate-limiting-rules/), [parameter semantics](https://developers.cloudflare.com/waf/rate-limiting-rules/parameters/), [Free-plan action/period examples](https://developers.cloudflare.com/use-cases/solutions/protect-sensitive-forms-fraud-abuse/), [Cloudflare's known-good bot field](https://developers.cloudflare.com/ruleset-engine/rules-language/fields/reference/cf.client.bot/), [URL normalization](https://developers.cloudflare.com/rules/normalization/), and [rate-limit best practices](https://developers.cloudflare.com/waf/rate-limiting-rules/best-practices/).

## Add Cloudflare products only when needed

- **R2:** large downloadable media or a separate object library when it no longer belongs in the static deployment. Public URLs can be used by Blog Dawg assets and article audio.
- **Stream:** hosted video playback when encoding, adaptive delivery and video management are required. Embed the resulting player in an example or tutorial.
- **Workers:** a real production form endpoint, authenticated API or other dynamic behavior. Keep static reading on the assets path and apply response headers inside any Worker-generated responses.
- **D1 or KV:** only when a dynamic feature actually needs persistent data. A directory maintained through CLI data files does not need either.

The local `serve --collect-leads` endpoint is for preview. Static deployment does not send email or persist subscriptions. Configure the production opt-in endpoint and verify delivery separately.

## Evidence and sources

This integration was validated with Wrangler 4.152.0's installed configuration schema and local Workers runtime. Observed behavior included article HTML and PDF 200 responses, genuine missing-page 404s, 307 slash normalization, PDF canonical/noindex headers, default cache headers, conditional 304 responses, preserved host assets, and excluded private build manifests. A local runtime result does not establish global latency, production crawlability or deployment success.

- [Workers Static Assets](https://developers.cloudflare.com/workers/static-assets/)
- [Static-site routing and custom 404s](https://developers.cloudflare.com/workers/static-assets/routing/static-site-generation/)
- [Static asset headers, cache defaults and limits](https://developers.cloudflare.com/workers/static-assets/headers/)
- [Asset configuration and `.assetsignore`](https://developers.cloudflare.com/workers/static-assets/binding/)
- [Wrangler configuration](https://developers.cloudflare.com/workers/wrangler/configuration/)
