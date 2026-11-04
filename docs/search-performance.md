# Local Search Console analysis

`analyzeSearchPerformance(input)` reads explicit UTF-8 CSV files locally. It does not contact Google, read credentials, write files or modify articles. Its recommendations identify records to investigate; they do not diagnose a penalty, prove content decay or promise traffic.

## Input contract

```ts
{
  file: string;
  previousFile?: string;
  origin: string;
  basePath: string;
  currentStart?: string; currentEnd?: string;
  previousStart?: string; previousEnd?: string;
  searchType?: 'web' | 'image' | 'video' | 'news' | 'discover';
  previousSearchType?: 'web' | 'image' | 'video' | 'news' | 'discover';
}
```

Accepted tables:

- Pages: `Top pages,Clicks,Impressions,CTR,Position` (`Page` also accepted).
- Queries: `Top queries,Clicks,Impressions,CTR,Position` (`Query` also accepted).
- Joint normalized table: `Query,Page,Clicks,Impressions,CTR,Position`.
- Explicit Discover Pages: the same page table without `Position`. Discover query mapping and average search position are not inferred.

Header matching ignores case and order. CTR may be omitted or empty; when supplied, it must have an explicit `%` suffix. Quoted grouping commas in counts, doubled quotes, quoted multiline queries, CRLF and UTF-8 BOM are supported. Malformed quotes, unexpected dimensions, duplicate dimensional rows, foreign URLs and URLs outside the exact blog path boundary fail explicitly. URL traversal, encoded separators, credentials and fragments are rejected. Trailing slashes and query parameters remain meaningful; the analyzer does not invent canonical mappings.

The importer accepts at most 8 MiB and 25,000 data rows per file. Each cell has an 8,192-character limit. Clicks and impressions must be nonnegative safe integers, with clicks no greater than impressions. For non-Discover rows with positive impressions, position must be finite and at least 1. Zero-impression CTR and position are `null`, not a claim about visibility.

## Comparisons and recommendations

Date windows use inclusive valid calendar dates in `YYYY-MM-DD` form. Each supplied period needs both endpoints. Change metrics and click-decline recommendations require matching dimensions, explicit matching search type, nonoverlapping periods in chronological order, and equal durations. `searchType` explicitly describes both files unless `previousSearchType` overrides it. Missing type metadata stays unknown. Different durations, overlapping periods or unknown types produce warnings and suppress changes. The source CSV cannot prove that supplied dates, country/device/appearance filters or data finality actually match.

Current rows absent from the previous file get `previous:null` and `change:null`. Prior rows absent from current data are counted as missing; they are never converted into zero-click declines. Separate Pages and Queries exports cannot be joined to infer Query+Page relationships.

Recommendations retain observed clicks, impressions, CTR and position, with a reason, action and limitations:

- Visibility review selects up to ten rows with the most imported impressions among average positions 4–20 (or no applicable position). This disclosed review heuristic is not a ranking score or Google's criteria. It prompts source/intent/preview review, never a promised uplift.
- Click-decline review orders matched comparable rows by observed click loss, capped at twenty. Changes are observations, not causal findings or significance tests.
- Multiple-URL query review uses only actual joint Query+Page rows with positive impressions. Several URLs appearing for a query do not establish cannibalization or harm; consolidation requires content review.
- Queries-only opportunities explicitly request a filtered Pages export before choosing an article. Page scope cannot be verified from a query-only export.

CTR is recomputed as clicks/impressions and returned as a fraction. CTR changes use percentage points; relative click changes use fractions. Imported position is impression-weighted; no arithmetic averaging of row positions or CTR percentages occurs. Totals describe the imported grouping, never the property's chart totals. A SHA-256 digest, exact file byte count, dimensional row count, explicit metadata and source paths identify the evidence used.

## Primary-source evidence

Reviewed 2026-10-23:

- [Google's metric definitions](https://support.google.com/webmasters/answer/7042828): definitions of clicks, impressions, CTR and average position, and attribution to Google-selected canonical URLs.
- [Dimensions and data groupings](https://support.google.com/webmasters/answer/17011259): privacy omissions, truncated query tables and separate dimensional groupings. Exported rows are not the full population of searches.
- [About performance data](https://support.google.com/webmasters/answer/17011364): property/page aggregation differences, preliminary data and exports that can turn unavailable values into zeros.
- [Investigating search traffic drops](https://developers.google.com/search/docs/monitor-debug/debugging-search-traffic-drops): compare similar periods and investigate filters, seasonality, data anomalies and other causes before deciding on content changes.

There is no universal expected CTR, keyword-density requirement, automatic intent label or arbitrary SEO score in this analyzer.
