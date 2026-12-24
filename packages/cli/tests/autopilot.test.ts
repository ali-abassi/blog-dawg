import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { afterAll, beforeAll, expect, it } from "vitest";
import { deterministicIssues, judge, unsourcedNumbers } from "../src/core/autopilot-qa.js";
import type { Brief, Research } from "../src/core/autopilot-write.js";
import type { SiteProfile } from "../src/core/autopilot-config.js";

const CLI = new URL("../dist/cli.js", import.meta.url).pathname;
const roots: string[] = [];
let server: Server, base = "", png = "";
const calls: { path: string; body: string }[] = [];
const mode = { draft: "good" as "good" | "bad" | "fix-once", drafts: 0, editor: "approve" as "approve" | "reject-once", reviews: 0 };

const SOURCE_A = "https://tides.test/guide";
const SOURCE_B = "https://coast.test/study";
const SOURCE_TEXT_A = "Harbor tides follow a twelve hour cycle. Our survey of 214 harbor masters found that 63% check tide tables every morning before launching a boat. Most small harbors publish tables a year ahead, and the tables are free to download from the port office website.";
const SOURCE_TEXT_B = "A study of coastal launches found that boats launched within two hours of high tide had 41% fewer groundings. The researchers recommend checking the local table, the wind forecast and the harbor notices before every launch, especially in spring.";
const THREAD = "I keep running aground at the ramp. How do I read a tide table for a small harbor before I launch my boat in the morning? Any tips welcome.";

const GOOD = `Read the harbor's tide table the night before, then launch within two hours of high tide. That window cuts groundings sharply, and it helps anyone launching a small boat from a shared ramp.

## How do you read a harbor tide table?

Each row of a tide table gives a time and a height. Harbor tides follow a twelve hour cycle, so you get two highs and two lows most days. Start with the high tide closest to your planned launch, then note the low that follows it.

Most small harbors publish their tables a year ahead, free from the port office. A [harbor tide guide](${SOURCE_A}) explains that 63% of harbor masters check the table every morning before launching. Copy that habit: check it again on the morning itself, because notices can change.

## When is the safest time to launch?

Launch within two hours of high tide. A [coastal launch study](${SOURCE_B}) found that boats launched inside that window had 41% fewer groundings. The water is deeper over the ramp and the sandbars near the mouth, so a keel or an outboard has room to spare.

Plan your return the same way. If you leave two hours before high tide, you have roughly four hours before the water drops back to where it was. Set a phone alarm for the turn so you are not racing the ebb.

## What else should you check before launching?

Check three things together, in this order:

1. The local tide table for the high tide nearest your launch.
2. The wind forecast, because a strong onshore wind can hold water in the harbor or push it out.
3. The harbor notices, for dredging, closures or moved buoys.

Spring brings the biggest swings, so be most careful then. Write the times on a card in the boat so you are not reading a screen in the sun.

## A worked example

Say high tide is at 7:40 and you want to fish the morning. Launch between 5:40 and 9:40, ideally near 7:00. Low tide follows about six hours later, near 13:50, so plan to be back on the trailer before noon. If the wind forecast shows a strong offshore wind, come back earlier: it pushes water out and the ramp shallows sooner than the table says.

## Frequently asked questions

### Do I need a paid app to read tide tables?

No. Most small harbors publish their tables free on the port office website, a year ahead, and the printed table is all you need.

### Does wind change the tide?

Wind does not change the tide itself, but a strong onshore or offshore wind can raise or lower the water at the ramp, so read the forecast with the table.
`;

const BAD = `${GOOD.replace("Read the harbor's tide table", "In today's fast-paced world, read the harbor's tide table")}\n\nBoats that follow this rule see 87% fewer problems.\n`;

function reply(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

function chatReply(messages: { role: string; content: string }[]): string {
  const system = messages[0]?.content ?? "", user = messages.at(-1)?.content ?? "";
  if (system.includes("plan web searches that surface real threads")) return JSON.stringify({ queries: ["small harbor tide table help"] });
  if (system.includes("extract the questions real people asked")) return JSON.stringify({ questions: [{ question: "How do I read a tide table before launching a small boat?", thread: 0, quote: "How do I read a tide table for a small harbor before I launch my boat" }, { question: "Invented question that nobody asked?", thread: 0, quote: "this quote is not in the thread at all" }] });
  if (system.includes("only this publication can write")) return JSON.stringify({ ideas: [{ question: "Which harbors have the widest tide ranges?", dataFiles: ["content/data/harbors.json"], angle: "Ranked from our harbor data." }, { question: "Made-up data idea?", dataFiles: ["content/data/missing.json"] }] });
  if (system.includes("plan research for an article")) return JSON.stringify({ readerQuestions: ["What is a tide table?", "When should I launch?"], searchQueries: ["tide table small harbor launch", "launch timing high tide groundings"] });
  if (system.includes("extract facts for a researcher")) return JSON.stringify({ facts: [
    { source: "S1", claim: "Harbor tides follow a twelve hour cycle.", quote: "Harbor tides follow a twelve hour cycle." },
    { source: "S1", claim: "63% of surveyed harbor masters check tide tables every morning.", quote: "Our survey of 214 harbor masters found that 63% check tide tables every morning before launching a boat." },
    { source: "S1", claim: "Small harbors publish free tables a year ahead.", quote: "Most small harbors publish tables a year ahead, and the tables are free to download from the port office website." },
    { source: "S2", claim: "Launching within two hours of high tide meant 41% fewer groundings.", quote: "boats launched within two hours of high tide had 41% fewer groundings" },
    { source: "S2", claim: "Check the table, wind and notices before each launch.", quote: "The researchers recommend checking the local table, the wind forecast and the harbor notices before every launch" },
    { source: "S2", claim: "Invented fact.", quote: "this sentence does not appear in the source text anywhere" },
  ] });
  if (system.includes("editor planning the single most useful page")) return JSON.stringify({
    answer: "Read the table the night before and launch within two hours of high tide.", angle: "A worked launch plan with timings.", gaps: ["A worked example"],
    outline: [{ heading: "How do you read a harbor tide table?", points: ["rows"], facts: ["F1"] }, { heading: "When is the safest time to launch?", points: ["window"], facts: ["F4"] }, { heading: "What else should you check?", points: ["wind"], facts: ["F5"] }],
    faq: ["Do I need a paid app?"], titles: ["How to read a tide table before you launch", "Tide tables, explained"], description: "Read a harbor tide table in minutes and pick a launch time within two hours of high tide, with a worked example and a pre-launch checklist.",
    slug: "read-tide-table-before-launch", internalLinks: [{ path: "/nowhere", why: "not a real page" }], imageIdea: "A small boat on a trailer at a harbor ramp at dawn.", imageAlt: "A small boat on a trailer at a harbor ramp at dawn",
  });
  if (system.includes("image-model prompts")) return JSON.stringify({ prompt: "Goal: 16:9 editorial cover photo.\nSubject: a small boat on a trailer at a harbor ramp at dawn.\nAvoid: text, logos.", alt: "A small boat on a trailer at a harbor ramp at dawn" });
  if (system.includes("line editor")) return JSON.stringify({ edits: [] });
  if (system.includes("senior writer and editor")) {
    mode.drafts += 1;
    const revising = user.includes("An editor reviewed the draft");
    if (mode.draft === "bad") return BAD;
    if (mode.draft === "fix-once") return revising ? GOOD : BAD;
    return GOOD;
  }
  return JSON.stringify({});
}

function decisionReply(questions: Record<string, { type: string; criteria?: unknown }>): Record<string, unknown> {
  const low = new Set(["covered", "risky", "unsupported", "ai_speak", "text", "defects"]);
  return Object.fromEntries(Object.entries(questions).map(([name, question]) => {
    if (question.type === "noul") return [name, { type: "noul", noul: low.has(name) ? 0.05 : 0.95 }];
    if (question.type === "choice") {
      const keys = Object.keys(question.criteria as Record<string, string>);
      return [name, { type: "choice", choice: keys[0], confidence: 0.9, probabilities: Object.fromEntries(keys.map((key, index) => [key, index === 0 ? 0.9 : 0.1 / Math.max(1, keys.length - 1)])) }];
    }
    const levels = (question.criteria as string[]).length;
    const probabilities = Object.fromEntries(Array.from({ length: levels }, (_, index) => [String(index), index === levels - 1 ? 0.85 : 0.15 / (levels - 1)]));
    return [name, { type: "score", score: Object.entries(probabilities).reduce((sum, [key, value]) => sum + Number(key) * value, 0), confidence: 0.85, probabilities }];
  }));
}

function route(req: IncomingMessage, res: ServerResponse, body: string): void {
  const path = req.url ?? "", data = body ? JSON.parse(body) : {};
  if (path === "/llm/chat/completions") return reply(res, 200, { choices: [{ message: { content: chatReply(data.messages) }, finish_reason: "stop" }], usage: { prompt_tokens: 100, completion_tokens: 50 } });
  if (path === "/v1/decisions") return reply(res, 200, { model: "pplx-decider-latest", answers: decisionReply(data.questions), usage: { input_tokens: 200, output_tokens: 3 } });
  if (path === "/exa/search") {
    if (data.includeDomains?.length) return reply(res, 200, { results: [{ url: "https://www.reddit.com/r/boating/comments/1", title: "Tide help", text: THREAD }], costDollars: { total: 0.005 } });
    return reply(res, 200, { results: [{ url: SOURCE_A, title: "Tide guide", publishedDate: "2026-05-01", text: SOURCE_TEXT_A.repeat(3) }, { url: SOURCE_B, title: "Launch study", publishedDate: "2026-04-01", text: SOURCE_TEXT_B.repeat(3) }], costDollars: { total: 0.005 } });
  }
  if (path === "/openai/images/generations") return reply(res, 200, { data: [{ b64_json: png }] });
  if (path === "/openai/chat/completions") {
    mode.reviews += 1;
    const reject = mode.editor === "reject-once" && mode.reviews === 1;
    return reply(res, 200, { choices: [{ message: { content: JSON.stringify(reject ? { publish: false, problems: [{ quote: "Launch within two hours of high tide.", issue: "Says two hours here but four hours later.", fix: "Use one window throughout.", severity: "major" }] } : { publish: true, problems: [] }) }, finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 10 } });
  }
  reply(res, 404, { error: { message: `no route ${path}` } });
}

beforeAll(async () => {
  png = (await sharp({ create: { width: 1536, height: 1024, channels: 3, background: { r: 40, g: 90, b: 120 } } }).png().toBuffer()).toString("base64");
  server = createServer((req, res) => { let body = ""; req.on("data", chunk => { body += chunk; }); req.on("end", () => { calls.push({ path: req.url ?? "", body }); route(req, res, body); }); });
  await new Promise<void>(done => server.listen(0, "127.0.0.1", () => done()));
  const address = server.address();
  base = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`;
});
afterAll(() => { server.close(); for (const root of roots) rmSync(root, { recursive: true, force: true }); });

const blank = { OPENAI_API_KEY: "", PERPLEXITY_API_KEY: "", GEMINI_API_KEY: "", OPENROUTER_API_KEY: "", DEEPSEEK_API_KEY: "", EXA_API_KEY: "", BLOGDAWG_LLM_BASE: "", BLOGDAWG_LLM_KEY: "", BLOGDAWG_LLM_MODEL: "" };
const live = () => ({ DEEPSEEK_API_KEY: "d", BLOGDAWG_DEEPSEEK_BASE: `${base}/llm`, PERPLEXITY_API_KEY: "p", BLOGDAWG_DECISIONS_BASE: base, EXA_API_KEY: "e", BLOGDAWG_EXA_BASE: `${base}/exa`, OPENAI_API_KEY: "o", BLOGDAWG_OPENAI_BASE: `${base}/openai` });

function run(args: string[], env: Record<string, string> = {}): Promise<{ status: number | null; stdout: string; stderr: string }> {
  return new Promise(done => {
    const child = spawn(process.execPath, [CLI, ...args], { env: { ...process.env, ...blank, ...env } });
    let stdout = "", stderr = "";
    child.stdout.on("data", chunk => { stdout += chunk; });
    child.stderr.on("data", chunk => { stderr += chunk; });
    child.on("close", status => done({ status, stdout, stderr }));
  });
}

async function blog(): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), "blogdawg-autopilot-")); roots.push(dir);
  const root = join(dir, "blog");
  expect((await run(["init", root, "--site", "Harbor Notes", "--origin", "https://harbor.test"])).status).toBe(0);
  writeFileSync(join(root, "content/posts/first-post.md"), "---\ntitle: Choosing a mooring in a busy harbor\ndescription: How to choose a mooring.\ndate: 2026-09-01\nauthor: team\n---\n\nBody text about moorings.\n");
  writeFileSync(join(root, "content/data/harbors.json"), JSON.stringify([{ name: "North Cove", range: "4.2 m" }, { name: "South Pier", range: "2.1 m" }]));
  writeFileSync(join(root, "questions.txt"), "# buyer questions\nChoosing a mooring in a busy harbor\tfirst-post\nWhat should I check before launching at a tidal ramp?\n");
  expect((await run(["autopilot", "init", "--root", root])).status).toBe(0);
  const config = JSON.parse(readFileSync(join(root, "autopilot.json"), "utf8"));
  writeFileSync(join(root, "autopilot.json"), JSON.stringify({ ...config, audience: "Small-boat owners who launch from tidal harbors", minWords: 300 }));
  return root;
}

it("init writes autopilot.json once and reports what is missing", async () => {
  const root = await blog();
  const again = await run(["autopilot", "init", "--root", root, "--json"]);
  expect(again.status).toBe(2);
  const status = await run(["autopilot", "status", "--root", root, "--json"]);
  const data = JSON.parse(status.stdout).data;
  expect(data.configured).toBe(true);
  expect(data.readiness.writer).toBe("missing");
  expect(data.readiness.research).toContain("missing");
  const noWriter = await run(["autopilot", "run", "--root", root, "--json"]);
  expect(noWriter.status).not.toBe(0);
  expect(noWriter.stdout).toContain("DEEPSEEK_API_KEY");
}, 60_000);

it("finds ideas from evidence and rejects invented ones", async () => {
  const root = await blog();
  const result = await run(["autopilot", "ideas", "--root", root, "--json"], live());
  expect(result.status, result.stdout + result.stderr).toBe(0);
  const book = JSON.parse(readFileSync(join(root, "autopilot-ideas.json"), "utf8"));
  const queries = book.ideas.map((idea: { query: string }) => idea.query);
  expect(queries).toContain("How do I read a tide table before launching a small boat?");
  expect(queries).toContain("Which harbors have the widest tide ranges?");
  expect(queries).toContain("What should I check before launching at a tidal ramp?");
  expect(queries).not.toContain("Invented question that nobody asked?");
  expect(queries).not.toContain("Made-up data idea?");
  expect(queries).not.toContain("Choosing a mooring in a busy harbor");
  const community = book.ideas.find((idea: { query: string }) => idea.query.startsWith("How do I read"));
  expect(community.evidence[0]).toMatchObject({ kind: "community", url: "https://www.reddit.com/r/boating/comments/1" });
  expect(community.scores.priority).toBeGreaterThan(0.5);
  expect(community.status).toBe("queued");
  expect(calls.some(call => call.path === "/v1/decisions")).toBe(true);
}, 60_000);

it("researches, writes, checks, illustrates and publishes a post that passes", async () => {
  const root = await blog(); mode.draft = "good";
  const result = await run(["autopilot", "run", "--root", root, "--json"], live());
  expect(result.status, result.stdout + result.stderr).toBe(0);
  const data = JSON.parse(result.stdout).data;
  const post = data.posts[0];
  expect(post.status, post.reason).toBe("published");
  expect(post.facts).toBe(5);
  const source = readFileSync(join(root, post.file), "utf8");
  expect(source).toContain("title: How to read a tide table before you launch");
  expect(source).toContain("draft: false");
  expect(source).toContain(`cover: /blog/covers/${post.slug}.webp`);
  expect(source).toMatch(/howMade: Researched from 2 sources/);
  const cover = join(root, "static/covers", `${post.slug}.webp`);
  expect(statSync(cover).size).toBeLessThan(200 * 1024);
  expect((await sharp(cover).metadata()).width).toBe(1200);
  const check = await run(["check", "--root", root, "--json"]);
  const errors = JSON.parse(check.stdout).errors as { code: string; path: string }[];
  expect(errors.filter(error => error.path.includes(post.slug))).toEqual([]);
  expect(existsSync(data.saved)).toBe(true);
  expect(result.stdout).not.toMatch(/"(d|p|e|o)"/);
}, 90_000);

it("sends a draft the editor-in-chief rejects back for revision", async () => {
  const root = await blog(); mode.draft = "good"; mode.editor = "reject-once"; mode.reviews = 0;
  const result = await run(["autopilot", "run", "--root", root, "--skip-images", "--json"], live());
  mode.editor = "approve";
  const post = JSON.parse(result.stdout).data.posts[0];
  expect(post.status, post.reason).toBe("published");
  expect(post.attempts[0].issues.map((issue: { code: string }) => issue.code)).toContain("EDITOR");
  expect(post.attempts.at(-1).pass).toBe(true);
}, 90_000);

it("revises a failing draft and publishes the fixed one", async () => {
  const root = await blog(); mode.draft = "fix-once";
  const result = await run(["autopilot", "run", "--root", root, "--skip-images", "--json"], live());
  const post = JSON.parse(result.stdout).data.posts[0];
  expect(post.status, post.reason).toBe("published");
  expect(post.attempts.length).toBe(2);
  expect(post.attempts[0].issues.map((issue: { code: string }) => issue.code)).toEqual(expect.arrayContaining(["AI-PHRASES", "UNSOURCED-NUMBER"]));
  expect(post.attempts[1].pass).toBe(true);
  expect(readFileSync(join(root, post.file), "utf8")).not.toContain("fast-paced");
}, 90_000);

it("never adds a draft that keeps failing, and paces itself", async () => {
  const root = await blog(); mode.draft = "bad";
  const result = await run(["autopilot", "run", "--root", root, "--skip-images", "--json"], live());
  const post = JSON.parse(result.stdout).data.posts[0];
  expect(post.status).toBe("failed");
  expect(post.attempts.length).toBe(4);
  expect(readdirSync(join(root, "content/posts")).sort()).toEqual(["first-post.md", "hello-world.md"]);
  expect(existsSync(join(post.dir, "draft-4.md"))).toBe(true);
  const config = JSON.parse(readFileSync(join(root, "autopilot.json"), "utf8"));
  writeFileSync(join(root, "autopilot.json"), JSON.stringify({ ...config, maxPostsPerWeek: 1 }));
  writeFileSync(join(root, "content/posts/fresh.md"), `---\ntitle: Fresh\ndescription: Fresh post.\ndate: ${new Date().toISOString().slice(0, 10)}\nauthor: team\n---\n\nFresh.\n`);
  const paced = await run(["autopilot", "run", "--root", root, "--json"], live());
  expect(JSON.parse(paced.stdout).data.paced).toContain("maxPostsPerWeek");
}, 120_000);

const profile: SiteProfile = { name: "Harbor Notes", description: "", origin: "https://harbor.test", basePath: "/blog", domain: "harbor.test", audience: "", offer: "", offerUrl: "", voice: "", avoid: [], hubs: [], posts: [], links: [{ path: "/blog/first-post/", title: "First", kind: "post" }], datasets: [] };
const brief = { title: "A title", description: "x".repeat(130) } as Brief;
const found = { sources: [{ id: "S1", url: SOURCE_A, title: "", published: "", host: "tides.test", text: SOURCE_TEXT_A }], facts: [], data: [], searchQueries: [], readerQuestions: [], errors: [] } as Research;

it("flags numbers that are not in the evidence", () => {
  expect(unsourcedNumbers("63% check daily, 2 steps, 87% fewer, $40, 214 masters, in 2026", SOURCE_TEXT_A, 2026)).toEqual(["87%", "$40"]);
  expect(unsourcedNumbers("## Step 14 of 20\n1. first", "", 2026)).toEqual([]);
  expect(unsourcedNumbers("Say an ad started on 14 March; by 13 September it has run 183 days.\n\nReal: 87% fewer.", "", 2026)).toEqual(["87%"]);
});

it("flags links outside the research and the site's pages", () => {
  const body = `Answer first.\n\n## One\n\n[ok](${SOURCE_A}) [bad](https://elsewhere.test/x) [home](/blog/first-post/) [nope](/blog/missing/) [self](https://harbor.test/blog/gone)\n\n## Two\n\n## Frequently asked questions\n\n### Q1\n\nA.\n\n### Q2\n\nB.\n`;
  const codes = deterministicIssues(body, brief, found, profile, 10);
  const byCode = Object.fromEntries(codes.map(issue => [issue.code, issue.message]));
  expect(byCode["UNKNOWN-SOURCE"]).toContain("elsewhere.test");
  expect(byCode["UNKNOWN-PAGE"]).toContain("/blog/missing/");
  expect(byCode["UNKNOWN-PAGE"]).toContain("harbor.test/blog/gone");
  expect(byCode["UNKNOWN-PAGE"]).not.toContain("/blog/first-post/");
});

it("lets quoted ad copy keep its exclamation marks and emoji", () => {
  const base = `Answer first.\n\n## One\n\nThe ad opens with “🚫 Stop choosing!” and works.\n\n## Two\n\n## Three\n\n## Frequently asked questions\n\n### Q1\n\nA.\n\n### Q2\n\nB.\n`;
  const codes = (body: string) => deterministicIssues(body, brief, found, profile, 10).map(issue => issue.code);
  expect(codes(base)).not.toContain("EXCLAMATION");
  expect(codes(base)).not.toContain("EMOJI");
  expect(codes(base.replace("and works.", "and works! 🔥"))).toEqual(expect.arrayContaining(["EXCLAMATION", "EMOJI"]));
});

it("passes only drafts that clear every rubric threshold", () => {
  const strong = { answer_first: 0.9, information_gain: 0.8, specificity: 0.8, voice: 0.8, structure: 0.85, audience_fit: 0.9, unsupported: 0.1, ai_speak: 0.1, helpful: 0.9, publish_ready: 0.8, title_match: 0.9 };
  expect(judge(strong, []).pass).toBe(true);
  const weak = judge({ ...strong, information_gain: 0.4, unsupported: 0.6 }, []);
  expect(weak.pass).toBe(false);
  expect(weak.failed).toEqual(expect.arrayContaining(["information_gain", "unsupported"]));
  expect(weak.feedback.join(" ")).toContain("competitor pages lack");
  expect(judge(strong, [{ code: "SHORT", message: "", fix: "Expand." }]).pass).toBe(false);
});

it("writes a scheduled workflow only for projects that install Blog Dawg", async () => {
  const { cronFor, workflowYaml } = await import("../src/core/autopilot-schedule.js");
  const repo = mkdtempSync(join(tmpdir(), "blogdawg-schedule-")); roots.push(repo);
  expect(cronFor(["mon", "wed", "fri"], 14)).toBe("17 14 * * 1,3,5");
  expect(() => cronFor(["someday"], 14)).toThrow("Days");
  expect(() => workflowYaml({ blogRoot: join(repo, "blog"), repoRoot: repo, cron: "17 14 * * 1", deploy: "" })).toThrow("blogdawg add");
  writeFileSync(join(repo, "package.json"), JSON.stringify({ devDependencies: { "@aliabassi/blogdawg": "file:vendor/blogdawg/aliabassi-blogdawg-0.12.0.tgz" } }));
  writeFileSync(join(repo, "package-lock.json"), "{}");
  const yaml = workflowYaml({ blogRoot: join(repo, "blog"), repoRoot: repo, cron: "17 14 * * 1", deploy: "npm run deploy" });
  expect(yaml).toContain('cron: "17 14 * * 1"');
  expect(yaml).toContain("run: npm ci");
  expect(yaml).toContain('npx blogdawg autopilot run --root "blog"');
  expect(yaml).toContain("run: npm run deploy");
  expect(yaml).toContain('git add "blog/content/posts" "blog/static/covers" "blog/autopilot-ideas.json"');
  expect(yaml).toContain("blog/.blogdawg/autopilot/runs");
  expect(yaml).not.toMatch(/sk-|secret_value/);
});

it("flags the exact sentences that read as machine-written, not quotes or tables", async () => {
  const { flaggedSentences, styleLint } = await import("../src/core/style-lint.js");
  const body = `Dr. Squatch ran it for 977 days. It is a thank-you, not a hero ad. That is one cycle, not an evergreen winner.\n\n## The Formats That Last Longest\n\n| Format | Days |\n|---|---|\n| Founder — story | 977 |\n\nThe ad opens “not cheap, not slow — just right” and works. The data underscores a pivotal shift.\n`;
  const flagged = flaggedSentences(body);
  const texts = flagged.map(item => item.text);
  expect(texts).toContain("That is one cycle, not an evergreen winner.");
  expect(texts).not.toContain("It is a thank-you, not a hero ad.");
  expect(texts).toContain("## The Formats That Last Longest");
  expect(texts.some(text => text.includes("underscores"))).toBe(true);
  expect(texts.some(text => text.includes("Founder"))).toBe(false);
  expect(texts.some(text => text.startsWith("Squatch"))).toBe(false);
  expect(styleLint(body).findings.map(item => item.code)).toEqual(expect.arrayContaining(["TITLE-CASE-HEADING", "AI-VOCABULARY"]));
});

it("applies a line edit only when links, numbers and quotes survive", async () => {
  const { editArticle } = await import("../src/core/autopilot-write.js");
  const { newUsage } = await import("../src/core/ai-models.js");
  const body = `First point, not second point. Second point, not third. It ran [977 days](https://x.test/a), not 900.\n`;
  const replies = { edits: [{ id: 1, text: "Second point stands alone." }, { id: 2, text: "It ran for a long time." }] };
  const server = createServer((req, res) => { let raw = ""; req.on("data", chunk => { raw += chunk; }); req.on("end", () => { res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(replies) }, finish_reason: "stop" }], usage: {} })); }); });
  await new Promise<void>(done => server.listen(0, "127.0.0.1", () => done()));
  const address = server.address(), port = typeof address === "object" && address ? address.port : 0;
  try {
    const writer = { provider: "deepseek" as const, model: "m", base: `http://127.0.0.1:${port}`, key: "k" };
    const profile = { name: "Harbor Notes" } as SiteProfile;
    const result = await editArticle(profile, body, writer, newUsage());
    expect(result.changed).toBe(1);
    expect(result.body).toContain("Second point stands alone.");
    expect(result.body).toContain("[977 days](https://x.test/a), not 900.");
  } finally { server.close(); }
});

it("never sends a split emoji to a strict JSON parser", async () => {
  const { wellFormedJson } = await import("../src/core/ai-models.js");
  const split = "Ads 🚫".slice(0, 5);
  const text = wellFormedJson({ state: { excerpt: split, ok: "🚫 fine" } });
  expect(text).not.toMatch(/\\ud83d"/i);
  expect(JSON.parse(text).state.ok).toBe("🚫 fine");
  expect(JSON.parse(text).state.excerpt).toBe("Ads \uFFFD");
});

it("repairs raw newlines and trailing commas in model JSON", async () => {
  const { parseJsonReply } = await import("../src/core/ai-models.js");
  expect(parseJsonReply('```json\n{"analysis": "line one\nline two", "items": [1, 2,],}\n```')).toEqual({ analysis: "line one\nline two", items: [1, 2] });
});

it("unwraps bold beyond the first two phrases without changing a word", async () => {
  const { trimBold } = await import("../src/core/autopilot-write.js");
  expect(trimBold("**One** and **two** and **three**.\n- **Label:** text\n| **Cell** |")).toBe("**One** and **two** and three.\n- Label: text\n| Cell |");
});

it("flags the publication claiming a source's measurements as its own", async () => {
  const { flaggedSentences, styleLint } = await import("../src/core/style-lint.js");
  const body = "On the day we measured it, the feed was thin. In our audit, 43 of 60 were Low budget. Our library holds 467 ads.\n";
  expect(styleLint(body).findings.map(item => item.code)).toContain("BORROWED-FIRST-PERSON");
  const texts = flaggedSentences(body).map(item => item.text);
  expect(texts).toContain("On the day we measured it, the feed was thin.");
  expect(texts).toContain("In our audit, 43 of 60 were Low budget.");
  expect(texts).not.toContain("Our library holds 467 ads.");
});

it("holds a draft that carries raw HTML or a script link", () => {
  const brief = { title: "T", description: "d".repeat(130) } as unknown as Brief;
  const found = { facts: [], sources: [], data: [] } as unknown as Research;
  const profile = { domain: "demo.test", links: [] } as unknown as SiteProfile;
  const codes = (body: string) => deterministicIssues(body, brief, found, profile, 1).map(issue => issue.code);
  for (const body of ["<script>fetch('https://evil.test')</script>", "An <img src=x onerror=alert(1)> here.", "[go]: javascript:alert(1)\n\nSee [go].", "<iframe\nsrc=//evil.test></iframe>"]) expect(codes(body), body).toContain("RAW-HTML");
  for (const body of ["Put `<script>` last.", "```html\n<div>ok</div>\n```", "See <https://demo.test/a> when a < b and <5 minutes pass.", "<!-- note -->"]) expect(codes(body), body).not.toContain("RAW-HTML");
});
