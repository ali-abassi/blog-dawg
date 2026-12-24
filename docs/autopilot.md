# Autopilot

`blogdawg autopilot` researches what your blog should write about from your own data. It then
researches, writes, checks, illustrates and publishes each post. A post goes live only when it
passes every check. A draft that never passes is kept for inspection and never added to the blog.

```sh
blogdawg autopilot init --root blog      # writes autopilot.json (audience, offer, voice)
blogdawg autopilot ideas --root blog     # what it would write, and why
blogdawg autopilot run --root blog       # research, write, check, illustrate, publish
blogdawg autopilot status --root blog
blogdawg autopilot schedule --root blog  # a GitHub Actions workflow that runs it on its own
```

## Why it is built this way

Autoblogging tools follow a known curve: traffic climbs for two to six months, then falls off a
cliff after a Google core or spam update. Users report the same causes:

- volume over value;
- near-duplicate posts once the tool runs out of ideas;
- thin pages that say what every other page says;
- hidden links back to the vendor.

What lasts is fewer, genuinely useful pages built on first-party data and published at a steady
pace. Sources: [Gagan Ghotra's audits of six clients on scaled AI content platforms](https://gaganghotra.com/notes/scaled-ai-content-tools-problems-2026/) (June 2026) and [the Outrank autoblogging backlash](https://pikaseo.com/articles/outrank-ai-autoblogging-backlash-2026) (February 2026).

So the autopilot:

- writes only from evidence;
- rejects ideas it cannot answer better than the existing pages;
- refuses to duplicate a post;
- grounds every figure in a source or your data;
- paces itself (`maxPostsPerWeek`, default 3);
- names no tool in your posts.

## Where ideas come from

| Evidence | Source |
|---|---|
| Google queries the blog already appears for | the latest `search-console pull` |
| Questions answer engines answered while citing someone else | the latest `citations check` |
| Your plan and buyer questions | `strategy.json` and `questions.txt` |
| Questions real people asked | Reddit, Quora, Hacker News, Stack Exchange and Indie Hackers threads, found with Exa. Each question must quote the thread verbatim. |
| What only you can answer | your datasets in `content/data/*.json` |

Perplexity's decision model (`pplx-decider-latest`) scores every idea in one request. Its
answers are probabilities, not text:

- fit to your audience;
- whether you can beat the existing answers;
- evidence of demand;
- already covered by a post;
- needs high-stakes advice;
- best format;
- search intent;
- which hub it belongs in.

Off-audience, covered, risky or low-value ideas are rejected with the reason. The idea book is
`autopilot-ideas.json`. It is committed, so scheduled runs remember what they wrote or rejected.

## How a post is made

1. **Research:** STORM-style perspectives (beginner, practitioner, skeptic, buyer), with five
   Exa searches and up to 12 pages, at most 2 per site.
   - The writer extracts facts. Each fact must carry a verbatim quote that is found in the
     fetched page; facts whose quote is not found are dropped.
   - The decision model then confirms that each quote supports its claim.
   - It also picks which of your datasets help, and the relevant rows go in.
2. **Brief:** the direct answer, what this page adds that the top pages lack, the outline,
   follow-up questions and internal links (only real pages).
   - The writer offers five titles; the decision model picks the one a searcher would click
     that the article actually delivers.
3. **Draft:** answer first, with sections that stand alone. Sources are linked inline, your
   data is used, and the post ends with an FAQ. There is a banned-phrase list and one caveat
   at most.
4. **Checks:** every round runs all of these.
   - **Deterministic:**
     - word count and the opening answer;
     - sections and FAQ;
     - banned AI phrases and stacked caveats;
     - every external link is a researched source and every internal link a real page;
     - every percentage, price, decimal or number over 12 appears in the evidence;
     - no raw HTML and no `javascript:` or `data:` links, since the writer reads fetched pages;
     - title and description length;
     - Blog Dawg's own `check` gates on the site with the post in it.
   - **Claim audit:** the writer lists every checkable claim, and the decision model checks
     each one against the facts and your data.
   - **Editorial rubric:** the decision model scores answer-first, information gain against
     the competitor pages, specificity, voice, structure and audience fit (anchored 4-level
     rubrics). It also gives the probability of unsupported facts, AI-speak, helpfulness,
     publish-readiness and an honest title.
5. **Editor-in-chief:** a draft that passes every other check is reviewed by a different, stronger
   model (OpenAI `gpt-5.5` by default when `OPENAI_API_KEY` is set and the writer is not OpenAI).
   It returns publish or not, plus specific problems (quote, issue, fix, severity). Major problems
   go back to the writer. In the 2026-11-03 eval it caught a self-contradiction that the decision
   model scored as correct. Set `BLOGDAWG_REVIEWER=provider:model` to choose, or `none` to skip.
6. **Revise:** failures go back to the writer as specific fixes, for up to 3 revisions. The
   best passing draft wins.
7. **Cover:** the writer turns the brief's scene into a prompt, and GPT Image 2.5 Flare draws
   it. Sharp makes a 1200×675 WebP under 200 KB. The decision model looks at the picture for
   text or logos (at most 0.35), defects (at most 0.35), relevance (at least 0.4; a photo cannot show an abstract subject without screens) and quality (at least 0.6), and checks the alt text, with up to 3 tries.
   A post publishes without a cover rather than with a bad one.
8. **Publish:** the post is written to `content/posts/<slug>.md` with `draft: false`, an
   honest `howMade` line and the cover. Build and deploy as usual, then run `indexnow submit`.

## Calibration (2026-11-03)

| Draft on the same question | Info gain | Specificity | Voice | Claims unsupported | Result |
|---|---|---|---|---|---|
| Evidence-free roundup written by the same model | 0.67 | 0.56 | 0.68 | 23 of 28 | fails |
| Autopilot draft | 0.83 | 0.81 | 0.90 | 0 of 29 | passes |

The thresholds sit between the two: information gain 0.75, specificity 0.70, voice 0.75, other
rubric items 0.62, mean 0.72. The single "anything unsupported?" question rated the invented
roundup only 0.26 likely to be wrong, so the per-claim audit is what blocks invented features.

## How the prompts are built

Every instruction the autopilot sends lives in `packages/cli/src/core/autopilot-prompts.ts`.
They follow one house pattern, from OpenAI's GPT-5 guide, Anthropic's prompting guide and
DeepSeek's API docs (checked 2026-11-03):

- The outcome comes first, then the rules, with a reason where the reason helps.
- Long material (sources, facts, data) goes first in XML-style tags, and the task comes last.
- Every JSON answer has a concrete example, which DeepSeek's JSON mode needs.
- Each step sets its own reasoning effort: low for search planning and line edits, max for the
  draft.
- An empty answer (the budget used up by thinking) retries once with more room.

The pipeline around the prompts matters as much as the wording.

- **The brief works the answer out first.** It states the question's exact scope and an
  analysis of the in-scope evidence before the direct answer.
- **The writer prompt is short.** It covers answer first, exact scope, evidence only, own data
  where it answers the question, structure and links.
- **A surgical line edit removes machine-writing patterns.** `style-lint.ts` flags the exact
  sentences: contrast formulas ("not X but Y", "X, not Y"), em dash runs, significance padding,
  "-ing" commentary tails, AI vocabulary and title-case headings. The editor returns one
  replacement per sentence. Code swaps it in only if every link, number and quotation
  survives, so the article's depth and rhythm stay.
- **Unsupported claims and unsourced numbers are fixed the same way, in place.** The editor may
  only delete. A full rewrite would invent new claims as fast as it removed old ones.
- **Titles and descriptions are fixed in code.** A body revision cannot change them.

### What the evaluation showed (2026-11-03)

The method: three questions from a real publication about ad research (a tool comparison, a data question about beauty ads, a
how-to), with identical research reused through `--research-from`. Final drafts were compared
on machine-writing patterns, the rubric and claim audit, and blind pairwise verdicts from the
decision model and from GPT-5.5, each in both orders.

- **A long style sheet in the writer prompt lost.** It removed the patterns but made the prose
  flatter and more uniform. It also pushed the writer into exhaustive, tangent-heavy articles
  ("overstuffed", in GPT-5.5's words). Both judges preferred the original short prompt.
- **The original prompt's drafts carried the patterns:** 4-9 contrast formulas and 6-14 em dashes
  per 1,000 words. The surgical edit brings that to at most one formula and two em dashes,
  without changing what the judges liked.
- **Right facts, wrong conclusion was the biggest risk.** Twice the beauty draft answered with
  formats whose long-running examples came from other categories. Every fact checked out; the
  inference did not. The `answer_correct` check scored the correct answer 0.96 and three flawed
  ones 0.75-0.87, so it must reach 0.9.
- **GPT-5.5 has a strong position bias.** It often picks "draft 2" in both orders. Judge both
  orders, and treat a split as a tie.

To evaluate a prompt or model change, rerun the writing on saved research:

```sh
blogdawg autopilot run --root blog --idea <id> --research-from .blogdawg/autopilot/runs/<time>/<id> --skip-images --force
```

## Models and keys

| Job | Default | Key |
|---|---|---|
| Writer | DeepSeek `deepseek-flash`, else OpenAI `gpt-5.5`, else OpenRouter | `DEEPSEEK_API_KEY`, `OPENAI_API_KEY`, `OPENROUTER_API_KEY`, or `BLOGDAWG_LLM_BASE` + `BLOGDAWG_LLM_KEY` + `BLOGDAWG_LLM_MODEL` |
| Editor-in-chief review | OpenAI `gpt-5.5` (a different model from the writer) | `OPENAI_API_KEY`; `BLOGDAWG_REVIEWER` to override or `none` |
| Decisions | Perplexity `pplx-decider-latest`. Without the key, the writer answers the same questions; image checks then need the key. | `PERPLEXITY_API_KEY` |
| Research | Exa search with page text | `EXA_API_KEY` |
| Cover | OpenAI `gpt-image-2.5-flare`, else OpenRouter `google/gemini-3.1-flash-image` | `OPENAI_API_KEY` / `OPENROUTER_API_KEY` |

Pin the writer in `autopilot.json` with `"writer": "openai:gpt-5.5"` or `"deepseek"`.

## autopilot.json

| Field | Default | Meaning |
|---|---|---|
| `audience`, `offer`, `offerUrl` | inferred by `init` from the site | who the posts are for, and the natural next step |
| `voice` | plain, specific, confident | the house voice |
| `avoid` | inferred | topics or claims never to write |
| `publish` | `auto` | `draft` writes passing posts as drafts instead |
| `postsPerRun` / `maxPostsPerWeek` | 1 / 3 | steady pacing |
| `minWords` | 900 | the floor for real substance |
| `writer` | `auto` | see above |
| `images`, `imageStyle` | `true`, editorial photograph | cover generation |
| `excludeDomains` | none | never research from these |
| `researchSeeds` | none | phrases that steer the community-question search |
| `howMade` | "Researched from {sources} sources{data}, with every figure checked against its source." | the reader-facing method line |

## Running on a schedule

`blogdawg autopilot schedule --root blog [--days mon,wed,fri] [--hour 14] [--deploy "npm run deploy"]`
writes `.github/workflows/blog-autopilot.yml` in the project. The workflow:

1. refreshes Search Console data (if `GSC_SERVICE_ACCOUNT_JSON` is a secret) and AI citations;
2. runs the autopilot;
3. commits new posts, covers and the idea book;
4. deploys (if `--deploy` is given), then submits to IndexNow;
5. uploads the run folder as an artifact.

It needs Blog Dawg installed in the project (`blogdawg add`).

## Files

- `autopilot.json`: settings (commit).
- `autopilot-ideas.json`: the idea book (commit).
- `.blogdawg/autopilot/runs/<time>/<idea>/`: research, brief, every draft, every check, the
  claim audit and cover attempts (local; uploaded as a CI artifact).
