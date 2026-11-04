# CLI reference

The CLI now manages site configuration, authored articles/pages, biographies, assets and supported template overrides. Authors still create Markdown, artwork, CSS and HTML as local source inputs, but placement/import/export goes through a narrow validated CLI. Dataset authoring remains a structured source-input workflow rather than an arbitrary filesystem editor.

## Entry points

```sh
blogdawg config get site
blogdawg config get site brand.accent
blogdawg config set site siteName '"My publication"'
blogdawg config set site brand.accent '"#185bc4"'
blogdawg config set site nav.links '[{"label":"All stories","href":"/blog/"}]'
blogdawg config set site 'nav.links[0].label' '"Stories"'
blogdawg config set site authors '[{"id":"maya","name":"Maya Chen","role":"Editor","bio":"What I work on."}]'
blogdawg config set site hubs '[{"key":"category/guides","name":"Guides","blurb":"Practical, source-grounded guides.","published":true}]'
blogdawg config set site article.contents false
blogdawg config set site article.infographicPosition '"article-end"'
blogdawg config set site home.coverStrip 3 --dry-run
blogdawg config unset site brand.logo
blogdawg config validate all
```

`site`, `growth` and `images` are allowlisted targets for `blog.config.json`, `growth.json` and `images.json`. The exact filenames are accepted aliases; arbitrary paths are rejected. The `site` target is the default when omitted, but explicit target names make scripts clearer.

Set values must be JSON, including quoted strings, numbers, booleans, arrays and objects. Pass one positional JSON value, `--value <JSON>`, or `--value-file <local.json>`. Dotted object paths and zero-based array indexes work; bracket syntax is also supported. An array index equal to its length appends an item. Gaps, negative indexes, scalar traversal and prototype-related property names are rejected. Unsetting an array item removes it and shifts following indexes. Optional missing growth/image files start with an empty valid catalog.

The existing site/growth/image validators remain the source of truth. Schema-owned nested objects reject unknown keys as well as top-level typos; unsupported mutation flags also fail. Intentional record maps retain custom verification providers, social platforms and template-family names. Legacy `hubs[].kind` is accepted when it matches the key prefix, and `analytics.provider` remains descriptive legacy metadata (the snippet controls output). A site candidate is staged privately and checked through `loadConfig`; it does not temporarily replace the active configuration. Unsupported schema fields fail validation rather than gaining behavior merely because this command can write JSON. For example, article settings require the article schema integrated in this release.

`--dry-run` validates a mutation/import/export without changing files. Set/unset preserve other raw properties; import replaces the complete selected configuration. Nothing automatically rebuilds or publishes a site.

```sh
blogdawg config import site --file ./my-site.json --dry-run
blogdawg config import site --file ./my-site.json
blogdawg config export site --out ./site-backup.json
blogdawg config set site authors --value-file ./authors.json
```

Exports require a new explicit destination file, use permissions `0600`, and never print its contents. Imports can replace a malformed live configuration after validating their complete replacement. The CLI rejects symlink targets and aborts if the target changes during the command. Atomic replacement occurs only after candidate validation.

Get output is a redacted view: credential-like fields, recognized credential strings, URL credentials, query values and fragments are hidden. Plain unrelated values are preserved exactly. With `--json`, `data.value` contains the typed JSON value directly; objects and arrays require no second decoding step. For an exact complete backup, use export and protect the resulting file. Validation is local schema validation; run `blogdawg check` for referenced files, links, content quality and rendering gates.

## Central offers, forms and article images

Dedicated commands are the convenient authoring interface. Generic config offers validated access to every schema-supported field and complete catalog import/export.

```sh
blogdawg campaign set checklist --title "The publishing checklist" \
  --body "A practical review before you publish." --href /blog/checklist/ \
  --label "Get the checklist" --slot mid-article
blogdawg campaign preview --post a-useful-guide
blogdawg optin set --title "Get the checklist" --body "Keep the practical steps." \
  --button "Get the checklist" --privacy /blog/privacy/ \
  --endpoint /__blogdawg/leads --resource /blog/checklist.pdf
blogdawg config set growth optins.0.consentText '"I agree to the privacy policy."'
blogdawg config set growth optins.0.assurance '"One useful email at a time."'
blogdawg config set growth optins.0.benefits '["A printable checklist","Examples you can adapt"]'
blogdawg image set process --src /blog/process.svg --alt "The four stages of publishing" \
  --caption "Plan, draft, review, publish." --post a-useful-guide
blogdawg config get growth
blogdawg config export images --out ./image-catalog.json
```

The extended opt-in fields (`consentText`, `assurance`, at most four `benefits`) must exist in the integrated growth schema. Local collection stays explicitly opt-in with `serve --collect-leads`; it saves consented preview requests on this computer, sends no email and creates no provider subscription. Native external forms depend on the configured provider accepting the request. A successful config mutation does not prove provider delivery or a working external integration.

## Existing authored articles and pages

```sh
blogdawg post get a-useful-guide
blogdawg post update a-useful-guide --title "A clearer article title" \
  --description "What the reader can accomplish." --body-file ./revised-body.md --dry-run
blogdawg post update a-useful-guide --author maya --hubs category/guides \
  --tags "publishing,quality" --featured true --popular false \
  --cover /blog/cover.svg --cover-alt "An annotated process diagram" --cover-kind image
blogdawg post update a-useful-guide --updated 2026-10-23 --draft false
blogdawg page get about
blogdawg page update about --title "About our publication" \
  --description "Who writes this publication." --body-file ./about-body.md --draft false
```

Post metadata flags cover every field currently read by the article loader:

| Front matter | CLI flag |
| --- | --- |
| `title`, `description` | `--title`, `--description` |
| `author` or `authors` | `--author` or `--authors`; comma-separated existing author IDs; one replaces the other |
| `hubs` | `--hubs`; comma-separated configured hub keys |
| `date`, `updated` | `--date`, `--updated`; real `YYYY-MM-DD` dates |
| `draft`, `noindex`, `featured`, `popular` | Matching flag with explicit `true`/`false`; bare flag means `true` |
| `cluster`, `template`, `tags` | Matching flag; tags are comma-separated |
| `canonicalUrl` | `--canonical-url` |
| `cover`, `coverAlt`, `coverKind` | `--cover`, `--cover-alt`, `--cover-kind` (`image`/`text`) |
| `howMade` | `--how-made` |

Standalone pages support their currently parsed metadata (`title`, `description`, `draft`) and `--body-file`. Bodies come from regular local UTF-8 Markdown files and replace the existing body; do not include front matter in those files. `post get` and `page get` return structured metadata plus complete `body` and `source` strings. Updates preserve other metadata, normalize line endings to LF, validate before atomic replacement, and never create a missing document. Slugs cannot traverse directories; escaping symlink paths are rejected. Unknown flags fail rather than disappearing.

Dates change only with explicit flags. Editing the body/title/description preserves `updated` and reports that fact. The command rejects nonexistent dates and an update earlier than publication; the existing content gates still handle freshness/future-date policy. No edit automatically claims a newer review date, improved SEO score, provider delivery or successful publication. Existing infographic source digests may become stale after a body change; `blogdawg check` reports that, and the infographic must be reviewed/regenerated deliberately.

## File import/export without hand placement

```sh
blogdawg file list
blogdawg file get author maya --json
blogdawg file get template post.html --json
blogdawg file list template
blogdawg file import author maya --from ./maya-bio.md --replace
blogdawg file import page contact --from ./contact-with-frontmatter.md
blogdawg file import asset images/process.svg --from ./process.svg
blogdawg file import asset resources/checklist.pdf --from ./checklist.pdf
blogdawg file import asset custom.css --from ./custom.css
blogdawg file import template site.html --from ./site-shell.html --dry-run
blogdawg file import template site.html --from ./site-shell.html
blogdawg file export asset resources/checklist.pdf --out ./checklist-backup.pdf
```

The four surfaces are narrowly mapped: `author` to `authors/<configured-id>.md`, `page` to `content/pages/<slug>.md`, `asset` to `static/<safe-relative-path>`, and `template` to an override the existing renderer actually reads. Import creates missing permitted directories, rejects symlinks/traversal, validates before writing, and requires `--replace` for an existing destination. Export writes exact stored bytes to an explicit output file and also requires `--replace` to overwrite. Atomic writes use mode `0600`; `--dry-run` writes no file or directory. List reports paths/presence/size only. `file get` reads an existing stored file as UTF-8 text or base64 for binary assets, returning `encoding`, `content` and numeric `bytes`. Built-in shell rendering is controlled by the shipped edition; template reads refer to owner-created overrides.

Biographies can be plain Markdown; the CLI adds the empty frontmatter envelope required by the author loader. Standalone pages require `title` and `description` frontmatter. Text inputs must be valid UTF-8 without NUL bytes. Authored text/templates are limited to 2 MiB; static assets are limited to 20 MiB. Static imports accept images including SVG, fonts, CSS, media, and document/resource formats (`pdf/txt/md/csv/json/xml`). Executable HTML/JavaScript files are not generic static asset inputs. SVG and owner-authored templates/CSS are allowed as explicit user inputs; import parses/places them without executing their contents.

Shell overrides are `site/home/post/hub/author/tag/family/row/page/404.html`; supported built-in family templates and safe `.html` paths declared by custom families are also accepted. A shell needs raw `{{{head}}}` and `{{{main}}}` placeholders. The import checks template syntax; `blogdawg check` still evaluates the rendered publication. There is no separate automatic root CSS override loader: import CSS as a static asset and include its stylesheet link in an owner-authored shell override. Generated CSS tokens and built-in themes continue to follow site configuration.

## Coverage matrix and remaining limits

| Surface | CLI management | Scope / remaining file inputs |
| --- | --- | --- |
| Site identity, origin, base path, language, footer, theme | `config get/set/unset/import/export/validate site`; theme commands | Schema-supported fields only |
| Brand tokens/logo references | `config ... site brand.*`; `file import asset` | Artwork creation remains a local source input; placement is handled by CLI |
| Navigation and home modules | `config ... site nav.*`, `home.*` | Arrays support replacement, indexed updates, append/remove |
| Authors and author profile metadata | `config ... site authors`; `file import/export author` | Plain Markdown biographies are wrapped into the author loader's frontmatter envelope |
| Topics/hubs | `config ... site hubs` | Includes labels, text, accents, facts, examples, cover and link metadata |
| Publisher, public verification, CTA, host paths, analytics, template minima | `config ... site` | Credentials are not required/managed; analytics snippets remain an intentional advanced input |
| Reading contents and infographic placement | `config ... site article.*` | Controlled by the integrated article schema |
| Central promotions, forms and image slots | Dedicated commands plus `config ... growth/images` | Asset files must exist; collection/provider behavior is checked separately |
| Existing authored posts | `post get/update`; `new post` for creation | Body supplied by local Markdown file; all currently read metadata flags covered |
| Authored standalone pages | `file import page` to create; `page get/update`; `file export page` | Import requires title/description frontmatter; `new page` still means a generated family row |
| Built-in templates | `theme list/use/preview`; `file import/export template` for supported overrides | Owner-authored custom HTML/CSS remains code customization; import validates syntax/placeholders but does not execute code |
| Custom family declarations and minimums | `config ... site families/templates`; `file import template <configured-template.html>` | HTML is authored locally and imported into its declared override path |
| Datasets and generated content | `list rows --json`, `generate`, `new page --data` | List exposes normalized row data and source location; replace a dataset through validated generate using local JSON/CSV |
| Infographics | Existing infographic commands | Source-bound spec, review and generation remain separate from changing display placement |
| Lead exports | Existing `leads list/export` | Metadata by default; explicit private CSV export for collected addresses |

Artwork, custom HTML/CSS and structured datasets are authored locally, then imported through the CLI.

## JSON responses

Configuration values are typed JSON rather than JSON strings. Inventory counts,
byte lengths, availability flags and writing scores use their native number or
boolean types. Use `help --json` for command and documentation discovery.
