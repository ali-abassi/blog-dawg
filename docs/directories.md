# Directories

Blog Dawg builds a directory as static HTML alongside your articles. Each directory has a collection page, selected category pages, paginated lists, and a detail page per published entry. Content remains in local JSON and Markdown; the CLI reads and writes every field. Cloudflare can serve the generated files directly, without a database or server render for each request.

Use the same directory engine for local law firms, dentists, businesses, people, places, courses, software tools, providers, or other researched collections. A directory page should help someone choose, understand, or make something. Publish dated evidence and useful descriptions instead of generating every possible keyword permutation.

## Start a collection

```sh
blogdawg directory init providers --root ./content-site \
  --title "Video provider directory" \
  --description "Research notes on video providers, organized by the work they support." \
  --categories ./categories.json --page-size 24 --json
```

`categories.json` is an optional JSON array:

```json
[
  {
    "slug": "video-generation",
    "name": "Video generation",
    "description": "Providers that generate video from text or reference images."
  }
]
```

Initialization appends one family and its directory metadata to `blog.config.json`. It preserves the site's existing settings. The first `put` or `import` creates `content/data/providers.json`. Family names must be descriptive lowercase slugs and cannot use reserved built-in routes. A family cannot be reused by another directory or dataset. Page size defaults to 24 and accepts 1–48.

The family is `{name: "providers", urlPattern: "providers/{slug}", template: "family-directory.html"}`. The normal template override mechanism remains available. Directory metadata lives at `directories[]`; categories, names, descriptions, page sizes, labels and the family's content minimums remain editable with `config get` and `config set`. Labels default to `listing` / `listings`. Pass `--item-label "law firm" --items-label "law firms"` to initialization, or edit `directories[0].labels` with `{ "singular": "law firm", "plural": "law firms" }`.

For large directories, reuse the directory social card on each listing to avoid generating one image per listing:

```sh
blogdawg config set site 'directories[0].socialImage' --value '"directory"' --root ./content-site --json
```

The default is `"listing"`, which generates a unique image for each listing. The `"directory"` option uses one generated card and its directory title for social previews; each listing retains its own page title, description, HTML and Markdown. Rebuilds remove unchanged obsolete generated cards from the managed output.


```sh
blogdawg config get site directories --root ./content-site --json
blogdawg config set site 'directories[0].title' --value '"Video tools and providers"' --root ./content-site --json
blogdawg config set site 'directories[0].categories' --value-file ./categories.json --root ./content-site --json
```

## Write an item

Save a complete item in `provider.json`:

```json
{
  "slug": "example-provider",
  "title": "Example provider",
  "description": "Replace this sample with a specific, supported description of the provider.",
  "category": "video-generation",
  "body": "## What it does\n\nWrite your own researched explanation here.\n\n## Where it fits\n\nExplain the relevant workflow, evidence and limitations.",
  "website": "https://example.com/",
  "websiteLabel": "Official website",
  "type": "Video provider",
  "pricing": "Describe the verified pricing model and its conditions.",
  "bestFor": "Describe a supported use case.",
  "tags": ["video", "reference-images"],
  "facts": [{ "label": "API", "value": "Record the verified availability." }],
  "sources": ["https://example.com/docs"],
  "snapshot": "2026-10-25",
  "draft": true,
  "noindex": false
}
```

This is deliberately a draft example, not a factual provider review.

```sh
blogdawg directory put providers --from ./provider.json --root ./content-site --json
blogdawg directory get providers example-provider --root ./content-site --json
blogdawg directory put providers example-provider --from ./provider.json --replace --root ./content-site --json
blogdawg directory list --root ./content-site --json
blogdawg directory get providers --root ./content-site --json
```

Bodies accept Markdown, including headings, lists, tables and fenced code. Raw HTML is rejected, including nested HTML and inline event attributes. Put HTML examples inside fenced code blocks. Markdown links and images accept HTTPS URLs without credentials, safe root-relative paths, and fragment anchors; scripts, data URLs and encoded control characters are rejected before writing or building.

`put` replaces the entire item; it does not merge fields. Existing items require `--replace`. An optional positional item slug must match the file's slug. Unknown fields are rejected rather than discarded. Omitted `draft` defaults to `true`, including on replacement; omitted `noindex` defaults to `false`.

All fields are returned by `get`, including the original Markdown body, related links, facts and source URLs. Omitted `kind` becomes `resource`. The dataset uses Blog Dawg's existing `DataRecord` convention: `draft` and `noindex` accept JSON booleans or the strings `"true"`/`"false"`; stored/exported values are those strings.

| Field | Format and requirement |
| --- | --- |
| `slug` | Required descriptive lowercase slug; `page` and `category` are reserved. |
| `title`, `description` | Required nonempty strings. |
| `body` | Markdown; published entries require useful detail, with an initial 80-word minimum. |
| `category` | Optional configured category slug. |
| `sources` | HTTPS URL array; at least one source is required for publication. |
| `snapshot` | Date the facts were verified, `YYYY-MM-DD`; required for publication and never future-dated. |
| `draft`, `noindex` | Boolean or boolean string; either excludes the entry from publication. |
| `website`, `websiteLabel` | Optional official HTTPS URL and link label. |
| `image`, `imageAlt` | Optional HTTPS or root-relative image URL; descriptive alt text is required with an image. |
| `kind` | `resource` (default), `business`, `person`, `place`, or `course`. Use `type` for a more specific human description. |
| `type`, `pricing`, `bestFor` | Optional plain text. Prices are editorial facts, not automatically refreshed. |
| `phone`, `email` | Optional public contact details. Phone numbers accept an international prefix, common punctuation and extensions. |
| `bookingUrl`, `bookingLabel` | Optional HTTPS appointment/contact URL and its button label. |
| `locations` | Optional office/location array; each needs `locality` and can include `label`, `street`, `region`, `postalCode`, `country`, `mapUrl`, `phone`. Use a two-letter country code when available. |
| `services`, `serviceAreas`, `languages`, `accessibility` | Optional arrays of specific, verified strings. |
| `hours` | Optional `{ "label": "…", "value": "…" }` array. Human-readable hours support closures, appointments and multiple periods without inventing machine-readable schedules. |
| `profiles` | Optional `{ "label": "…", "href": "…" }` array of official HTTPS profiles or professional-register links. |
| `tags`, `hubs` | Optional arrays of nonempty strings. Hubs use the site's configured hub keys. |
| `facts` | Optional array of `{ "label": "…", "value": "…" }`. |
| `related` | Optional array of `{ "label": "…", "href": "…" }`; HTTPS or root-relative links. |
| `faq` | Optional array of `{ "question": "…", "answer": "…" }`. |

Image paths must include the site's mount path when appropriate, such as `/blog/covers/provider.webp`. Import the file through `blogdawg file import asset`. An external image incurs an external request; local optimized assets give you control of caching and size.

Set `draft` to `false` only after writing the useful description and body, checking the sources, and recording the verification date. The build still runs the shared content, duplicate, link, and SEO checks. Passing a word floor establishes no quality or ranking guarantee.

## Search and bulk indexes

Client search is on by default. It loads a compact directory index only after the reader searches. To omit that bulk index and the search interface, initialize with `--search off` or update an existing directory:

```sh
blogdawg config set site 'directories[0].search' --value '"off"' --root ./content-site --json
```

`search` accepts `client` or `off`. With `off`, directory entries are also omitted from the site's global search JSON. Category links, pagination, detail HTML, schema, per-entry Markdown and sitemaps remain available. This reduces convenient bulk downloading; it does not make published details private or prevent crawlers from reading public pages. Use the Cloudflare workflow for optional request controls.

## Local businesses and other listing types

A law firm, dentist, person or course uses the same CLI and layout. Set only the fields supported by your sources; omitted details produce no placeholder facts. `facts` remains available for domain-specific information, such as accepted insurance, qualification or delivery format. `kind` is a broad content classification, not a claim about professional qualifications.

```sh
blogdawg directory init law-firms --root ./content-site \
  --title "Vancouver law firms" \
  --description "Independent research on local firms and the services they offer." \
  --item-label "law firm" --items-label "law firms" --json
```

Example fields to combine with the required slug, title, description, body, sources and snapshot:

```json
{
  "kind": "business",
  "type": "Law firm",
  "phone": "+1 (604) 555-0100",
  "email": "hello@example.com",
  "bookingUrl": "https://example.com/consultation",
  "bookingLabel": "Request a consultation",
  "locations": [
    {
      "label": "Downtown office",
      "street": "100 Example Street",
      "locality": "Vancouver",
      "region": "BC",
      "postalCode": "V6B 1A1",
      "country": "CA"
    },
    { "label": "Second office", "locality": "Burnaby", "region": "BC", "country": "CA" }
  ],
  "services": ["Business law", "Estate planning"],
  "serviceAreas": ["Vancouver", "Burnaby"],
  "languages": ["English", "French"],
  "accessibility": ["Step-free entrance"],
  "hours": [
    { "label": "Monday to Friday", "value": "09:00–17:00 by appointment" },
    { "label": "Weekends", "value": "Closed" }
  ],
  "profiles": [{ "label": "Professional register", "href": "https://example.com/register" }]
}
```

These fictional details illustrate the fields; replace them with verified information before publishing. Multiple offices belong in `locations[]`. A city-only location is allowed when no street address is published, and each office can include its own HTTPS `mapUrl` and `phone`. Keep hours as the precise wording you verified. Reviews, ratings and professional credentials are not generated from category names or presentation choices.

## Import, export and remove

```sh
blogdawg directory export providers --out ./providers.json --root ./content-site --json
blogdawg directory import providers --from ./providers.json --replace --root ./content-site --json
blogdawg directory remove providers example-provider --dry-run --root ./content-site --json
blogdawg directory remove providers example-provider --root ./content-site --json
blogdawg check --root ./content-site --json
blogdawg build --root ./content-site --out ./public --emit-robots --json
```

Import takes a full JSON array and requires `--replace` when a dataset already exists. Replacement can repair an invalid existing JSON dataset. Every incoming entry is validated before writing. Export creates a new file and never overwrites an existing destination. Remove requires the exact item slug. Rebuild after edits or removal to update the generated output; Blog Dawg's ownership manifest removes stale generated pages without removing unrelated host files.

## Merge researched updates safely

Use `--mode merge` for a JSON array containing new listings or partial updates.
Every item needs its stable `slug`; matching websites never combine identities.
Omitted fields retain their curated values, including body, sources, facets,
publication state and snapshot date. New listings default to drafts. Supplied
arrays and objects replace that complete field, so include every value you want
to retain in `tags`, `locations`, `facets` or another compound field. No import
invents or refreshes verification dates.

```json
[
  { "slug": "example-provider", "phone": "+1 604 555 0100" },
  {
    "slug": "new-provider",
    "title": "New provider",
    "description": "A researched provider awaiting editorial review.",
    "website": "https://example.com/new-provider"
  }
]
```

```sh
blogdawg directory import providers --from ./updates.json --mode merge \
  --dry-run --root ./content-site --json
blogdawg directory import providers --from ./updates.json --mode merge \
  --on-conflict update --plan-out ./review/providers-plan.json \
  --root ./content-site --json
blogdawg directory import providers --apply-plan ./review/providers-plan.json \
  --root ./content-site --json
```

The JSON result includes the complete deterministic plan: each slug's operation,
action, per-field before/after values, conflicts, counts and warnings. Changing
an existing nonempty field is a conflict; filling an absent or empty field is an
ordinary update. Choose one policy:

| `--on-conflict` | Behavior |
| --- | --- |
| `error` (default) | Return the full blocked plan and write no dataset changes if any conflict exists. |
| `skip` | Keep each conflicting item entirely unchanged; apply other valid items together. |
| `update` | Accept supplied field changes and explicitly accept duplicate-website warnings. |

Website checks ignore `www.`, trailing path slashes, fragments and common campaign
tracking parameters. A newly assigned website shared by another slug is a
conflict under `error` or `skip`; `update` retains both separate listings and
reports the collision. Meaningful query parameters remain distinct. This is a
review aid, not proof that two businesses or products are the same.

`--plan-out` always prepares a new plan file without changing the dataset,
including when `--dry-run` is also present. Review its complete field changes;
do not edit the generated plan. `--apply-plan` recomputes and validates the plan,
checks exact dataset and site-configuration SHA-256 digests, and rejects stale
or altered plans. It writes only the selected directory's normal dataset path;
the plan cannot supply a destination. Apply supports `--dry-run` and cannot be
combined with `--from`, `--on-conflict` or `--plan-out`. Applying a blocked plan
still writes nothing. Generate a fresh plan after any intervening data or
configuration change.

Invalid input aborts the whole batch even with `skip`. Writes use the existing
atomic file writer, compare the original source before replacement, and reject
symlink inputs, outputs and parents. Plan files never overwrite existing files.
Dataset input/output remains limited to 2 MiB and plans to 16 MiB; use smaller
review batches when necessary. Merge requires a valid existing dataset; use the
default full-replacement import with `--replace` to repair malformed JSON.

`init`, `put`, `import`, `remove`, and `export` support `--dry-run`. Reads and writes reject symlink paths. Invalid writes preserve the existing source. Directory datasets cannot be split across `.csv` files or `content/generated/<family>/`; consolidate them into the single JSON dataset to avoid competing sources.

Use `blogdawg help directory --json` for these installed instructions, and `blogdawg help cloudflare --json` for the Cloudflare integration workflow.

## A–Z, feeds and maintenance

Alphabetical navigation is on by default. Each populated initial has a static
`<family>/letter/a/` page with ordinary links and pagination. Accented Latin
initials fold to A–Z, numbers use `0-9`, and other scripts/symbols use `other`.
Empty initials have no generated pages. Categories and initials are independent;
Blog Dawg does not multiply them into every possible filter combination. Search
within a letter page remains restricted to that letter. `letter`, `category`
and `page` are reserved item slugs.

Use `directory init ... --alphabetical false` to disable it, or set the selected
collection's `alphabetical` to a JSON boolean using `config set`.

Every collection publishes RSS and Atom summaries at `<family>/feed.xml` and
`<family>/atom.xml`. Directory heads advertise both; the visible RSS link opens
a readable feed. Blog article RSS/Atom and topic feeds remain available. See
[feeds and growth](directory-growth.md) for public-feed and update behavior.

```sh
blogdawg directory audit providers --root ./content-site --stale-days 90 --json
blogdawg help directory-growth --json
```

The read-only audit returns published/draft/excluded counts and a work queue for
stale source dates, absent categories, missing next steps, missing business
coverage and editorial-link opportunities. These are review suggestions, not a
ranking score or automatic proof that a field must exist. An online business
can use service areas without a street address. Recheck evidence before changing
a snapshot; use `put --replace` to save the complete updated listing.

## Exact filters and curated collections

Define fields once in the directory configuration and assign their values to
listings. An `enum` permits one value per listing; `multi` permits several.
Both use known, stable slugs. Unknown fields/values and duplicate values fail
validation. Reader selections use OR within one field and AND across fields.

```json
{
  "facets": [
    {"key":"language","label":"Language","type":"multi","values":[
      {"slug":"english","label":"English"},
      {"slug":"french","label":"French"}
    ]}
  ],
  "searchProvider":"pagefind",
  "collections":[{
    "slug":"vancouver-offices",
    "title":"Practices with a Vancouver office",
    "description":"Compare services and contact details for local practices.",
    "intro":"Review the listed services, access details and source dates before contacting a practice.",
    "filters":{"location":{"country":"Canada","region":"British Columbia","city":"Vancouver"}}
  }]
}
```

A listing can declare `"facets":{"language":["english","french"]}`.
Locality filters match country/region/city on the **same office**, normalized
for whitespace, Unicode and case. A multi-office listing appears once.
Optional `category` and `facets` filters combine with location.

Use `config get site`, `config set site directories --value-file directories.json`,
or `config export/import site` to manage the configuration. Use `directory put`
or reviewed merge imports to manage listing values. JSON envelopes support
coding agents without a web administration dependency.

Only explicitly configured, populated collections produce crawlable pages:
`/<mount>/<family>/collection/<slug>/`, with bounded pagination and authored
introductory text. Arbitrary reader filters live in the URL fragment and do not
create indexable combinations. Empty collections produce no page or navigation
link. Search-off directories still render their static collection pages.

The default search provider is `json`. `pagefind` enables full-text segmented
search and a global `/search/` page, after `npm install --save-dev pagefind@1.5.2`.
It excludes draft, noindex, omitted and
search-off listings. The generated search page is noindex; collection pages
have their own canonical URLs and appear in the sitemap.

## Browse-page indexing

Browse pages are always generated and linked when they contain listings. By default the directory root, category and curated collection pages are indexable; alphabetical letter pages use `noindex, follow`. All paginated browse pages follow their group's policy and keep their own canonical URL. Noindexed browse pages remain available to readers and crawlers, but are omitted from the sitemap.

To change the policy, set booleans on the directory's optional `indexing` object. A collection's optional `index` boolean overrides the collection-wide setting:

```json
{
  "indexing": { "root": true, "category": true, "letter": false, "collection": false },
  "collections": [
    {
      "slug": "french-speaking",
      "title": "French-speaking dentists",
      "description": "Dental practices that list French among their languages.",
      "intro": "Check each practice's current services and availability.",
      "filters": { "facets": { "language": ["french"] } },
      "index": true
    }
  ]
}
```

Omitted settings retain their defaults. `index` applies to browse pages, not individual listing pages. Disabling alphabetical browsing with `alphabetical: false` still removes those routes entirely.

Inspect the read-only route plan before deciding which pages to index:

```sh
blogdawg directory routes providers --root ./content-site --json
```

The plan reports each served browse URL, its group, total listing count, page, indexing decision and reason. It flags groups containing a single listing or the same listing set as another group for editorial review. These are prompts to consider whether pages serve distinct needs, not claims of a search-engine penalty or an automatic change to indexing. Empty groups have no served route and therefore do not appear.
