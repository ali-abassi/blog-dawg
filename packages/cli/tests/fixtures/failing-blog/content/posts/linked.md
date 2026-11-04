---
title: Clean copy, broken references
description: A post that passes content gates but links nowhere and shows an imageless image.
date: 2026-01-06
updated: 2026-09-27
author: ann
hubs: category/news
---

This post reads fine to the content gates: unique title, unique
description, valid author, valid hub, and enough words to clear the tiny
fixture floor. Its failures live in the rendered HTML instead. First, a
link to [the missing page](/blog/gone/) that no build ever emits. Second,
an image with no alt text:

<img src="/blog/nowhere.png">

Both are link-gate findings, reported after the content gates pass.
