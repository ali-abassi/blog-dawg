# Blog Dawg CLI edition

All administration happens in the terminal. No web admin, API key, image
provider, or account is needed for the local showcase.

## Choose a template

```sh
blogdawg theme list
blogdawg init blog --site "My Publication" --origin https://example.com --theme editorial
blogdawg theme use guide --root blog
blogdawg build --root blog --out dist
```

Editorial uses an open serif hierarchy and a desktop contents rail.
Studio uses a sans hierarchy and a split lead story. Guide uses a quiet sans
reading column, a sticky desktop contents rail, and a collapsed native contents
disclosure on phones. A right-hand tick timeline tracks the desktop reading
position and supports click, drag and keyboard navigation. Its introduction precedes the cover; infographics,
centrally managed placements, and the end resource retain their configured
behavior. Guide also styles the homepage, topics and author pages. Ledger uses warm
paper, ruled sections and numbered story rows. Each supports home,
articles, topics and authors. Existing blogs retain the default theme
until selected. Explicit brand tokens in blog.config.json override each
theme's defaults.

The Guide timeline is enabled by default and has a CLI toggle:

```sh
blogdawg config set site article.readingProgress false --root blog
# Turn it back on:
blogdawg config set site article.readingProgress true --root blog
```

The disabled setting emits no timeline script. `static/guide-progress.js` is
reserved when enabled; a conflicting owner asset fails the build before output.

The default comparison shows Editorial, Studio, and Guide. The sample source
remains Studio; selecting Guide never changes another site. Ledger remains
an optional legacy engine. Compare your own content:

```sh
blogdawg theme preview --root blog --out preview-dist
# Optional legacy engine: --themes editorial,studio,ledger
blogdawg serve --root blog --out preview-dist --port 4188
```

Comparison currently requires a non-empty basePath such as /blog; a root
site can still select any theme and build normally. It remaps local links
inside temporary copies, preserves source, and validates source-bound
infographics before adapting their temporary preview paths. The comparison
also emits the original base route for configured resource destinations.

## Manage banners centrally

```sh
blogdawg campaign set workbook --root blog \
  --title "Plan your next article" --body "Get the editorial worksheet." \
  --href /blog/worksheet.pdf --label "Get the worksheet" --slot after-intro
blogdawg campaign set workbook --root blog --title "The updated editorial worksheet"
blogdawg campaign set consultation --root blog --title "Get a content review" \
  --body "Bring your next article." --href https://example.com/review \
  --label "Book a review" --slot mid-article --category category/writing
blogdawg campaign preview --root blog --post useful-article
blogdawg campaign disable workbook --root blog --post useful-article --slot after-intro
```

Records and assignments live in growth.json. An assignment resolves from
post to category to site default. A disabled specific assignment suppresses
fallback. Updating central copy preserves assignments; all affected pages
change on the next build/deployment. Slots are after-intro, mid-article
and article-end. Unused slots disappear. Optional --image supplies creative;
keep local assets in static/. Optional --eyebrow customizes the offer label.
Image-led mid-article campaigns use the wide advertisement layout. Templates do not require every slot to be used.

## Manage inline images

```sh
blogdawg image set article-visual --root blog --src /blog/screenshot.webp \
  --alt "The actual process, shown step by step" \
  --caption "A useful visual beside the explanation." --post useful-article
blogdawg image list --root blog
blogdawg image disable article-visual --root blog
```

Images live in images.json and resolve post, category, then site. Omit
--post for a site default, or use --category category/writing. Images sit
at a section boundary; their dimensions and alt text are emitted in HTML.
Unassigned slots disappear. The showcase deliberately displays labeled
image and banner placeholders so the owner can see the available slots.
Replace those demo SVGs with your actual creative using the same commands.

## Configure the article-end opt-in

```sh
blogdawg optin set --root blog --title "Get the publishing checklist" \
  --body "A practical review for your next draft." --button "Get the checklist" \
  --privacy /blog/privacy/ --endpoint /__blogdawg/leads --resource /blog/checklist.txt
blogdawg build --root blog --out dist
blogdawg serve --root blog --out dist --port 4188 --collect-leads
blogdawg leads list --root blog --json
```

Add --image /blog/resource-preview.svg for a split resource preview.
Optional --eyebrow and --image-caption control its supporting copy centrally.

Forms use native email validation, explicit consent and a real POST. The
local endpoint works only with --collect-leads on localhost. It persists
privately under .blogdawg/, deduplicates repeated requests, and returns a
resource link only after acceptance. It rejects missing consent, unavailable
local resources and failed storage. The local flow sends no email.

For a live website, set --endpoint to your own form service or application
endpoint, use your actual privacy policy and offer, and verify the external
provider's field contract and complete delivery flow before publishing.
The form sends email, post and consent fields. The external endpoint owns
confirmation and delivery; a static build cannot certify either.

Category and post overrides use --category category/writing or --post slug.
Use optin disable/enable with the same scope. Export requests only with an
explicit private destination outside the blog root (or inside
.blogdawg/exports/ after creating that private directory):

```sh
blogdawg leads export --root blog --out /private/tmp/blogdawg-private-leads.csv
```

Never commit or publish exports. The preview CLI lists counts and metadata
without printing email addresses.

## Generate and share a useful infographic

By default, published articles get an automatic visual summary derived from substantive
sections, or from an explicit content/infographics/slug.json file. The inline
figure uses responsive semantic HTML so labels and explanations stay readable
on a phone. Standalone files include inline SVG, Pinterest PNG/SVG1000x1500,
X PNG/SVG1200x675, and caption/source text. Review the generated graphic for accuracy;
set `article.infographic` to `false` to disable it. The X layout selects up to three
points and identifies that selection when the full summary has more.

PNG exports prefer the packaged Noto Sans fonts, avoiding a system-font scan
when those fonts cover the text. Text outside their coverage retains system-font
fallback; available fallback fonts still depend on the host. If packaged fonts
cannot be read, the renderer keeps its previous system-font behavior.

```sh
blogdawg infographic useful-article --root blog --dry-run --json
blogdawg infographic useful-article --root blog --data reviewed-visual.json --out assets
```

JSON shape:

```json
{
  "title": "The useful article process",
  "subtitle": "From a clear question to a useful next step",
  "items": [
    { "title": "Name the question", "body": "Use the reader's own words." },
    { "title": "Show your evidence", "body": "Preserve the sources beside the claims they support." }
  ],
  "sources": ["https://example.com/source"]
}
```

Imports pin a digest of the current article. After editing the article,
review the visual copy and import it again. A stale pinned import fails;
--refresh-source --data explicitly confirms a deliberate reviewed rebinding.
The tool validates and renders approved text; it cannot independently prove
that arbitrary supplied claims or citations are true. No new statistics,
provider spending, social posting or guaranteed backlink value is introduced.

## Read the SEO report

```sh
blogdawg check --root blog
blogdawg check --root blog --json
blogdawg check --root blog --strict
```

Reports group local green checks, amber editorial suggestions, red publishing
failures, and unknown live checks. Each issue includes a concrete next step.
Rules carry a version and primary Google documentation sources. Updating
Blog Dawg updates its versioned rule implementation; there is no opaque
self-modifying remote rules service. Indexing, rankings, field Core Web Vitals,
actual backlink value and external delivery require separate live evidence.

## PDF, listening, and AI reading tools

Every article can offer a real build-generated PDF and optional browser narration.
All editions share these utilities, controlled through the existing CLI:

```sh
blogdawg config set site article.downloadPdf true --root blog
blogdawg config set site article.listen true --root blog
blogdawg config set site article.aiLinks true --root blog
blogdawg config set site article.aiPrompt '"Read {url} by {brand}. Summarize {title}, cite sources, and say when you cannot access the page."' --root blog
blogdawg build --root blog --out dist
```

Each switch accepts `false`. An empty `article.aiPrompt` restores the default;
placeholders are `{title}`, `{brand}`, and `{url}`. AI destinations are fixed to
ChatGPT and Claude. The prompt is visible before use, with a copy fallback if
an external service changes its prefill behavior. Account/sign-in and external
web access are controlled by those services. These are reader conveniences,
not a mechanism to influence rankings or force citations.

Listening uses the reader's browser voice, starts only on request, and supports
pause/resume, stop and speed selection. Available voices and pronunciation depend
on the browser/device. It reads the authored article, not injected ads or forms.
This is browser narration, not an MP3 download or a generated recording. The PDF
contains the article and its source link, without page navigation or lead forms.

Run `blogdawg check --root blog --json` before publication; its `seoChecks` and
`seoSummary` fields include the SEO/AEO audit. Consult `docs/seo-aeo-readiness.md` for the deployment checks
that cannot be proven from a static local build.
