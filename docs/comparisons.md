# Comparison drafts

`blogdawg compare <family> --items <slug-a>,<slug-b>[,<slug-c>...]` creates a Markdown working draft using 2–8 explicitly selected, retained directory entries. It includes recorded best-for and pricing claims, comparable fact labels where available, snapshot dates, sources, explicit unknowns, and research tasks. It does not choose products, test them, verify claims, generate all pairings, or publish anything. Draft, noindex, missing, and gate-omitted entries are rejected. Facts with matching labels are not necessarily measured on the same basis.

```sh
blogdawg compare tools --items alpha,beta --root ./my-blog
blogdawg compare tools --items alpha,beta --review ./review.json --out /tmp/tools-comparison.md --root ./my-blog
blogdawg compare tools --items alpha,beta --out /tmp/tools-comparison.md --dry-run --root ./my-blog --json
```

`--json` returns the structured items, review, and Markdown in the command envelope. `--out` exports a private Markdown draft outside the blog root and publishable static/build output; the parent directory must exist. Existing files are protected unless `--replace` is supplied; source files cannot be replaced. `--dry-run` validates an export without writing it. Copy the reviewed material into the site's normal post authoring workflow and run its publication checks.

An optional `--review` file records editorial research. It must name exactly the selected slugs, with at least one evidence record per item. Dates must be valid and no later than today; evidence URLs must be HTTPS. Every claim needs its own record. The CLI validates the shape, not whether a source supports the claim or a reviewer actually checked it. Methodology and assessment are reviewer-supplied and all output remains a draft.

```json
{
  "version": 1,
  "methodology": "Compared published plan details for a small Canadian team.",
  "verdict": "Alpha may suit teams that need feature X; Beta may suit those prioritizing Y.",
  "limitations": ["No hands-on testing; prices and eligibility can change."],
  "items": [
    {"slug": "alpha", "evidence": [{"claim": "The plan includes X.", "url": "https://alpha.example/pricing", "date": "2026-10-01", "reviewer": "Maya"}]},
    {"slug": "beta", "evidence": [{"claim": "The plan includes Y.", "url": "https://beta.example/plans", "date": "2026-10-01", "reviewer": "Maya"}]}
  ]
}
```

Check source pages, dates, pricing, eligibility and measurement definitions yourself; substantiate the assessment and tradeoffs before publication. Links and dates alone are not proof of a claim.

## Use the draft in a post

The exported Markdown is a body without an H1 so the publication's own article
title remains its single H1. JSON also returns `title` separately.

```sh
blogdawg compare tools --items alpha,beta --out /tmp/comparison.md --root blog
blogdawg new post --title "Alpha vs Beta" --slug alpha-vs-beta --template comparison --root blog
blogdawg post update alpha-vs-beta --body-file /tmp/comparison.md --root blog
```

The new post stays a draft. Review facts, sources, methodology and limitations,
replace the working-draft notes, then explicitly decide whether to publish.
