<div align="center">

<img src="assets/brand/app-icon.png" alt="Blog Dawg" width="112" height="112">

# Blog Dawg

**Add a blog to the site you already have.**

[Quick start](#quick-start) · [See it](#see-it) · [Limits](#limits) · [Docs](#docs)

</div>

One command adds a static blog at `/blog` and builds it as part of your site's own build. You write
posts in Markdown, by hand or with a coding agent. There is no server or database to run.

It is for developers whose site builds to a folder of static files: Vite, Astro, Next.js static
export and [others](#which-sites-work). It can also build a directory, such as a list of tools.

## Quick start

You need Node 22.13 or newer. Blog Dawg is not on npm, so you run it from a clone.

**1. Get Blog Dawg.** Clone it next to your project.

```sh
git clone https://github.com/ali-abassi/blog-dawg.git
cd blog-dawg
npm ci --omit=dev --prefix packages/cli
npm run build --prefix packages/cli
```

**2. Add the blog.** Use your own folder and domain. The first command only lists the changes. The
second makes them, runs your build and checks the result.

```sh
node packages/cli/dist/cli.js add ../my-app --origin https://my-app.com --dry-run
node packages/cli/dist/cli.js add ../my-app --origin https://my-app.com --verify
```

On a new Vite project, the second command ends like this:

```text
✓ built in 231ms
Blog Dawg: wrote 26 files to dist (3 pages).
  ok     dist/blog/index.html
  ok     dist/blog/sitemap.xml
  ok     dist/blog/404.html
  ok     dist/blog/llms.txt
  ok     blogdawg check --root blog
Next: write a post with blogdawg new post --root blog --title "..." and run npm run blog:check.
```

**3. Look at it.**

```sh
cd ../my-app
npm run blog:serve
```

Your site is at <http://localhost:4177/> and the blog is at <http://localhost:4177/blog/>. The blog
is empty until you publish a post.

**4. Write a post.** Stop the preview with Ctrl-C, then:

```sh
npx blogdawg new post --root blog --title "My first post"
```

Edit `blog/content/posts/my-first-post.md` and delete the `draft: true` line. Then run
`npm run build` and `npm run blog:serve` again. A published post needs at least 300 words. If it is
shorter, the build stops and says so.

`add` does not deploy anything. It puts your posts in `blog/`, adds the blog to your `build` script,
and keeps a copy of Blog Dawg in `vendor/`, so your project does not need the clone to build.
[Everything it changes →](docs/integration.md)

The examples further down use `blogdawg`. In your project, run it as `npx blogdawg`. If your site has
no `package.json`, run `npm link` in `packages/cli` to get the command.

### Which sites work

Checked on 24 December 2026 with Blog Dawg 0.14.1.

| Site | Result |
| --- | --- |
| Vite, Astro, Eleventy, Nuxt with `nuxt generate`, Next.js with `output: "export"` and no `cacheComponents` | Added to a new starter project. The site and the blog both built. |
| SvelteKit with `adapter-static` | Same, but a new project needs `--out build`. |
| Gatsby, Create React App, Hugo, Jekyll | Recognised in a dry run. Not built. |
| Next.js, Nuxt or SvelteKit running on a server | Not supported. `add` stops and says why. |

### No site to hand?

Build the demo blog from the clone and open <http://localhost:4177/blog/>:

```sh
node packages/cli/dist/cli.js build --root examples/demo-blog --out /tmp/blog-dawg-demo
node packages/cli/dist/cli.js serve --root examples/demo-blog --out /tmp/blog-dawg-demo --port 4177
```

## See it

<img src="assets/demo.gif" width="960" alt="A terminal installs Blog Dawg and builds a 17-page demo blog, then a browser opens the blog and scrolls through an article">

<sub>A real run of the [demo blog commands](#no-site-to-hand). Tidepool is a made-up company. Waits over 1.5 seconds are shortened.</sub>

<table>
<tr>
<td width="50%">
<a href="assets/screenshots/studio-home.png"><img src="assets/screenshots/studio-home.png" alt="Studio homepage with featured stories and illustrated article cards"></a>
<strong>Make a strong first impression.</strong><br>Studio · a home for your best work.
</td>
<td width="50%">
<a href="assets/screenshots/guide-article.png"><img src="assets/screenshots/guide-article.png" alt="Guide article with table of contents, reading timeline, PDF and listening controls"></a>
<strong>Make long reads feel effortless.</strong><br>Guide · contents, reading timeline, PDF and audio.
</td>
</tr>
<tr>
<td width="50%">
<a href="assets/screenshots/directory.png"><img src="assets/screenshots/directory.png" alt="Directory with filters, curated collections, alphabetical navigation and six resource cards"></a>
<strong>Help people find their next step.</strong><br>Directories · filters, collections and A–Z browsing.
</td>
<td width="50%">
<a href="assets/screenshots/reader-resource.png"><img src="assets/screenshots/reader-resource.png" alt="End-of-article checklist download and email opt-in in the Guide template"></a>
<strong>Give readers a reason to return.</strong><br>Lead forms · your offer, centrally managed.
</td>
</tr>
</table>

<sub>Actual screenshots of the fictional Harbor Notes demo. Click any image to see it full-size. Your publication keeps its own identity.</sub>

## Built to be found

| | What comes with it |
| --- | --- |
| **SEO** | Static HTML, canonicals, structured data, sitemaps, RSS/Atom, redirects and publishing checks. |
| **AEO** | A Markdown twin of every page, `llms.txt`, visible sources, author information and structured facts, so AI answers can read and cite you. |
| **Agentic** | Every action is a CLI command with JSON output: content, settings, templates, ads, forms and directory data. Agent skills included. An autopilot researches, writes, checks and illustrates posts. |
| **Your brand** | Your colours, type, logo, header and footer, with every component restyled to match. `brand capture` reads them from your live site. |
| **Speed** | Static delivery, optional segmented search and Cloudflare asset-capacity checks. |

Three templates (**Guide, Studio, Editorial**), each fully customizable. Add infographics,
PDF downloads, listening controls, your own banners and lead forms, without building a CMS.

## Improve an existing publication

```sh
blogdawg directory routes resources --root blog
blogdawg sources check resources --root blog --dry-run
blogdawg compare resources --items first-tool,second-tool --root blog --out /tmp/comparison.md
blogdawg seo inspect --root blog --url https://your-domain.com
blogdawg ai-performance --root blog --file ./ai-pages.csv --dimension page
```

Choose which directory routes enter search, create source-backed comparison drafts,
and check the pages you actually serve. [SEO workflow →](docs/seo-inspect.md)
· [Comparisons →](docs/comparisons.md) · [Source checks →](docs/source-health.md) · [AI impressions →](docs/ai-performance.md)

### See whether it's working

```sh
blogdawg search-console pull --root blog     # Google clicks and impressions per page
blogdawg citations check --root blog         # who ChatGPT, Perplexity and Gemini cite
blogdawg indexnow submit --root blog         # tell Bing and others what changed
blogdawg results --root blog                 # what to write, refresh or reconsider
```

[Results loop →](docs/results-loop.md)

### Match the site's brand

```sh
blogdawg brand capture --url https://example.com --root blog   # colours, type, logo, header, footer, voice
blogdawg brand apply --root blog                               # brand tokens, theme and logo
blogdawg brand compare --site https://example.com --blog http://localhost:4177/blog --root blog
```

The `blogdawg-brand` skill takes it the rest of the way: the site's own header and footer, every
component restyled, the autopilot's voice, and side-by-side checks. [Brand match →](docs/brand.md)

### Write on autopilot

```sh
blogdawg autopilot init --root blog       # audience, offer and voice, inferred from the site
blogdawg autopilot ideas --root blog      # topics from your search data, AI answers, plan, community questions and data
blogdawg autopilot run --root blog        # research, write, check, illustrate, publish
blogdawg autopilot schedule --root blog   # run it on GitHub Actions three times a week
```

Ideas come only from evidence. Every fact is quoted from a fetched source or your own data, and
every claim is checked one by one. A decision model grades each draft against an editorial
rubric; failures are revised, and a post publishes only when every check passes. Covers are
generated and then inspected for text, defects and relevance. [Autopilot →](docs/autopilot.md)

## Docs

[Agent guide](skills/blogdawg/SKILL.md) · [CLI](docs/cli.md) ·
[Directories](docs/directories.md) · [SEO / AEO](docs/seo-aeo-readiness.md) ·
[Autopilot](docs/autopilot.md) · [Brand match](docs/brand.md) ·
[Cloudflare](docs/cloudflare.md) · [Security and LLM access](docs/security.md)

The `skills/` folder holds two agent skills, `blogdawg` and `blogdawg-brand`. Copy them into
your coding agent's skills folder so it knows how to run the blog.

## Limits

- Good infrastructure supports good content; it does not guarantee rankings or AI citations.
- The CLI is the only editor. There is no web admin, and comments are not built in.
- Autopilot, citation checks and generated covers call paid providers with your own keys. Search
  Console needs your Google access. Everything else runs locally without a key.
- Production forms need your endpoint. Cloudflare setup prepares files; it does not deploy or
  enable anti-scraping rules. Public content remains copyable.

## Contributing

Issues and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE). Bundled fonts and Pagefind keep their own licenses, in
`packages/cli/src/assets`.
