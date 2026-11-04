# Brand match

`blogdawg brand` makes the blog look like the site it lives on. The agent workflow
(shell, component restyle, voice and side-by-side checks) is the `blogdawg-brand` skill in
`skills/blogdawg-brand/SKILL.md`.

```sh
blogdawg brand capture --url https://example.com/pricing --root blog --widths 1440,390
blogdawg brand apply --from blog/.blogdawg/brand --root blog --dry-run
blogdawg brand apply --from blog/.blogdawg/brand --root blog
blogdawg brand compare --site https://example.com/pricing --blog http://localhost:4177/blog --root blog
```

## capture

`capture` opens the page in the installed Chrome, Edge or Chromium (set `BLOGDAWG_CHROME` to
choose one), so pages that render with JavaScript work. It reads these computed styles:

- body, headings, paragraphs and small text;
- code, cards, filled buttons and links;
- CSS custom properties on `:root`;
- loaded font families;
- the header logo and favicon;
- the copy that carries the brand's voice (headline, subhead, button labels).

It writes `capture.json`, `proposal.json`, `header.html`, `footer.html` and a screenshot per
width.

## apply

`apply` turns the capture into brand tokens:

| Token | Taken from |
|---|---|
| `paper` | the page background |
| `ink` | the heading colour |
| `accent` | the first saturated button or link colour, darkened until links reach 4.5:1 contrast |
| `muted` | small text, raised to 4.5:1 |
| `hairline` and `wash` | card borders and fills |
| `radius` | button corners |
| `fontDisplay`, `fontBody` and `fontMono` | the computed font stacks |

It picks `guide` for sans-serif brands and `editorial` for serif headings; override with
`--theme studio`. It copies the logo into `static/brand/`. It validates the result before
writing and keeps the previous `blog.config.json` beside the capture.

## compare

`compare` screenshots the site and a blog page at the same width and writes one side-by-side
image (site left, blog right) to judge the match.

## Limits

- A placeholder page is not the brand. Capture a real page, or the host running locally.
- Fonts must load from the same files. The tokens carry the family names; the shell or
  `static/brand.css` must load the faces.
