# Blog Dawg

Add a fast static blog or directory to a site you already have. Blog Dawg is run entirely from
the command line, so a coding agent can operate it, and it builds plain files that you host.

## Quick start

Needs **Node 22.13+**. No account or provider key. Until the package is on npm,
[install it from source](https://github.com/ali-abassi/blog-dawg#quick-start) instead of `npm install`.

```sh
mkdir my-blog && cd my-blog
npm install --save-dev @aliabassi/blogdawg
npx blogdawg init blog --site "My Site" --origin https://example.com --theme guide
npx blogdawg build --root blog --out dist
npx blogdawg serve --root blog --out dist --port 4177
```

Open **http://localhost:4177/blog/**.

## Add it to a project you already have

From the folder where you installed Blog Dawg:

```sh
npx blogdawg add ../my-app --origin https://my-app.com --dry-run
npx blogdawg add ../my-app --origin https://my-app.com --verify
```

`add` finds the host build, puts the blog at `/blog`, keeps a copy of Blog Dawg inside the
project so any machine can build it, and wires the build scripts. `--dry-run` shows every
change first. Neither command deploys anything.

## Help and docs

```sh
npx blogdawg help
npx blogdawg help integration
npx blogdawg help agent      # the manual for your coding agent
```

Autopilot, citation checks and generated covers call paid providers with your own keys, and
Search Console needs your Google access. Local SEO checks do not prove indexing, ranking gains
or AI citations.

Screenshots, full docs and agent skills: <https://github.com/ali-abassi/blog-dawg>

## License

MIT. Bundled fonts and Pagefind keep their own licenses, in `dist/assets`.
