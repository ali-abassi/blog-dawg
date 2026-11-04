# Results loop

Four commands tell you whether the blog is being found, and what to do next. Each one
reports what it measured and how; none of them edits content.

```sh
blogdawg search-console pull --root blog          # Google: clicks, impressions, position per page
blogdawg search-console inspect --root blog       # Google: is the blog indexed at all?
blogdawg citations check --root blog              # ChatGPT search, Perplexity, Gemini: who they cite
blogdawg indexnow submit --root blog              # Bing and other IndexNow engines: what changed
blogdawg results --root blog                      # one review list from all of the above
```

Results are saved in `<blog>/.blogdawg/results/` (keep `.blogdawg/` out of git). Each run
is compared with the previous one.

## Search Console

`search-console pull` reads the blog's own URLs from the Search Analytics API for two equal
windows (default: the last 28 days of final data, ending three days ago, and the 28 days
before). It writes the CSVs that `strategy performance` reads, runs that review, and saves
`pull.json` for `results`.

- **Credentials:** a service-account key (`--credentials key.json` or
  `GOOGLE_APPLICATION_CREDENTIALS`) added as a user of the Search Console property, or your
  own Google login:
  `gcloud auth application-default login --scopes=https://www.googleapis.com/auth/webmasters.readonly,https://www.googleapis.com/auth/cloud-platform`.
  Credentials are read from disk, used for one access token and never written.
- **Quota project (personal logins only):** Google counts API use against a Cloud project.
  Run `gcloud auth application-default set-quota-project <project-id>` once, or pass
  `--quota-project` / set `GOOGLE_CLOUD_QUOTA_PROJECT`. Enable the Search Console API on that
  project (`gcloud services enable searchconsole.googleapis.com --project <project-id>`).
- **Empty windows:** a blog with no impressions is reported as such, with the whole site's
  totals for context, instead of failing.
- **Property:** the domain property (`sc-domain:example.com`) or the longest URL-prefix
  property covering the blog is chosen automatically; `--site` picks one.
- **Scope:** rows are filtered to pages under the blog's origin and base path.
- **Is Google indexing it?** `search-console inspect` asks Google's URL Inspection API about
  the blog home and the five newest posts (or `--url`): indexed, crawled, or unknown to Google,
  last crawl and Google's chosen canonical.
- **Sitemaps:** `search-console sitemaps` lists what the property has submitted and whether
  Google read it; `--submit` submits the blog sitemap. Submitting needs write access: log in
  with the `https://www.googleapis.com/auth/webmasters` scope, or use a service account with
  Owner or Full permission.
- **Not in the API:** Google's Generative AI report (AI Overviews and AI Mode impressions)
  is export-only. Import it with `blogdawg ai-performance`.

## AI citations

`citations check` asks each question on every engine whose key is set and records which
URLs each answer cited.

| Engine | Key | What it is |
| --- | --- | --- |
| `openai` | `OPENAI_API_KEY` | Responses API with `web_search` (default model `gpt-5.5`, `--openai-model`) |
| `perplexity` | `PERPLEXITY_API_KEY` | Agent API (`--perplexity-preset`, default `low`) |
| `gemini` | `OPENROUTER_API_KEY` (or `GEMINI_API_KEY`) | Gemini grounded on Google Search. Through OpenRouter it uses native Google search on `google/gemini-3.5-flash` (about $0.10 an answer; 3.8 Flash does not search natively there yet). The direct Gemini API defaults to `gemini-3.8-flash`. `--gemini-model` overrides either. Google's redirect links are resolved to the real pages. |

Questions come from `strategy.json` topics (each topic's `query`, with its `post` as the page
that should be cited), from `--queries file.txt` (one question per line; add a tab and a post
slug to name the page that should answer it), or from `--from-posts` (each published title).

For each answer it records:

- whether a blog page or another page on your site was cited, and its position among the citations;
- whether the target post was cited;
- whether your brand was named;
- the other domains cited instead;
- whether the engine read your site but cited someone else;
- the provider-reported cost, where the provider reports one.

Each answer is a sample: consumer apps vary by account, place and time, and API search tools
approximate rather than reproduce ChatGPT, Perplexity and AI Overviews. Repeat runs before
concluding anything. `--dry-run` lists the checks without calling anyone.

## IndexNow

```sh
blogdawg indexnow init --root blog      # once: writes static/<key>.txt
# build and deploy
blogdawg indexnow submit --root blog    # after each deploy
```

The key file is served under the blog path, so the key can only submit blog URLs. `submit`
fetches the live key file and refuses if it is not deployed yet. It then reads the live
sitemap and submits only URLs that are new, changed (`lastmod`) or removed since the last
accepted submission. `--all` resubmits everything; `--dry-run` shows the list. Bing, Yandex,
Seznam, Naver and other participating engines share submissions. **Google does not use
IndexNow**; it reads the sitemap.

## Results

`results` reads the saved data and lists review actions per published post:

| Section | When |
| --- | --- |
| Questions answered without you | An engine answered a target question and cited other sites. Names the post to strengthen: the mapped one, or the closest post by title (words weighted by rarity across the blog) when the question is unmapped. Otherwise suggests writing the page. |
| Seen but not clicked / Losing clicks | Search Console's visibility and click-decline reviews from `strategy performance`. |
| Cited by AI answers | Keep these accurate; a stale cited page is the easiest one to lose. |
| Nobody finds these | Published 90+ days ago with no Google impressions in the last pull. Improve, merge or noindex: Google's scaled-content policy targets pages like these. |
| Not yet sent to IndexNow | Published but missing from the last accepted submission. |

The actions are review prompts with their evidence attached, not automatic changes.
