---
name: blogdawg
description: Operate a reusable static blog entirely through the Blog Dawg CLI: inspect and edit content, manage branding and growth, audit SEO, and build into an existing project.
---

# Blog Dawg agent contract

Use the project's installed `blogdawg` binary (`npx --no-install blogdawg` for a
local dependency). Node 22.13+ is required. A blog root contains
`blog.config.json`, content, authors, templates and static assets. Read current
state before writing; preserve unrelated content and configuration.

## Discover and inspect

```sh
blogdawg help --json
blogdawg help integration --json
blogdawg help config --json
blogdawg help theme --json
blogdawg help strategy --json
blogdawg help seo --json
blogdawg list all --root blog --json
blogdawg config get site --root blog --json
blogdawg post get article-slug --root blog --json
blogdawg page get about --root blog --json
blogdawg file list --root blog --json
```

JSON responses contain `{ ok, command, data, warnings, errors }`. Exit 0 means
success, 1 means validation/execution failure, 2 means invalid usage. Inspect
both the exit code and response. Do not infer a live outcome from a local pass.

## Add a blog to an existing project

```sh
blogdawg add ./my-app --origin https://example.com --dry-run --json
blogdawg add ./my-app --origin https://example.com --verify --json
```

`add` detects the host (Vite, Astro, Next.js static export, SvelteKit static,
Nuxt generate, Eleventy, Gatsby, Create React App, Hugo, Jekyll) and its output
folder, scaffolds `blog/` when missing, keeps a copy of Blog Dawg in
`vendor/blogdawg/` as a devDependency, adds `blog:check`, `blog:build` and
`blog:serve`, chains the blog build after the host build, and adds the sitemap
to `robots.txt`. It reads wrangler, Vercel, Netlify and Firebase config and
warns when the deploy serves another folder or routes the blog through the app.
Run `--dry-run` first and read every warning. `--out` overrides the detected
folder, `--script` the build script, `--install skip` uses a `blogdawg` on PATH.
Server-rendered hosts (Next.js without export, SvelteKit or Nuxt servers) are
reported as unsupported rather than guessed. `--verify` runs the host build and
confirms the blog's home, sitemap, 404 and llms.txt were produced. A passing
verify is local evidence, not proof of deployment.

## Create, edit, and check

```sh
blogdawg init blog --site "Publication" --origin https://example.com --theme guide --base-path /blog --json
blogdawg new post --title "A useful answer" --slug useful-answer --author team --hub category/guides --root blog --json
blogdawg post update useful-answer --body-file ./draft.md --description "What this answer helps the reader do." --root blog --json
blogdawg post update useful-answer --draft false --updated 2026-10-24 --root blog --json
blogdawg check --root blog --json
```

Use the actual review date, not the illustrative date above. Bodies are UTF-8
Markdown without frontmatter when passed through `--body-file`. `post get` and
`page get` return current source and body. Creation defaults to drafts. Never
weaken gates simply to publish a failing page.

## Own every visible surface

```sh
blogdawg config set site brand.accent '"#255c72"' --root blog --json
blogdawg config set site article.downloadPdf true --root blog --json
blogdawg config set site article.listen true --root blog --json
blogdawg config set site article.aiLinks true --root blog --json
blogdawg config set site article.aiPrompt '"Read {url} by {brand}. Summarize the evidence and cite sources."' --root blog --json
blogdawg file get author team --root blog --json
blogdawg file import author team --from ./team.md --replace --root blog --json
blogdawg file import page contact --from ./contact.md --root blog --json
blogdawg file import asset images/process.svg --from ./process.svg --root blog --json
blogdawg file import template post.html --from ./post.html --root blog --json
```

`config set` values are JSON; quote strings. Use `--value-file` for structured
values and `--dry-run` to validate mutations. Config reads redact credentials;
use an explicit private export only when an exact backup is needed. Author
bios accept Markdown. New standalone pages need title/description frontmatter.
Template shells must retain `{{{head}}}` and `{{{main}}}`. Binary assets read as
base64 through `file get`; large assets can be exported instead.

Manage navigation, footer, branding, authors, topics, publisher identity, reading
controls and home modules via `config`. Use `campaign`, `image`, and `optin` for
central placements. Use `generate <family> --data dataset.json` for programmatic
pages, and `infographic <slug>` for source-bound visual/social exports. Full
arguments and schemas are documented in the corresponding help topics.

Keep public prose in the rendered article region. Ads and AI prompts do not
substitute for useful content. Add honest bylines, original evidence, citations,
clear answers and useful related links. Every article can include its visual
summary, PDF and browser-voice listening without replacing the crawlable HTML.

## Build into the host

```sh
blogdawg check --root blog --strict --json
blogdawg build --root blog --out dist --json
blogdawg serve --root blog --out dist --port 4177
```

Output resolves relative to the working directory, then includes `basePath`.
Build the host before Blog Dawg so the framework does not erase the blog. Keep
source and public output separate. Inspect article, archive, topic, author,
forms and downloads at desktop and phone widths before deployment.

Use `directory import --mode merge --dry-run --plan-out plan.json` to review
updates before `directory import --apply-plan plan.json`. Use `redirects` for
exact managed route migrations; builds reject missing targets and collisions.
Directory facets and curated locality collections live in config. Pagefind is
opt-in through `searchProvider: "pagefind"` and needs
`npm install --save-dev pagefind@1.5.2`; `search: "off"` stays excluded.

Site-wide robots policy, provider credentials and PDF canonical
response headers belong to the deployment host. `--emit-robots` supplies sitemap
lines to merge into the host policy. No public deployment or remote message is
implied by a successful build. Local opt-ins save records only with explicit
`serve --collect-leads`; real email delivery requires the configured provider.

## Strategy and verification

`strategy` supports topic plans, briefs, contextual links, coverage audits and
private reports. `strategy performance --file <export.csv>` uses real Search
Console exports; do not invent traffic, CTR or rankings. SEO checks distinguish
local failures, review items and unmeasured live outcomes. ChatGPT/Claude links
are convenience links and never guarantee citations. Do not add fake reviews,
FAQ/HowTo rich-result promises, hidden keywords or fabricated provenance.

Blog Dawg is a publishing platform. It manages and renders supplied content;
content research and model-based writing belong to external tools. Keep the
platform focused on authoring APIs, templates, directories, checks and delivery.

## Measure results

```sh
blogdawg search-console pull --root blog --json
blogdawg citations check --root blog --queries questions.txt --json
blogdawg indexnow init --root blog --json
blogdawg indexnow submit --root blog --json
blogdawg results --root blog --json
```

`search-console pull` needs Google credentials (service-account key or gcloud
application-default login with the webmasters.readonly scope). `citations check`
uses every engine whose key is set: OPENAI_API_KEY, PERPLEXITY_API_KEY,
GEMINI_API_KEY; it costs a few cents per question, so run `--dry-run` first on
large question sets. Submit IndexNow only after deploying: it checks the live key
file and sitemap. `results` makes no network calls and lists review actions with
their evidence; treat each as a prompt to review, never as an automatic edit.
Citation answers are samples; compare runs rather than reading one in isolation.

## Match the site's brand

```sh
blogdawg brand capture --url https://example.com/pricing --root blog --widths 1440,390 --json
blogdawg brand apply --root blog --dry-run --json
blogdawg brand compare --site https://example.com/pricing --blog http://localhost:4177/blog --root blog --json
```

For the full workflow (the site's own header and footer shell, component restyle, voice,
side-by-side checks) use the `blogdawg-brand` skill. Capture needs an installed Chrome, Edge or
Chromium (`BLOGDAWG_CHROME`).

## Write on autopilot

```sh
blogdawg autopilot init --root blog --json
blogdawg autopilot ideas --root blog --json
blogdawg autopilot run --root blog --json            # --limit N, --idea <id>, --draft-only, --skip-images, --research-from <run dir>
blogdawg autopilot status --root blog --json
blogdawg autopilot schedule --root blog --dry-run    # GitHub Actions workflow; --deploy "<cmd>"
```

Keys: a writer (DEEPSEEK_API_KEY, OPENAI_API_KEY, OPENROUTER_API_KEY, or BLOGDAWG_LLM_BASE +
BLOGDAWG_LLM_KEY + BLOGDAWG_LLM_MODEL), PERPLEXITY_API_KEY for the decision model, EXA_API_KEY
for research, OPENAI_API_KEY for covers. Ideas come from the latest Search Console pull,
citations run, strategy.json, questions.txt, community threads and content/data. Posts that
fail the checks after three revisions are kept in `.blogdawg/autopilot/runs/` and never added
to the blog. It paces itself (maxPostsPerWeek, default 3). Commit `autopilot.json` and
`autopilot-ideas.json`. Run `blogdawg help autopilot` for the full method and calibration.

## Directories and Cloudflare

Use `blogdawg help directory --json` for the item schema and atomic authoring
workflow. Use `directory init`, `get`, `put --from`, `import`, `export`, and
`remove`; new entries default to drafts. All page fields and original Markdown
round-trip. Directory templates are `directory.html`, `directory-entry.html`,
and `family-directory.html`. Published entries need useful content, sources and
an honest snapshot date. Raw HTML and unsafe URLs in imported Markdown are rejected.

Build first, then `cloudflare init --root blog --out dist --name <worker-name>`.
Read `blogdawg help cloudflare --json` for deploy/preview command arrays, existing
host configuration boundaries and production verification. Initialization does
not deploy. Static browsing requires no runtime database or JavaScript.

Directories support resource, business, person, place and course listings; use
structured contact, location, service, hours and booking fields when known.
A–Z, category and pagination routes are static and omit empty groups. Per-directory
RSS/Atom expose at most 50 public summaries. `directory audit <family> --json`
provides freshness and useful-next-step tasks. Read `help directory-growth` for
SEO/AEO mechanisms and limits; do not manufacture ratings or traffic evidence.

`search: "off"` omits directory/global bulk indexes, while HTML, Markdown,
feeds and sitemaps remain public. `cloudflare init --protect-directories`
prepares a disabled, unapplied WAF proposal. Never report it as active protection
without deployment-zone evidence. Keep desired crawlers and feed readers usable.

For real pre-asset request throttling, use `cloudflare init --protect-content` after
building with Pagefind (or search off). Read `help security`: the generated Worker
and bindings are not deployed by initialization. Never infer activation from a
generated file. Keep the flag on reinitialization; preserve owner application code.
Normal HTML, individual Markdown, sitemaps and bounded `llms.txt` remain readable.
Static aliases/private filenames fail closed; use regular public asset copies.
Blog feeds now contain at most 50 summaries, and Pagefind listings are omitted from
the redundant shared JSON index. Rate limits cannot prevent slow/distributed copying.

## SEO maintenance commands

Use `directory routes <family> --json` to inspect served browse URLs, index decisions
and review findings before building. A–Z pages default to `noindex, follow` and stay
out of sitemaps; root/category/collection defaults are preserved. Configure
`directories[].indexing` and collection `index` explicitly when needed.

Use `compare <family> --items a,b --out /tmp/comparison.md` for a source-linked
article body and optional `--review` claim evidence. It stays a draft: no invented
tests, rankings or automatic publication. Import the reviewed body with the usual
`new post` / `post update --body-file` commands. Read `help compare` for the schema.

Use `sources check <family> --dry-run` to plan bounded source checks, then optionally
save and compare private receipts. Availability and changed hashes request review;
they never verify claims or refresh editorial dates automatically. `help sources`
documents network and export limits.

Use `seo inspect --url <origin>` for sampled delivered HTML/robots/sitemap/404
checks. Real crawler access, indexing and field performance remain separate.
Use `ai-performance --file <export.csv> --dimension page` for Google's impressions-only
AI Search report; do not invent clicks/positions or add AI impressions to Web totals.
See `help seo-inspect` and `help ai-performance`.

If a graphic adds no useful information, `config set site article.infographic false`
disables automatic infographic rendering/checks/exports. Existing source specs stay
saved. Honest editorial dates are not inferred from a file's copy/extraction time.
