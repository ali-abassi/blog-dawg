# Source health

`blogdawg sources check <family>` checks a bounded sample of the HTTPS sources attached to retained, published directory entries. It groups shared URLs and shows the listing slugs that depend on each one. The default is 20 unique sources; `--limit` accepts 1–50, and `--timeout` is 100–30000 milliseconds per source (default 8000). Omitted source counts are explicit. Selection is sorted by URL, so increase the limit deliberately when needed.

```sh
blogdawg sources check resources --root ./my-blog --dry-run --json
blogdawg sources check resources --root ./my-blog --out /tmp/resources-sources.json --json
blogdawg sources check resources --root ./my-blog --previous /tmp/resources-sources.json --out /tmp/resources-next.json --json
```

A dry run lists the plan and makes no network requests or file writes. A check follows at most three HTTPS redirects and hashes at most 1 MiB of a successful response. It sends no cookies or authorization. To avoid sending secrets, URLs and redirects with query strings, fragments, credentials or nonstandard ports are left unknown; query values are redacted in receipts. Only public IPv4 destinations are requested; DNS failures, private addresses, unsupported IPv6-only hosts, oversized responses and timeouts are unknown. Each redirect is checked again. Some public sites block automated requests; 403 and 429 are classified inaccessible, not dead.

Receipts are private JSON exports outside the blog root and publishable static/build outputs. The parent directory must exist. Existing files are never overwritten without `--replace`; the previous receipt cannot be overwritten. A previous receipt must have the same family and site origin. A changed successful response hash means **review the source**; dynamic pages can change for unrelated reasons. Unchanged content is also not proof of accuracy. Checking a source's availability never verifies its claims, changes snapshots, edits listings or publishes anything. Review the original source and the affected claims yourself.
