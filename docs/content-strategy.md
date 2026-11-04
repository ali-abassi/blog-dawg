# CLI content strategy

Blog Dawg now turns a publication's editorial choices into a reviewable work queue. `strategy.json` holds target queries, intent, article/hub assignments, audience, original angle, reader questions, evidence tasks, source URLs and a relevant reader resource. It is not copied into the generated site.

The plan is deliberately separate from the articles. A query is an editorial hypothesis until researched; a listed evidence task or URL is not proof. No search volume, ranking forecast, CTR benchmark or generated factual article is invented.

## Start with your existing articles

```sh
blogdawg strategy init --root blog
blogdawg strategy set publishing-checklist --root blog \
  --query "blog post publishing checklist" --intent informational \
  --audience "Independent publishers" \
  --angle "Verify the reader promise with an annotated worked example" \
  --questions '["Does the article answer the title?","Can the main claim be verified?"]' \
  --evidence '["Annotate one original before-and-after article and verify every claim."]' \
  --resource "A reusable pre-publication checklist"
blogdawg strategy audit --root blog
```

`init` seeds article, format and hub references. It leaves the query, angle, audience and evidence blank. Existing titles are not silently promoted into researched queries. `set` patches existing topics or creates a planned topic; use `--hub`, `--format` and eventually `--post` to map a new topic. `--post` must refer to an existing article, and hub keys must exist in the site configuration.

Supported formats: `essay`, `how-to`, `comparison`, `alternatives`, `examples`, `glossary`. Intent: `informational`, `commercial`, `transactional`, `navigational`. Array flags contain JSON string arrays. Alternatively pass `--data '<topic JSON>'` or `--file topic.json`. Do not combine those input modes. All mutations support `--dry-run`.

`strategy get [id]` and `strategy list` inspect the saved plan. `strategy import --file plan.json` validates a full version-1 plan; replacing an existing plan requires `--replace`. For removal, edit an exported plan and explicitly import the replacement. All commands support `--json` with native nested objects.

Renaming or removing an article or hub does not lock you out of an existing plan. The audit flags stale assignments; inspect them with `get` and repair one at a time with `set <id> --hub <current-key>` or `--post <current-slug>`. Pass an empty string to clear an assignment. Other topics and research remain saved. Newly supplied references and full imports still require existing targets.

## Work from a brief

```sh
blogdawg strategy brief content-brief --root blog
blogdawg strategy links --root blog
mkdir -p ../editorial-private
blogdawg strategy brief content-brief --root blog --out ../editorial-private/brief.md
blogdawg strategy report --root blog --out ../editorial-private/strategy.html
```

Briefs include reader questions, original contribution, evidence to gather, format-specific sections, infographic guidance, the resource/opt-in promise, overlap review and next actions. They are deterministic planning documents, not finished copy. A complete planned topic receives an explicit research-and-draft action. Exporting a brief does not call a model or publish a post. Use the existing `new post --template` and `post update` commands once the research is ready, then map it with `strategy set <id> --post <slug>`.

A mapped draft keeps an explicit editorial review action until you decide to publish. The HTML report includes the same format outline and infographic guidance. Briefs start open for reliable direct links and reloads; native collapse controls let you fold completed reviews away.

The HTML report is a read-only private review artifact. It shows the next actions, query-to-article map, hub coverage, expandable briefs and contextual link opportunities. It has no remote scripts or analytics. Brief/report export rejects the blog root, symlink paths, destinations reachable through static asset aliases and recognizable existing publishing output; the destination must otherwise be a directory you keep private. These files are not encrypted, and the CLI cannot identify every unrelated host's public directory. Existing output requires `--replace`. Plans are bounded to 2 MiB and exported artifacts to 64 MiB; unresolved or cyclic static asset trees fail safely rather than assuming the destination is private.

The audit uses actual rendered publication eligibility: `published` means retained by the local renderer, not deployed or indexed. `planned`, `draft`, `noindex` and `blocked` remain distinct. `planningComplete` describes supplied inputs and the topic map only. `--strict` exits nonzero whenever the strategy still has findings, including planned drafting work. Priorities order local dependencies and gaps; they are not forecasts of traffic or business return.

## Contextual links

Suggestions quote a real source paragraph and an existing retained destination. They exclude self-links, existing body links, drafts, noindex pages, failed publication gates and off-site canonical targets. The English lexical heuristic requires at least two distinct matching query/title terms in one paragraph. It can miss relevant relationships and can suggest weak ones; review the paragraph, destination and draft anchor before editing. Same-hub membership alone does not create a recommendation. Counts cover authored body links, not every navigation/archive link. Zero incoming body links does not prove a technical orphan.

## Analyze observed search data

```sh
blogdawg strategy performance --root blog \
  --file ../editorial-private/current-pages.csv \
  --previous-file ../editorial-private/previous-pages.csv \
  --current-start 2026-09-29 --current-end 2026-10-12 \
  --previous-start 2026-09-15 --previous-end 2026-09-28 \
  --search-type web --json
```

Export matching Search Console tables and supply their actual dates/type. The analyzer returns observed visibility/decline review queues with the source hash and dimensions. Comparisons require equal-duration, nonoverlapping windows and matching explicit search type. Filters still require your verification. Missing rows stay unknown. It never joins a Queries table to a Pages table to manufacture attribution. The planning HTML report does not include CSV analysis; run `performance` for that separate evidence. See [accepted CSV shapes and metric limits](search-performance.md).

Omit `--json` for a readable evidence report: supplied periods, each recommendation's query/page URLs, observed clicks/impressions/CTR/position, matched previous metrics, reason, next action and interpretation limits. It uses the same calculations as JSON.

## Included demonstration

`examples/showcase-blog/strategy.json` is a fictional editorial plan for Harbor Notes, created through the CLI. It maps three existing sample articles and two proposed articles. The readability field test intentionally lacks an angle and evidence plan. Queries and demand are unvalidated; no Search Console results or reader-study results are included. Regenerate the private report with the command above using `--root examples/showcase-blog`.

Passing local checks does not prove indexing, rankings, original evidence or improved conversion.

For accepted Search Console CSV formats in an installed package, run `blogdawg help performance --json`.
