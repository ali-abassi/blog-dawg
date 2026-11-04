// A GitHub Actions workflow that runs the autopilot on a schedule: refresh the evidence it
// decides from (Search Console, AI citations) when those secrets exist, write and check posts,
// commit what passed, deploy if a command is given, then tell IndexNow engines what changed.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

export function gitRoot(start: string): string {
  let dir = resolve(start);
  for (;;) {
    if (existsSync(join(dir, ".git"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return "";
    dir = parent;
  }
}

const DAYS: Record<string, number> = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };

export function cronFor(days: string[], hourUtc: number): string {
  const numbers = days.map(day => DAYS[day.toLowerCase().slice(0, 3)]);
  if (!numbers.length || numbers.some(value => value === undefined)) throw new Error("Days are names like mon,wed,fri.");
  if (!Number.isInteger(hourUtc) || hourUtc < 0 || hourUtc > 23) throw new Error("The hour is 0-23 (UTC).");
  return `17 ${hourUtc} * * ${[...new Set(numbers)].sort().join(",")}`;
}

export interface ScheduleInput { blogRoot: string; repoRoot: string; cron: string; deploy: string }

export function workflowYaml(input: ScheduleInput): string {
  const blog = relative(input.repoRoot, input.blogRoot) || ".";
  const lock = existsSync(join(input.repoRoot, "package-lock.json"));
  const pkg = existsSync(join(input.repoRoot, "package.json")) ? readFileSync(join(input.repoRoot, "package.json"), "utf8") : "";
  if (!/@aliabassi\/blog(dawg|kit)/.test(pkg)) throw new Error("The project does not install Blog Dawg yet, so CI could not run it. Run blogdawg add in the project first.");
  const cli = "npx blogdawg";
  const q = (value: string) => JSON.stringify(value);
  return [
    "# Blog Dawg autopilot: researches topics from your data, then writes, checks and publishes posts",
    "# that pass every gate. Add the API keys as repository secrets (Settings > Secrets > Actions).",
    "# Writer: DEEPSEEK_API_KEY or OPENAI_API_KEY or OPENROUTER_API_KEY. Decisions: PERPLEXITY_API_KEY.",
    "# Research: EXA_API_KEY. Images: OPENAI_API_KEY. Search Console (optional): GSC_SERVICE_ACCOUNT_JSON.",
    "name: Blog autopilot",
    "on:",
    "  schedule:",
    `    - cron: ${q(input.cron)}`,
    "  workflow_dispatch: {}",
    "permissions:",
    "  contents: write",
    "concurrency:",
    "  group: blog-autopilot",
    "  cancel-in-progress: false",
    "jobs:",
    "  autopilot:",
    "    runs-on: ubuntu-latest",
    "    timeout-minutes: 90",
    "    env:",
    "      DEEPSEEK_API_KEY: ${{ secrets.DEEPSEEK_API_KEY }}",
    "      OPENAI_API_KEY: ${{ secrets.OPENAI_API_KEY }}",
    "      OPENROUTER_API_KEY: ${{ secrets.OPENROUTER_API_KEY }}",
    "      PERPLEXITY_API_KEY: ${{ secrets.PERPLEXITY_API_KEY }}",
    "      EXA_API_KEY: ${{ secrets.EXA_API_KEY }}",
    "      GSC_SERVICE_ACCOUNT_JSON: ${{ secrets.GSC_SERVICE_ACCOUNT_JSON }}",
    "    steps:",
    "      - uses: actions/checkout@v4",
    "      - uses: actions/setup-node@v4",
    "        with:",
    "          node-version: 22",
    `      - run: ${lock ? "npm ci" : "npm install"}`,
    "      - name: Refresh Google data",
    "        if: ${{ env.GSC_SERVICE_ACCOUNT_JSON != '' }}",
    "        run: |",
    "          printf '%s' \"$GSC_SERVICE_ACCOUNT_JSON\" > \"$RUNNER_TEMP/gsc.json\"",
    `          ${cli} search-console pull --root ${q(blog)} --credentials "$RUNNER_TEMP/gsc.json" || true`,
    "      - name: Refresh AI answer citations",
    "        if: ${{ env.PERPLEXITY_API_KEY != '' || env.OPENAI_API_KEY != '' }}",
    `        run: ${cli} citations check --root ${q(blog)} --limit 12 || true`,
    "      - name: Write and publish",
    `        run: ${cli} autopilot run --root ${q(blog)}`,
    "      - name: Commit new posts",
    "        run: |",
    "          git config user.name \"Blog autopilot\"",
    "          git config user.email \"blog-autopilot@users.noreply.github.com\"",
    `          git add ${q(`${blog}/content/posts`)} ${q(`${blog}/static/covers`)} ${q(`${blog}/autopilot-ideas.json`)}`,
    "          if git diff --cached --quiet; then echo \"Nothing new passed the checks.\"; else git commit -m \"Blog autopilot: new post\" && git push; fi",
    ...(input.deploy ? ["      - name: Deploy", `        run: ${input.deploy}`] : []),
    "      - name: Tell IndexNow engines",
    `        run: ${input.deploy ? "" : "sleep 240 && "}${cli} indexnow submit --root ${q(blog)} || true`,
    "      - uses: actions/upload-artifact@v4",
    "        if: always()",
    "        with:",
    "          name: autopilot-run",
    `          path: ${blog}/.blogdawg/autopilot/runs`,
    "          if-no-files-found: ignore",
    "",
  ].join("\n");
}
