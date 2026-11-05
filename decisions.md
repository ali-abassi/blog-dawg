# Decisions

## 2026-11-04 — Restore a compact source-of-truth document set

The current request asks to fill Vision and intents for active projects. Add root vision.md, intent.md, plan.md, progress.md and decisions.md without expanding README or changing code. Ground them in the current repository and Dogfood evidence, not an invented roadmap or new customer interview.

## Preserve the existing product and brand

Blog Dawg remains a CLI-first, brand-customizable SEO/AEO blog and directory platform. Keep the existing dog identity and lime/ink/ivory palette in assets/brand/README.md; consumer publications retain their own identity. This pass does not invent typography tokens or replace the existing PNG logo with an unreviewed mark. A full design.html/design.json is deferred to a separate rendered review.

## Keep current implementation separate from older QA

Canonical 0.14.1 and the registered frozen 0.14.0 fixture are distinct. Keep all open findings and current-source blocks visible. Do not transfer old screenshots or acceptance to a new revision. Source presence, tests, rendered QA and production outcomes are separate evidence.

## Prioritize trustworthy publication and safe failure

The recorded reviewer, numeric-claim, JSON-repair and logo-overwrite findings affect publishing trust or preservation of user files. Reproduce them against current source before broadening features. Provider calls are unnecessary for their focused mocked regressions.

## Keep publishing authority explicit

Current autopilot supports writing draft:false; describing it as universally draft-only would be inaccurate. Writing a publishable file, deploying a consumer site and proving search results are distinct actions. Existing CLI/provider capabilities are not permission to run them. Cloudflare initialization prepares configuration only; each consumer owns its deployment target.
