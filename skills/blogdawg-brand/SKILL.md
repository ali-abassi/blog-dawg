---
name: blogdawg-brand
description: Make a Blog Dawg blog look and sound like the site it lives on. Capture the host site's colours, type, radius, logo, header, footer and voice in a real browser, apply them as brand tokens and a site shell, restyle each blog component (cards, buttons, chips, tables, example cards, opt-in, banners, contents rail, FAQ, directory), set the autopilot's voice, and verify side by side until a visitor cannot tell where the site ends and the blog begins. Use when adding a blog to a site, when the blog looks generic or off-brand, or when asked to match the blog's design or tone to the brand.
---

# Blog Dawg brand match

The goal is one product: a reader who moves from the site to the blog should not notice the
seam. Same header and footer, same type, same colours, same corner radius, same buttons, same
voice. The blog's own structure (article layout, contents rail, cards) stays, dressed in the
site's design language.

## 1. Find the source of truth

Use the first of these that exists, and use the others only to confirm it:

1. **The host project's design system:** `DESIGN.md`/`design.md`, a tokens file, CSS custom
   properties in a global stylesheet, a Tailwind config, or the header and footer components.
2. **The live site's computed styles,** captured in step 2.
3. **Screenshots.**

A placeholder page (coming soon, maintenance, a holding page) is not the brand. If the live
home page is a placeholder, capture a real page instead (pricing, docs, about), or run the host
locally and capture that.

## 2. Capture

```sh
blogdawg brand capture --url https://example.com/pricing --root blog --widths 1440,390 --json
```

This opens the page in a real browser (installed Chrome, Edge or Chromium; or set
`BLOGDAWG_CHROME`), so sites that render with JavaScript work. It writes the following to
`blog/.blogdawg/brand/`:

- `capture.json`: computed styles of body, h1, h2, paragraphs, small text, code, cards,
  buttons and links; CSS variables; loaded fonts; logo; and copy (headline, subhead, button
  labels).
- `proposal.json`: brand tokens, contrast ratios and the closest theme.
- `header.html` and `footer.html`: the site's own markup.
- `site-1440.png` and `site-390.png`.

Read the screenshots and the proposal before applying. Correct anything the design system says
differently.

## 3. Apply tokens and theme

```sh
blogdawg brand apply --from blog/.blogdawg/brand --root blog --dry-run --json
blogdawg brand apply --from blog/.blogdawg/brand --root blog --json
```

`apply` sets these and keeps the previous config beside the capture:

- `brand.accent`, `ink`, `paper`, `muted`, `hairline`, `wash`, `radius`, `fontDisplay`,
  `fontBody`, `fontMono`;
- the logo, copied into `static/brand/`;
- the theme: `guide` for sans-serif brands, `editorial` for serif headings, `studio` for
  image-led sites (pass `--theme studio`).

The accent is adjusted until links reach 4.5:1 contrast. To override one value:
`blogdawg config set site brand.accent '"#0A6B4F"' --root blog`.

Fonts: if the site loads web fonts (`capture.json` → `fonts`), the blog must load the same
files. Link the host's font stylesheet in the shell (step 4), or copy the font files into
`static/fonts/` with an `@font-face` in `static/brand.css`. A fallback that "looks similar" is
not a match.

## 4. Build the shell: the site's own header and footer

Create `templates/site.html` from the host's header and footer. Prefer the host's components
or built HTML; otherwise use `header.html` and `footer.html` from the capture.

```html
<!doctype html>
<html lang="{{lang}}">
  <head>
    {{{head}}}
    <link rel="stylesheet" href="/blog/brand.css">
  </head>
  <body>
    <div class="bk-shell">
      <a class="bk-skip" href="#bk-main">Skip to content</a>
      <!-- the site's header markup, with real links -->
      <main id="bk-main" class="{{mainClass}}" data-pagefind-body>{{{main}}}</main>
      <!-- the site's footer markup -->
    </div>
    {{{analytics}}}
  </body>
</html>
```

- Keep `{{{head}}}`, `{{{main}}}` and `{{{analytics}}}`.
- Remove scripts the blog does not need: the app bundle and anything that would hydrate the
  page.
- Make every nav link absolute to the site (`/pricing`, not `#pricing`).
- Put the header and footer CSS the markup needs in `static/brand.css`, copied from the host's
  stylesheet and trimmed to what the shell uses, or link the host's stylesheet if it is small
  and stable.
- Install with `blogdawg file import template site.html --from ./site.html --root blog`.
- Blog Dawg adds `data-theme` to the shell's `<body>` when it is missing. The theme CSS keys on
  it, and without it a custom shell picks up another theme's rules (square covers, flat chips).

When an existing blog is rebuilt with a newer Blog Dawg, compare it with the live site before
deploying. Newer defaults can add visible features the approved design never had: the contents
box, PDF download, listen and AI-link tools, the infographic. Turn off the ones the brand did
not choose: `blogdawg config set site article.contents false`, and the same for
`article.downloadPdf`, `listen`, `aiLinks`, `infographic` and `readingProgress`.

## 5. Restyle the components

Put component overrides in `static/brand.css`. It loads after the theme, so it wins. Match each
component to its nearest equivalent on the site.

| Blog component | Classes | Match it to the site's |
|---|---|---|
| Buttons and calls to action | `.bk-button`, `.bk-cta`, `.bk-campaign-link` | primary button: fill, radius, weight, padding, hover |
| Cards and post tiles | `.bk-tiles`, `.bk-tile-body`, `.bk-featured`, `.bk-grid`, `.bk-rows` | cards: border, radius, shadow, image ratio, title weight |
| Chips and tags | `.bk-chip`, `.bk-tags` | badges and pills (or plain labels if the site has none) |
| Article type | `.bk-article`, `.bk-body`, `.bk-dek`, `.bk-meta`, `.bk-byline` | long-form text: measure, size, line height, heading scale |
| Contents rail | `.bk-contents`, `.bk-guide-rail`, `.bk-reading-progress` | secondary navigation |
| Tables | `.bk-table` | data tables: header weight, rules, zebra or not |
| Example cards | `.bk-example` | quote or callout boxes |
| FAQ | `.bk-faq-item` | accordions or definition lists |
| Opt-in form | `.bk-optin`, `.bk-optin-form`, `.bk-optin-field`, `.bk-optin-consent` | sign-up form: inputs, labels, button |
| Banners | `.bk-campaign`, `.bk-campaign-title`, `.bk-strip` | announcement bars and promos |
| Page heads | `.bk-hero`, `.bk-page-head`, `.bk-hub-head`, `.bk-author-head`, `.bk-crumb` | page headers and breadcrumbs |
| Directory | `.bk-directory-*` | listings, filters and search |
| Share and tools | `.bk-share`, `.bk-article-tools`, `.bk-ai-tools` | icon buttons |

Rules:

- **Tokens first.** Most components read `--bk-accent`, `--bk-ink`, `--bk-paper`, `--bk-muted`,
  `--bk-hairline`, `--bk-wash`, `--bk-radius` and the `--bk-font-*` variables, so getting step 3
  right fixes most of the page. Override a component only where the site does something the
  tokens cannot express: pill buttons on a square theme, an uppercase eyebrow style, a shadow
  instead of a border.
- **Copy the site's decisions, not its components.** If the site has no gradients, no pills
  and no shadows, the blog has none either.
- **Remove before adding.** If a blog element has no counterpart on the site and adds nothing
  for the reader, turn it off in config rather than inventing a style for it.
- **Keep reading quality.** The article column stays readable (60-75 characters, body text at
  least 16 px, 7:1 text contrast where the brand allows) even if the site's marketing pages
  use bigger or tighter type.

## 6. Match the voice

Read the site's headline, subheads, button labels and two or three real pages. In
`autopilot.json`, set:

- **`voice`:** two or three sentences on how the brand writes. Cover register, sentence
  length, person ("you", "we"), jargon level and what it never does.
- **`avoid`:** off-brand topics and claims.
- **`voiceSample`:** the slug of the published post that sounds most like the brand, or
  `"none"`.

The autopilot gives the writer that sample as its model of the house voice.

## 7. Verify side by side

```sh
blogdawg build --root blog --out dist && blogdawg serve --root blog --out dist --port 4177 &
blogdawg brand compare --site https://example.com/pricing --blog http://localhost:4177/blog --root blog
blogdawg brand compare --site https://example.com/pricing --blog http://localhost:4177/blog/<a-post> --root blog
```

Look at each `compare-1440.png` (site left, blog right) and check:

- the header and footer are identical;
- the same font face renders, not a fallback;
- link and button colours match, as do corner radius and card treatment;
- the spacing rhythm and page background match;
- nothing on the blog looks like a different product.

Fix, rebuild, compare again. Check a post, the blog home and a hub, at 1440 and 390 wide. Then
run `blogdawg check --root blog`. If the `design-taste-frontend` skill is installed, run its
inspector on the built pages for measured contrast and layout checks.

Done means the side-by-side shows one product, `blogdawg check` passes, and every text colour
pair meets its contrast floor.
