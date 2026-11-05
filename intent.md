# Working intent

Improve Blog Dawg's existing CLI publication workflow. Preserve its brand, command behavior and agent-readable JSON contracts. The immediate priority is trustworthy publication gates and safe file changes, then fresh current-source QA.

## Start here

1. Read vision.md, progress.md and the relevant docs/ command guide. Read CONTRIBUTING.md; provider tests use mocks and fictional fixtures.
2. Confirm `git status --short`, current revision and package version. Work in an isolated worktree. Do not overwrite unrelated changes or copy credentials into it.
3. Read Dogfood project `blog-dawg` and its open findings. Compare the tested revision and environment with the source being changed.
4. Choose a bounded task from plan.md. Reproduce its failure in a disposable fixture, fix it, and preserve evidence of both the failure and result.
5. Report exact checks, revision, artifact paths, remaining gaps and the next operator action. A passing local check is not deployment or page acceptance.

## Current constraints

Canonical source is `/Users/aliabassi/blog-dawg`; public origin is `ali-abassi/blog-dawg`. A separate `private` Git remote exists: do not assume it is the delivery target. The registered QA URL at port 50555 serves a frozen 0.14.0 publication and explicitly does not serve canonical source. Never relabel those screenshots as current 0.14.1 evidence.

No provider calls, account changes, public publishing or deployment are authorized by this document. Read the active task's authorization. Autopilot may produce publication-ready files (`draft: false`) when configured for auto publication; use disposable fixtures and draft-only settings for tests.

## Completion evidence

Code changes need their targeted regression checks and the repository's appropriate checks. Generated-page changes also need a fresh fixture built from the exact changed source, inspected at 1280 and 390 pixels with keyboard/focus and relevant success/error/empty states. Record the fixture path, served URL and revision in Dogfood before replacing stale verdicts.

Public delivery requires a separate real origin and consumer-owned deployment configuration. `cloudflare init` prepares files; it does not deploy. Leave task acceptance, QA verdicts and production delivery explicit.
