// Every instruction the autopilot sends to a writer model lives here, so the prompts can be read,
// reviewed and evaluated together. House pattern (from OpenAI's GPT-5 guide, Anthropic's prompting
// guide and DeepSeek's API docs, checked 2026-11-03):
//   - outcome first: the goal and what good looks like, then rules, each with its reason;
//   - long material first inside XML-style tags, the task last (Anthropic measured up to 30% gains);
//   - say what to do, and name the specific failure patterns to avoid;
//   - a concrete JSON example for every JSON answer (DeepSeek's JSON mode needs one);
//   - one style sheet shared by the writer, the line editor and the reviser.
import type { SiteProfile } from "./autopilot-config.js";

export interface Prompt { system: string; user: string }

export const tag = (name: string, body: string): string => `<${name}>\n${body.trim()}\n</${name}>`;
const json = (value: unknown): string => JSON.stringify(value, null, 2);
const lines = (items: string[]): string => items.map(item => `- ${item}`).join("\n");

export function publicationBlock(profile: SiteProfile, options: { posts?: boolean; datasets?: boolean } = {}): string {
  const parts = [
    `Name: ${profile.name} (${profile.origin}${profile.basePath})`,
    `About: ${profile.description || "not stated"}`,
    `Readers: ${profile.audience || "not stated"}`,
    `What it offers them: ${profile.offer || "not stated"}${profile.offerUrl ? ` (${profile.offerUrl})` : ""}`,
  ];
  if (profile.avoid.length) parts.push(`Never write about: ${profile.avoid.join("; ")}`);
  if (profile.hubs.length) parts.push(`Topic hubs: ${profile.hubs.map(hub => hub.name).join("; ")}`);
  if (options.posts !== false && profile.posts.length) parts.push(`Existing posts:\n${lines(profile.posts.map(post => post.title))}`);
  if (options.datasets !== false && profile.datasets.length) parts.push(`First-party datasets:\n${lines(profile.datasets.map(data => `${data.file}: ${data.rows} rows; fields ${data.fields.slice(0, 20).join(", ")}`))}`);
  return tag("publication", parts.join("\n"));
}

// ---------------------------------------------------------------- house rules

// Stock phrases the writer is told never to use; autopilot-qa checks for them too. The wider
// machine-writing patterns (contrast formulas, em dashes, padding) are fixed afterwards by the
// surgical line edit, because a long list of bans in the writer prompt flattened the prose and
// cost depth in the 2026-11-03 eval.
export const BANNED_PHRASES = [
  "in today's", "fast-paced", "delve", "dive into", "deep dive", "game-changer", "game changer", "unlock the", "unleash", "elevate your", "embark", "realm of",
  "tapestry", "landscape of", "ever-evolving", "navigate the", "harness the power", "it's important to note", "it is important to note", "it's worth noting",
  "it is worth noting", "in conclusion", "in summary,", "whether you're a", "look no further", "seamless", "supercharge", "skyrocket", "revolutionize",
  "cutting-edge", "best-in-class", "a testament to", "plays a crucial role", "let's explore", "buckle up", "without further ado", "at the end of the day",
  "first and foremost", "rest assured", "it goes without saying", "in this article", "in this guide, we", "stay tuned", "the power of",
];

// ---------------------------------------------------------------- setup and ideas

export function inferBriefPrompt(facts: string): Prompt {
  return {
    system: "You write the editorial brief for a publication's blog from what its site says about itself. You are specific and you never invent claims about the business.",
    user: `${tag("site", facts)}

${tag("task", `Write the blog's brief.
- audience: one or two sentences naming who reads this blog and the job they are trying to get done.
- offer: one sentence on what the site gives them.
- offerUrl: the navigation path that best represents the offer, copied exactly from the navigation, or "".
- avoid: up to 4 topics or claims this publication should never write about because they are off-brand, risky or misleading for it.`)}

Answer in json like this example:
${json({ audience: "Independent cafe owners who want to cut food waste without cutting the menu.", offer: "A stock-tracking app that tells the kitchen what to prep each morning.", offerUrl: "/pricing", avoid: ["Health or nutrition claims", "Competitor pricing we cannot verify"] })}`,
  };
}

export function communityQueriesPrompt(profile: SiteProfile, seeds: string[]): Prompt {
  return {
    system: "You plan web searches that surface real threads where people ask for help. You write queries the way people phrase their problems, not the way marketers name topics.",
    user: `${publicationBlock(profile, { datasets: false })}
${seeds.length ? `\n${tag("owner_seeds", lines(seeds))}\n` : ""}
${tag("task", `Write 5 short search queries that would find forum threads (Reddit, Quora, Hacker News, Stack Exchange, Indie Hackers) where this publication's readers ask for help with problems it can answer. Cover beginners and experienced practitioners, and at least one buying or comparison question.`)}

Answer in json like this example:
${json({ queries: ["how do I know which ad creative is actually working", "best way to research competitor tiktok ads reddit"] })}`,
  };
}

export function communityQuestionsPrompt(profile: SiteProfile, threads: string): Prompt {
  return {
    system: "You extract the questions real people asked in online threads. You never invent a question, and every question you return is backed by a verbatim quote from the thread.",
    user: `${tag("threads", threads)}

${publicationBlock(profile, { datasets: false })}

${tag("task", `List up to 12 distinct questions this publication's readers actually asked in the threads above and that the publication could answer well.
- question: rewrite it as a clear, complete search-style question.
- thread: the [index] of the thread it came from.
- quote: 8-30 words copied exactly from that thread that show the question. Copy character for character; the quote is checked against the thread text and dropped if it does not match.
Skip off-topic, promotional and duplicate questions.`)}

Answer in json like this example:
${json({ questions: [{ question: "How can I tell which of my competitor's ads are profitable?", thread: 3, quote: "is there any way to tell if those ads are actually making them money or not" }] })}`,
  };
}

export function dataIdeasPrompt(profile: SiteProfile, datasets: string): Prompt {
  return {
    system: "You find article ideas that only this publication can write, because answering them needs its own data. You think like an editor looking for an original story in a dataset.",
    user: `${tag("datasets", datasets)}

${publicationBlock(profile, { datasets: false })}

${tag("task", `Propose up to 6 questions the readers search for that these datasets answer with specific numbers or examples nobody else has.
- question: phrased as a reader would search it.
- dataFiles: the dataset files the answer needs, copied exactly from the list.
- angle: one sentence on what the data shows that other pages cannot.
Do not repeat an existing post. Prefer questions with a clear, checkable answer over broad overviews.`)}

Answer in json like this example:
${json({ ideas: [{ question: "Which ad formats do skincare brands keep running for 90 days or more?", dataFiles: ["content/data/ad-formats.json"], angle: "Counts and run lengths per format from 467 real ads, not opinions." }] })}`,
  };
}

// ---------------------------------------------------------------- research

export function researchPlanPrompt(profile: SiteProfile, question: string, angle: string, evidence: string[]): Prompt {
  return {
    system: "You plan research for an article the way a careful editor does: from several reader perspectives, aiming for primary sources and hard evidence.",
    user: `${publicationBlock(profile, { posts: false, datasets: false })}

${tag("question", question)}
${angle ? `${tag("planned_angle", angle)}\n` : ""}${tag("why_people_ask", lines(evidence))}

${tag("task", `1. readerQuestions: 5-8 specific sub-questions the readers need answered, from different perspectives: a beginner, an experienced practitioner, a skeptic, and a buyer comparing options.
2. searchQueries: 5 web searches, each aimed at a different kind of evidence:
   - official documentation or primary sources;
   - studies, benchmarks or datasets with numbers;
   - practitioners' first-hand accounts;
   - comparisons or reviews;
   - what changed recently.
   Write them as a person would search, and do not repeat the question.`)}

Answer in json like this example:
${json({ readerQuestions: ["What counts as a long-running ad?", "Do long-running ads mean profitable ads?"], searchQueries: ["meta ad library active ads start date documentation", "study ad creative lifespan days 2026"] })}`,
  };
}

export function factsPrompt(question: string, sources: string): Prompt {
  return {
    system: "You extract facts for a researcher. Every fact is backed by a quote copied character for character from the page text. You never paraphrase inside a quote, join sentences, or add numbers.",
    user: `${tag("sources", sources)}

${tag("question", question)}

${tag("task", `From each source, extract up to 8 facts that help answer the question: numbers, findings, definitions, named examples, steps, prices, dates and expert statements. Prefer specific and recent facts. Skip slogans and generic advice.
- source: the source id, such as S2.
- claim: one sentence in your own words, saying no more than the quote.
- quote: 10-60 words copied exactly from that source. It is checked against the page text and dropped if it does not match.
- attribution: who states it, such as "TikTok documentation", "Ahrefs study of 300 sites" or "Diffshop (vendor claim)". Vendor pages describing their own product are vendor claims.`)}

Answer in json like this example:
${json({ facts: [{ source: "S2", claim: "The free plan includes 3 brand trackers.", quote: "Our free plan lets you track up to 3 brands with weekly refreshes.", attribution: "Adtrack (vendor claim)" }] })}`,
  };
}

// ---------------------------------------------------------------- brief

export function briefPrompt(profile: SiteProfile, input: { question: string; intent: string; format: string; sections: string[]; angle: string; readerQuestions: string[]; competitors: string; facts: string; data: string; links: string }): Prompt {
  return {
    system: "You are the editor planning the single most useful page on the web for one question. You plan from evidence, never from guesses, and you know a page earns its place by giving readers something the other pages do not.",
    user: `${tag("competitor_pages", input.competitors || "(no web sources found)")}

${tag("facts", input.facts || "(none)")}

${input.data ? `${tag("own_data", input.data)}\n\n` : ""}${tag("site_pages", input.links || "(none)")}

${publicationBlock(profile, { datasets: false })}

${tag("question", input.question)}
Intent: ${input.intent}. Format: ${input.format} (typical sections: ${input.sections.join("; ")}).
${input.angle ? `Planned angle: ${input.angle}\n` : ""}Reader sub-questions: ${input.readerQuestions.join(" | ")}

${tag("task", `Plan the article.
- scope: the exact scope of the question (for example "beauty and personal-care brands only, Meta ads, our library").
- analysis: work the answer out before stating it. List the evidence rows and facts that are inside the scope, with their numbers, and what they show; note what is outside the scope and must not be used as the answer. Count from the data; do not estimate.
- answer: the direct answer in 1-2 sentences that follows from the analysis and stays inside the scope.
- tableStakes: what every competitor page already says (the article must cover it briefly).
- angle: what this page gives the reader that the competitor pages do not, grounded in the facts or the publication's own data. Be concrete: name the numbers, examples or method.
- gaps: 2-4 specific things the competitor pages miss that this page will cover.
- outline: 4-7 sections. Each has a heading in sentence case that states a reader's question or its answer (never "Introduction" or "Conclusion"), 2-4 points, and the fact ids or dataset rows it uses. One section carries a worked example with real values.
- faq: 2-4 follow-up questions the outline does not answer.
- titles: 5 options in sentence case, at most 60 characters, specific, containing the core words of the question, no clickbait and no colons stacking two ideas.
- description: one sentence of 120-155 characters naming the concrete payoff for the reader.
- slug: 3-7 lowercase words joined by hyphens, most important word first.
- internalLinks: 2-4 paths copied exactly from <site_pages> that genuinely help this reader, with why.
- imageIdea: one real-world scene for the cover photo that shows the subject, with no text, screens or logos.
- imageAlt: alt text for that scene, under 125 characters.`)}

Answer in json like this example:
${json({ scope: "...", analysis: "...", answer: "...", tableStakes: ["..."], angle: "...", gaps: ["..."], outline: [{ heading: "How long do winning ads run?", points: ["..."], facts: ["F3", "ad-formats.json: unboxing"] }], faq: ["..."], titles: ["..."], description: "...", slug: "winning-ad-run-length", internalLinks: [{ path: "/blog/example", why: "..." }], imageIdea: "...", imageAlt: "..." })}`,
  };
}

// ---------------------------------------------------------------- write, edit, revise

export interface WriteInput { question: string; title: string; answer: string; angle: string; gaps: string[]; outline: string; faq: string[]; facts: string; data: string; links: string; voiceSample: string; minWords: number; voice: string; offerUrl: string }

// The writer prompt is deliberately short and close to the version that won the 2026-11-03 eval:
// focused, decisive articles came from a few clear rules, not from an exhaustive style sheet.
export function writerSystem(profile: SiteProfile, input: Pick<WriteInput, "voice" | "minWords" | "offerUrl">): string {
  return [
    `You are the senior writer and editor for ${profile.name}. You write the single most useful page on the web for one question. Readers: ${profile.audience || profile.description}.`,
    "Rules:",
    "1. Open with the answer. The first paragraph is 2-3 short sentences, under 70 words, that answer the question directly and say who it helps. No preamble, no \"In this article\", no throat-clearing.",
    "2. Answer exactly the question asked, in its exact scope. If it asks about one category, platform or period, base the answer on evidence from that scope and say plainly where the evidence runs out. Stay on the reader's core need; skip tangents, however interesting.",
    "3. Every specific fact (number, date, name, study, quote, price, result) comes from <facts> or <own_data>. Link a web source inline the first time you use it, as [descriptive anchor](url). Attribute vendor claims to the vendor. A source's own tests, audits, measurements and articles belong to the source: write \"Moda measured\" or \"Moda's breakdown\", never \"we measured\" or \"our audit\", even when the source writes in the first person. \"We\" and \"our\" are only for the publication's own data and pages. Never invent numbers, studies, customers, quotes or personal experiences. When the evidence is thin on a point, say less.",
    "4. Use the publication's own data where it answers this question: it is what makes this page better than the others. Copy numbers exactly. Say once, briefly, what the data covers.",
    "5. Follow the outline. Use ## headings in sentence case, phrased as the reader's question or the specific answer; never \"Introduction\" or \"Conclusion\". Each section must make sense if quoted on its own. Short paragraphs (at most 4 sentences). Use a table to compare 3 or more items on the same attributes and numbered steps for a procedure. Include one concrete worked example: use real values from <facts> or <own_data> when they fit; otherwise make it an openly hypothetical illustration in its own paragraph that starts with \"Say\" or \"Suppose\" and states nothing about real companies.",
    `6. Link 2-4 of the publication's pages from <site_pages> where they genuinely help, with descriptive anchor text. ${input.offerUrl ? `Mention ${input.offerUrl} once where it is the natural next step, never as a hard sell. ` : ""}Use only those internal paths and only the source URLs in <facts>; no other links.`,
    "7. End with \"## Frequently asked questions\": 2-4 questions as ### headings, each answered in one short paragraph, only questions not already answered above.",
    `8. Voice: ${input.voice} At most one caveat in the whole article. No exclamation marks, no emoji, no rhetorical questions as openers. Never mention AI, models, or how the article was written.`,
    `9. Never use these phrases: ${BANNED_PHRASES.join("; ")}.`,
    `10. Length: at least ${input.minWords} words of real substance; no padding or repetition.`,
    "Output the article body in Markdown only: no front matter, no # title, no closing summary section.",
  ].join("\n");
}

function materials(input: WriteInput): string {
  return [
    tag("facts", input.facts || "(none)"),
    input.data ? tag("own_data", input.data) : "",
    tag("site_pages", input.links || "(none)"),
    input.voiceSample ? tag("voice_sample", `An excerpt from this publication that shows its house voice. Match its rhythm and register, not its topic or facts.\n\n${input.voiceSample}`) : "",
    tag("brief", `Question: ${input.question}
Title: ${input.title}
Direct answer: ${input.answer}
What this page adds that others do not: ${input.angle}
Gaps to fill: ${input.gaps.join("; ")}
Outline:
${input.outline}
FAQ to answer: ${input.faq.join(" | ")}`),
  ].filter(Boolean).join("\n\n");
}

export function draftPrompt(profile: SiteProfile, input: WriteInput): Prompt {
  return {
    system: writerSystem(profile, input),
    user: `${materials(input)}

${tag("task", `Write the article for the question \"${input.question}\", following the brief and the rules.`)}`,
  };
}

// The line edit is surgical: it rewrites only the flagged sentences and returns replacements,
// which code applies one for one. Rewriting the whole article flattened its rhythm and analysis
// in the 2026-11-03 eval; targeted swaps keep everything that already works.
export function lineEditPrompt(profile: SiteProfile, sentences: { id: number; text: string; problems: string[] }[]): Prompt {
  return {
    system: `You are the line editor of ${profile.name}. You fix individual sentences so they read like an experienced human expert wrote them and say only what the evidence supports.`,
    user: `${tag("sentences", sentences.map(item => `[${item.id}] ${item.text}\n    problems: ${item.problems.join("; ")}`).join("\n"))}

${tag("task", `Rewrite each sentence to remove its listed problems.
- Keep every fact, number, name, link and quotation exactly; Markdown links must survive unchanged.
- Contrast formula ("not X but Y", "X, not Y", "it's not X, it's Y"): state the positive point directly.
- Em dashes: use a full stop, comma, colon or parentheses instead.
- Significance padding or trailing "-ing" commentary: cut it and end at the fact.
- AI vocabulary: use the plain word.
- Title-case heading: sentence case, keeping proper names.
- Unsupported claim or unsourced number: delete that claim or number from the sentence and keep the rest; if nothing useful is left, return an empty text to delete the sentence. Never add a new fact or number.
- Editor note: apply the editor's fix to this sentence, as narrowly as possible. A table row stays a table row with the same columns.
- Keep the sentence's role and roughly its length; vary rhythm naturally. Return the sentence unchanged only if it has no real problem.`)}

Answer in json like this example:
${json({ edits: [{ id: 3, text: "Run length shows the brand kept paying for the ad. Profit is a separate question." }] })}`,
  };
}

export function revisePrompt(profile: SiteProfile, input: WriteInput, draft: string, notes: string[]): Prompt {
  return {
    system: writerSystem(profile, input),
    user: `${materials(input)}

${tag("draft", draft)}

${tag("editor_notes", notes.map((note, index) => `${index + 1}. ${note}`).join("\n"))}

${tag("task", "An editor reviewed the draft. Fix every numbered note, change nothing else that already works, and return the complete revised article body. When a note says a claim is unsupported, remove it or reduce it to what <facts> or <own_data> state; never add a new source.")}`,
  };
}

// ---------------------------------------------------------------- image and audit

export function imagePromptPrompt(input: { title: string; answer: string; scene: string; style: string; colours: string[]; failed: string[] }): Prompt {
  return {
    system: "You write image-model prompts for editorial cover photos. A prompt is a short brief in Label: value lines, ordered the way a viewer reads the picture.",
    user: `${tag("article", `Title: ${input.title}\nWhat it answers: ${input.answer}\nScene idea: ${input.scene || "a real-world scene that shows the subject"}`)}

${tag("house_style", `${input.style}\nBrand colours to echo subtly: ${input.colours.join(", ") || "none given"}`)}
${input.failed.length ? `\n${tag("last_attempt_failed", `${input.failed.join("; ")}. Change the scene to avoid this.`)}\n` : ""}
${tag("task", `Write the prompt in these lines:
- Goal: a 16:9 editorial cover photo for the article.
- Layout: where the subject sits, and exactly how many people or objects.
- Subject: concrete details.
- Camera: lens, angle, depth of field, light.
- Colour: 3-4 named colours.
- Avoid: text, letters, numbers, logos, watermarks, screens with readable words, extra fingers, a stock-photo look.
Also write alt text, under 125 characters, describing the scene for a blind reader.`)}

Answer in json like this example:
${json({ prompt: "Goal: a 16:9 editorial cover photo...\nLayout: ...\nSubject: ...\nCamera: ...\nColour: ...\nAvoid: ...", alt: "A cafe owner weighing flour at a steel counter at dawn" })}`,
  };
}

export function claimsPrompt(article: string): Prompt {
  return {
    system: "You are a fact-checker. You list the checkable factual claims in an article so each can be verified. You do not judge them.",
    user: `${tag("article", article)}

${tag("task", `List every specific, checkable claim: numbers and percentages, prices, dates, product features, what a named company, tool, source or study says or does, quotes, and the article's factual conclusions (for example "the formats that last longest in beauty are X and Y", "Z leads the category"). Conclusions must follow from the evidence too. Skip advice, opinions, definitions, statements about the article itself or how it was researched ("this page counts...", "we did not verify..."), and hypothetical illustrations (a paragraph that opens with "Say" or "Suppose"). Copy each claim as a short span from the article, word for word. At most 30 claims.`)}

Answer in json like this example:
${json({ claims: ["Winning Hunter starts at $49/month after a 3-day free trial", "Six of those ran 90 days or more"] })}`,
  };
}

// ---------------------------------------------------------------- editor-in-chief review

// A different, stronger model reviews the draft the way an editor-in-chief would. In the
// 2026-11-03 eval it caught what the decision model scored as correct: an answer that
// contradicted the article's own later numbers.
export function editorReviewPrompt(profile: SiteProfile, input: { question: string; title: string; facts: string; data: string; draft: string; previous?: { quote: string; issue: string; fix: string }[] }): Prompt {
  return {
    system: `You are the editor-in-chief of ${profile.name}, a publication for ${profile.audience || "its readers"}. You decide whether a draft is published as-is. You check correctness against the evidence, internal consistency, whether it answers the exact question asked, usefulness, and whether it reads like a respected human expert wrote it. You are strict and specific.`,
    user: `${tag("evidence", input.facts || "(none)")}

${input.data ? `${tag("own_data", input.data.slice(0, 60000))}\n\n` : ""}${tag("draft", `Title: ${input.title}\n\n${input.draft}`)}

${input.previous?.length ? `${tag("your_last_review", input.previous.map((item, index) => `${index + 1}. "${item.quote}": ${item.issue} Fix asked: ${item.fix}`).join("\n"))}\n\n` : ""}${tag("task", `The reader's question: "${input.question}".
Decide whether this draft can be published without a human edit.${input.previous?.length ? " You reviewed an earlier version; first check whether each problem in <your_last_review> is fixed, and list any that is not." : ""}
Major problems are errors that would mislead a reader or embarrass the publication: a claim the evidence does not support, a statement contradicted elsewhere in the draft, an answer outside the question's scope, a missing core part of the answer, an invented specific, or the publication claiming as its own ("we measured", "our audit", "our breakdown") research or articles that belong to a source. Framing, emphasis, wording and structure preferences are minor. Ignore small matters of taste.
- publish: true only if there are no major problems.
- problems: each with a short exact quote from the draft, the issue, the fix, and severity "major" or "minor".`)}

Answer in json like this example:
${json({ publish: false, problems: [{ quote: "only one beauty ad crossed 90 days", issue: "Contradicted later: three offer ads ran 95-132 days.", fix: "Say four beauty ads crossed 90 days: one founder video and three offer-led ads.", severity: "major" }] })}`,
  };
}
