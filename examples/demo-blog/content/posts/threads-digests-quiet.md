---
title: Threads, digests, and quiet mode
description: Three Tidepool features that came from watching async standups fail, and the failure each one fixes.
date: 2026-09-08
updated: 2026-09-27
author: june
hubs: category/guides
template: essay
popular: true
---

This month we shipped threads, digests, and quiet mode. None of them was
on the original roadmap. Each one came from watching a specific async
standup fail in a specific way, and this post is the failure log behind
the features.

Threads exist because updates kept colliding. When eight people post in
one channel, replies attach to the wrong update and decisions scatter
across the scroll. Threaded replies keep each update's conversation with
the update. We resisted threads for a year, calling them complexity; the
support tickets called them missing.

Digests exist because reading stopped scaling. Past about ten people,
nobody reads every update, so blockers hide in the unread pile. The digest
is one screen: blockers first, then decisions requested, then everything
else collapsed. Teams tell us the digest is the product now and the
channel is the archive, which was not the plan but is clearly correct.

::: callout tip
If your team is under six people, turn the digest off. At that size the
full channel fits on a phone screen, and the digest just adds a step.
:::

Quiet mode exists because timezones are not the only asynchrony. Parents
doing school pickup, deep-work mornings, focus days — standups kept
demanding attention at the wrong moment. Quiet mode holds every
notification until the window you choose, then delivers one summary. The
median team sets two windows and reports fewer missed blockers, not more,
because attention arrives in batches worth opening.

## What failed first

All three features share a root cause: we assumed async meant "whenever",
and whenever meant "constantly". Real async teams batch. They check twice
a day, they read summaries, and they protect mornings. The product's job
is to make batching the default instead of the discipline.

## Frequently asked questions

### Do threads fragment discussion?

Less than the scroll did. Before threads, a question about Tuesday's
update surfaced on Thursday with no context attached. Threads keep the
context where the question lives.

::: cta
:::
