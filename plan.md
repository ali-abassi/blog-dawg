# Next work

Baseline: 185ef78 / 0.14.1, 2026-11-04. These are planned tasks, not completed checks. Preserve unrelated work; use isolated worktrees and disposable fixtures. No provider calls are needed for the first two tasks.

## 1. Make editorial failure block automatic publication

Outcome: a configured reviewer that throws, rejects with no major issues, or returns an unusable result cannot leave the post eligible for automatic publication. A clear reason must survive in the result. Preserve documented draft behavior and successful reviews.

Scope: autopilot review/result handling and mocked regression tests. First reproduce the P1 finding in current source; older evidence is from 0.14.0. Add explicit tests for reviewer unavailable, rejection without major issues and a passing review before changing the gate.

Check (from repository root):

```sh
npm test --prefix packages/cli -- tests/autopilot.test.ts
```

Acceptance: new regressions prove rejected/unavailable review never writes `draft: false`, while supported draft and passing paths still work. This CLI change needs no new visual claim. Update the matching Dogfood finding only with current-source evidence.

## 2. Preserve factual checks, quoted text and existing brand files

Outcome: a hypothetical illustration cannot hide a separate real factual number; JSON repair does not alter text inside strings; failed brand application preserves prior configuration and logo bytes.

Scope: reproduce the three recorded findings, then fix only their responsible functions. Add adversarial mixed-paragraph and quoted-text inputs, invalid-theme failure, and successful-path regressions. Do not weaken editorial thresholds to make checks pass.

Check (from repository root):

```sh
npm test --prefix packages/cli -- tests/autopilot.test.ts tests/brand.test.ts
```

Acceptance: reproduce each old finding against current source and record whether it still exists; new tests must directly cover each failure. No browser/provider call is needed to prove these function/file-safety guarantees. Keep a finding open when its current behavior remains untested.

## 3. Rebuild and review a current consumer publication

Outcome: fresh installation, original-content publication, directory and search evidence all reference the same current source revision. The frozen 0.14.0 fixture remains historical evidence.

Scope: fresh package/consumer verification and all six registered surfaces: home, article, about, resources, resource and search. Resolve or explicitly retain the fixture's strict content warnings. Use fictional content and local form endpoints. Avoid claiming public indexing from generated metadata.

Checks (after installing locked dependencies in the isolated checkout):

```sh
npm run check --prefix packages/cli
node scripts/verify-seo-upgrade.mjs
```

Then follow `.github/workflows/ci.yml`'s fresh package and directory-consumer checks with a new temporary directory; record the actual commands and output paths. Verify browser behavior at 1280 and 390 pixels: legible article hierarchy, navigation, search match/no-results/clear, directory filtering, keyboard focus, and real local download/form behavior where enabled. Inspect SEO/Markdown/feed output as separate machine-readable evidence.

Acceptance: update Dogfood source provenance and each page's evidence only after exact-source checks. Public delivery, provider-backed generation, indexing and real form delivery stay explicitly unverified until separately authorized and observed.
