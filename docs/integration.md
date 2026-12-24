# Add Blog Dawg to an existing project

## One command

```sh
blogdawg add ./my-app --origin https://your-domain.com --dry-run
blogdawg add ./my-app --origin https://your-domain.com --verify
```

With a local install, run it as `npx blogdawg`. From a source clone, run `npm link` in
`packages/cli` to get the `blogdawg` command.

`add` reads the project, then:

1. **Finds the build.** Vite (including `vite build web` and `build.outDir`), Astro,
   Next.js with `output: "export"`, SvelteKit with adapter-static (set in
   `vite.config` or `svelte.config`), `nuxt generate`,
   Eleventy, Gatsby, Create React App, Hugo and Jekyll. Server-rendered setups are
   reported as unsupported, with the fix, instead of guessed. `--out <folder>` and
   `--script <name>` override detection. Next.js `cacheComponents` (on in new
   `create-next-app` projects) does not work with a static export, so `add` stops
   and names the change to make; it never edits `next.config`.
2. **Keeps Blog Dawg inside the project.** It packs the running CLI into
   `vendor/blogdawg/aliabassi-blogdawg-<version>.tgz` (about 0.8 MB), adds it as a
   devDependency and runs the project's package manager. Builds then work on any
   machine and in CI without a registry or a global install. Running `add` again
   from a newer Blog Dawg replaces the vendored copy. `--install skip` uses a
   `blogdawg` already on PATH instead.
3. **Scaffolds `blog/`** when it is missing (`--site`, `--theme`, default `guide`,
   `--base-path`, default `/blog`). The origin comes from `--origin`, package.json
   `homepage`, a `CNAME` file or wrangler routes.
4. **Wires the scripts.** `blog:check`, `blog:build` and `blog:serve`, plus
   `&& blogdawg build --root blog --out <output>` at the end of the host build, so
   the framework cannot erase the blog. Scripts that called Blog Dawg through a
   path on one machine (`node "$HOME/blogkit/..."`) are rewritten. A build script
   that already builds the blog is left alone, so `add` is safe to re-run.
5. **Adds the sitemap to `robots.txt`.** It appends one `Sitemap:` line to the
   static robots.txt, or creates an allow-all file with that line. When a source
   file generates robots.txt, it only reports the line to add. It warns when
   robots.txt blocks the blog.
6. **Keeps the sources private.** Eleventy and Jekyll render every Markdown file in
   a project, drafts included. For Eleventy, `add` lists `blog/` in
   `.eleventyignore`; for Jekyll it tells you the `exclude` line for `_config.yml`.
7. **Checks the deploy.** It reads wrangler (JSON, JSONC, TOML), `vercel.json`,
   `netlify.toml` and `firebase.json`, and warns when the deploy serves a
   different folder than the blog builds into, when a Cloudflare Worker runs before
   the blog's static files (`run_worker_first`), when single-page-app fallbacks
   turn missing blog pages into soft 404s, and when trailing-slash settings
   disagree with the blog's canonical URLs.

`--dry-run` lists every change and warning without writing. `--verify` runs the
host build and confirms `<output><base>/index.html`, `sitemap.xml`, `404.html` and
`llms.txt`, then runs `blogdawg check`. It does not deploy anything.

The manual steps below remain the reference for what `add` does.

## Manual setup

Use Node 22.13 or newer. Blog Dawg builds ordinary static files and requires no
production server, database, paid API or framework migration. Keep the blog's
source directory separate from the host's public output. The package is
`@aliabassi/blogdawg` (`@aliabassi/blogkit` before 0.12;
`blogdawg add` replaces the old entry, and a blog's old `.blogkit/` folder moves to `.blogdawg/` on first use). The command is `blogdawg`.

## Install a portable package

Use this to install from source, for unreleased changes or before the package is on npm.
From the repository:

```sh
npm ci --prefix packages/cli
package_dir="$(mktemp -d "${TMPDIR:-/tmp}/blogdawg-package.XXXXXX")"
npm pack ./packages/cli --pack-destination "$package_dir" --quiet
printf '%s\n' "$package_dir"/*.tgz
```

`npm pack` compiles the CLI and bundles templates, fonts, licenses and the agent
manual. In the same terminal, change to your consuming project and install the
resulting tarball. In another terminal, use the absolute path printed above:

```sh
npm install --save-dev "$package_dir"/*.tgz
npx --no-install blogdawg help agent --json
npx --no-install blogdawg init blog --site "My Product" \
  --origin https://your-domain.com --base-path /journal --theme guide --json
npm pkg set 'scripts.blog:check=blogdawg check --root blog --json'
npm pkg set 'scripts.blog:build=blogdawg build --root blog --out dist --json'
```

Replace `dist` with your host's actual static output directory. `--out` resolves
from the current working directory; the mount path is added beneath it. For
example, `/journal` plus `--out dist` writes `dist/journal/`. Do not point output
at the source `blog/` directory. Build the host first, then Blog Dawg, because many
framework builds clear their output directory. Deploy the combined output.

For a standalone publication use `--base-path ''`. A root-mounted blog owns its
home, 404 and root assets; use a subpath when sharing a host with an application.
Review route collisions before merging the build outputs. Root robots policy,
production headers and redirects remain responsibilities of the host.

New publications identify the default editorial team as an `Organization` and
leave the article call to action empty. Configure a real offer before enabling
one. Author configuration accepts `type: "Person"` or `type: "Organization"`;
existing authors without a type remain people. Directory initialization creates
configuration; public browse routes appear after a build retains at least one
publishable entry. Empty and draft-only directories have no public routes.

Builds record generated files in a mount-scoped ownership manifest. Rebuilding
removes unchanged files for unpublished content and preserves unrelated host
files. Modified generated files and route collisions fail safely. Keep edits in
source, not generated output. Legacy output from before 0.3 needs one build into
a fresh destination. Changing the mount deliberately leaves the old mount for
the owner to migrate; separate publications may share the host. One build at a
time may own a destination. Builds with content gate errors leave existing
output untouched. Builds stage output and record a recovery journal before
promotion; a retry after a process interruption resumes recorded writes after
checking their hashes. If an output was edited after interruption, recovery
stops and preserves it. Do not deploy partial output; deploy after a successful
build. A power loss, an incomplete lock or an interruption during lock recovery
may require manual inspection of the reported lock directory. Preserve that
directory and unrelated files; a fresh output directory remains an alternative.
In a source checkout, `node scripts/check-interrupted-build.mjs` tests a killed
build; add `--fresh-output` to test a first build or `--edited-output` to check
that a subsequent edit is preserved. Add `--slashless` to exercise a mounted
site whose canonical URLs omit trailing slashes. Run `npm run build` in
`packages/cli` first.

## Give a coding agent its contract

The installed CLI carries its own documentation; the source checkout is not
required:

```sh
npx --no-install blogdawg --json help
npx --no-install blogdawg help agent --json
npx --no-install blogdawg help config --json
npx --no-install blogdawg help seo --json
npx --no-install blogdawg list all --root blog --json
npx --no-install blogdawg config get site --root blog --json
```

Use `post get/update` for article bodies and metadata, `page get/update` for
standalone pages, `file get/import/export` for biographies, templates and assets,
and `config get/set/unset/import/export` for schema-supported settings. Bodies,
images and datasets can be prepared as local files and passed explicitly to the
CLI. No browser administration UI is required.

Run `check` after changes. Add `--strict` when you deliberately want editorial warnings to block your workflow; the normal check still fails publishing errors. Exit 0 means the command succeeded; 1 means validation
or execution failed; 2 means usage was invalid. Inspect `ok`, `errors`, `warnings`
and `data` in the JSON envelope. A build is not proof of public deployment.

In 0.3, `config get` returns a typed `data.value`; do not JSON-parse it again.
Post/page reads include `body` and `source`; file reads include their encoding.
Unknown flags now fail with exit 2 instead of being silently ignored.

Package builds stage compilation and assets before replacing individual files in
`dist`. A failed compilation leaves the previous build intact. A successful
build does not switch the entire module graph atomically: when source changes,
run builds, `npm pack`, and consumers of that checkout sequentially, or use
separate checkouts. Overlapping builds from unchanged source are supported.

## Publish and verify

```sh
npx --no-install blogdawg check --root blog --json
npx --no-install blogdawg build --root blog --out dist --json
npx --no-install blogdawg serve --root blog --out dist --port 4177
```

Inspect the actual home, article, topic and author pages at desktop and phone
widths. Check forms against their real configured provider, article downloads,
image alternatives and links. Local demo leads require `--collect-leads`; they
are private local records and do not send email.

On the deployed origin verify 200 responses, canonical URLs, sitemap retrieval,
root robots policy, image delivery and redirect behavior. Equivalent PDF files
need a per-file canonical response header pointing to the preferred HTML
article; see `blogdawg help seo`. Submit the sitemap through your search console
and use measured impressions, clicks and useful conversions to guide content.
ChatGPT/Claude links are reader utilities; they do not establish indexing,
citations or ranking gains.
