# Blog Dawg

Build an owned blog or directory that looks like the host brand, gives readers useful answers, and can be operated end to end by a coding agent.

Blog Dawg is a CLI-first publishing platform for SEO, AEO and AI agents. Its output is a publication, not a hosted CMS. Search-friendly structure makes content accessible; it does not guarantee traffic, rankings, factual accuracy or AI citations.

## Who it serves

Builders and content teams use the CLI, directly or through coding agents, to add and maintain publications inside existing sites. Readers need clear articles, trustworthy sources, useful directories and search, and obvious next steps. This audience follows the implemented workflows and README; it is not a new customer-research claim.

## The product today

- Add a blog to an existing project; create content and directory data; validate and build static output.
- Match the host's identity through configuration, brand capture/application and Guide, Studio or Editorial templates.
- Publish articles, resource directories and comparison drafts with sources, authors, search, optional PDFs/listening controls, promotions and forms.
- Emit canonical HTML, structured data, sitemaps/feeds, Markdown alternatives and `llms.txt`.
- Research topics, draft, check and illustrate content through autopilot. Current autopilot can write `draft: false` when configured to publish; deployment remains a separate step.
- Review delivered SEO, source health, Search Console data, AI citations and content opportunities through CLI commands.

These are implemented capabilities documented in README.md, docs/ and packages/cli/src/cli.ts. Their presence is not fresh end-to-end verification. Current open QA gaps are recorded in [progress.md](progress.md).

## What good means

A fresh consumer can install the tool, create or integrate a branded publication, understand actionable validation errors, and build reproducible output. Readers can find and use its content on desktop and phone. Failed operations preserve existing files. Editorial failures stay visible and cannot silently become permission to publish. Agents receive stable JSON contracts and distinguish reported checks from observed live outcomes.

Generated sites keep their own identity. Blog Dawg's dog mark, lime/ink/ivory palette and direct, evidence-first voice belong to the tool; see [the existing brand guide](assets/brand/README.md).

## Boundaries

No guaranteed SEO/AEO outcome, invented source claim, credential setup or automatic production deployment is implied. Real provider calls, public publication and external account changes need the operator's authorized scope. A local fixture does not prove current source, hosted form delivery, public indexing or provider quality.

Use [intent.md](intent.md) before work and [plan.md](plan.md) for the next verifiable changes. Baseline: source 185ef78, package 0.14.1, inspected 2026-11-04.
