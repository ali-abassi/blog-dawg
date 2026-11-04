// Detect the patterns readers and editors recognise as machine writing. The catalogue follows
// Wikipedia's "Signs of AI writing" (checked 2026-11-03): puffery about significance, the AI
// vocabulary of each model era, negative parallelisms ("not X, but Y"; "X, not Y"), "-ing" tail
// clauses that add hollow analysis, title-case headings, bold-label lists and chat filler.
// Quoted text is ignored: an ad's or a reader's own words are evidence, not the writer's style.

export interface StyleFinding { code: string; count: number; examples: string[]; fix: string }
export interface StyleReport { words: number; findings: StyleFinding[]; metrics: Record<string, number> }

const AI_WORDS = [
  "additionally", "boasts", "bolstered", "crucial", "delve", "delves", "delving", "emphasizing", "enduring", "garner", "intricate", "intricacies",
  "interplay", "meticulous", "meticulously", "pivotal", "underscore", "underscores", "underscoring", "tapestry", "testament", "vibrant",
  "fostering", "showcasing", "showcases", "multifaceted", "seamless", "seamlessly", "realm", "holistic", "nuanced", "elevate", "elevates",
  "unlock", "unlocks", "unleash", "empower", "empowers", "game-changer", "landscape", "navigate", "navigating", "harness", "leverage", "leveraging",
  "streamline", "streamlined", "robust", "paramount", "quietly", "ever-evolving", "dynamic", "commendable", "noteworthy", "invaluable",
];
const PUFFERY = [
  /\b(serves|stands|acts) as (a|an|the)\b/gi, /\bis a (testament|reminder)\b/gi, /\bplays? an? (crucial|pivotal|vital|key|significant|important) role\b/gi,
  /\b(marks?|marking|represents?) a (shift|turning point|milestone)\b/gi, /\bsetting the stage\b/gi, /\bevolving landscape\b/gi, /\bdeeply rooted\b/gi,
  /\bindelible\b/gi, /\bbroader (trend|movement|shift)s?\b/gi, /\bin today['’]s\b/gi, /\bfast-paced\b/gi, /\bit['’]s (important|worth|crucial) to (note|remember|understand)\b/gi,
  /\bat the end of the day\b/gi, /\bwhen it comes to\b/gi, /\bthe (key|secret) (is|lies)\b/gi, /\bin conclusion\b/gi, /\bin summary\b/gi, /\boverall,/gi,
];
const PARALLEL = [
  /\bnot (just|only|merely|simply)\b[^.!?\n]{1,90}\bbut\b/gi,
  /\b(it|this|that)['’]?s not\b[^.!?\n]{1,70}[,;:—–-]\s*(it|this|that)['’]?s\b/gi,
  /\b(is|are|was|were) not (a|an|the)?\s?[^.!?\n,]{1,40}[.;]\s+(it|they|this|that) (is|are|was|were)\b/gi,
  /,\s+not\s+(a|an|the|just|only)?\s?[a-z][^.!?\n,]{0,40}[.!?]/gi,
  /\b(partly|mostly|sometimes|usually),? not (entirely|always|completely|really)\b/gi,
  /\bno [a-z]+, no [a-z]+, (just|only)\b/gi,
];
const TAIL_ING = /,\s+(highlighting|underscoring|emphasizing|reflecting|showcasing|ensuring|contributing|fostering|enhancing|cementing|solidifying|symbolizing|demonstrating|illustrating|reinforcing)\b[^.!?\n]*[.!?]/gi;
// The publication claiming a source's work as its own: "we measured", "our audit", "our breakdown
// of". Own data is phrased "our library", "our data" and is not matched.
const BORROWED = /\b(?:we (?:measured|tested|audited|counted|surveyed|interviewed|analy[sz]ed|reviewed|ran|tracked|scraped|studied|sampled)|our (?:audit|test|tests|survey|measurement|investigation|study|breakdown of|review of|analysis of))\b/gi;
const CHAT = [/\bi hope this helps\b/gi, /\blet me know\b/gi, /\bgreat question\b/gi, /\bcertainly[!,]/gi, /\bas an ai\b/gi, /\bbased on (the )?available information\b/gi, /\bas of my (last|latest) (update|knowledge)\b/gi];

function stripQuotes(text: string): string {
  return text.replace(/“[^”\n]*”|"[^"\n]*"|`[^`\n]*`/g, " ");
}

function prose(body: string): string {
  return body.split("\n").filter(line => !/^\s*(\||:::|```)/.test(line)).join("\n")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/<[^>]+>/g, " ");
}

function sentenceOf(text: string, index: number): string {
  const start = Math.max(text.lastIndexOf(".", index - 1), text.lastIndexOf("\n", index - 1)) + 1;
  const endMatch = /[.!?\n]/.exec(text.slice(index));
  const end = endMatch ? index + endMatch.index + 1 : text.length;
  return text.slice(start, end).trim().slice(0, 180);
}

function collect(text: string, patterns: RegExp[]): { count: number; examples: string[] } {
  let count = 0; const examples: string[] = [];
  for (const pattern of patterns) for (const match of text.matchAll(new RegExp(pattern.source, pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`))) {
    count++;
    if (examples.length < 4) examples.push(sentenceOf(text, match.index ?? 0));
  }
  return { count, examples: [...new Set(examples)] };
}

export function styleLint(body: string): StyleReport {
  const text = stripQuotes(prose(body));
  const plain = text.replace(/^#+\s.*$/gm, " ");
  const words = plain.split(/\s+/).filter(word => /[\p{L}\p{N}]/u.test(word)).length || 1;
  const per1000 = (count: number) => Math.round(count / words * 10000) / 10;
  const findings: StyleFinding[] = [];
  const add = (code: string, count: number, examples: string[], fix: string) => { if (count) findings.push({ code, count, examples, fix }); };

  const vocab: string[] = [];
  for (const word of AI_WORDS) for (const match of plain.matchAll(new RegExp(`\\b${word.replace("-", "\\-")}\\b`, "gi"))) { vocab.push(match[0].toLowerCase()); void match; }
  const vocabDensity = per1000(vocab.length);
  if (vocab.length >= 3 || vocabDensity > 2.5) add("AI-VOCABULARY", vocab.length, [...new Set(vocab)].slice(0, 8), `Replace these words with plain, specific ones (or cut them): ${[...new Set(vocab)].slice(0, 8).join(", ")}.`);

  const puffery = collect(plain, PUFFERY);
  if (puffery.count) add("PUFFERY", puffery.count, puffery.examples, "Cut claims about significance or broader trends and stock transitions; say the concrete thing instead (use is/are/has, not serves as/stands as/plays a role).");

  const parallel = collect(plain, PARALLEL);
  if (parallel.count > 2) add("NEGATIVE-PARALLELISM", parallel.count, parallel.examples, `Rewrite these contrast constructions ("not X but Y", "X, not Y", "it's not X, it's Y") as direct statements; keep at most one in the article.`);

  const tails = collect(plain, [TAIL_ING]);
  if (tails.count > 1) add("ING-TAIL", tails.count, tails.examples, "Remove the trailing '-ing' clauses that comment on significance (', highlighting...', ', ensuring...'); end the sentence at the fact or make the consequence its own concrete sentence.");

  const borrowed = collect(plain, [BORROWED]);
  if (borrowed.count) add("BORROWED-FIRST-PERSON", borrowed.count, borrowed.examples, "If this research, test or article belongs to a source, attribute it by name (\"Moda measured\", \"Moda's breakdown\") instead of \"we\" or \"our\".");
  const chat = collect(text, CHAT);
  if (chat.count) add("CHAT-FILLER", chat.count, chat.examples, "Remove conversational filler addressed to a chat user.");

  const headings = [...body.matchAll(/^#{2,3}\s+(.+)$/gm)].map(match => (match[1] ?? "").trim());
  const titleCase = headings.filter(heading => {
    const rest = heading.split(/\s+/).slice(1).filter(word => /^[A-Za-z]{4,}$/.test(word));
    return rest.length >= 2 && rest.filter(word => /^[A-Z]/.test(word)).length / rest.length > 0.6;
  });
  if (titleCase.length) add("TITLE-CASE-HEADING", titleCase.length, titleCase.slice(0, 4), "Write headings in sentence case: capitalise only the first word and proper names.");

  const labelLists = (body.match(/^\s*[-*]\s+\*\*[^*]+\*\*:?/gm) ?? []).length;
  if (labelLists >= 4) add("BOLD-LABEL-LIST", labelLists, [], "Turn the bold-label bullet lists into prose or a table; keep at most one short labelled list.");
  const bold = (text.match(/\*\*[^*\n]+\*\*/g) ?? []).length;
  if (per1000(bold) > 6) add("BOLD-OVERUSE", bold, [], "Use bold only for the one or two phrases a skimming reader must not miss.");

  const dashes = (text.match(/—/g) ?? []).length;
  if (per1000(dashes) > 5) add("EM-DASHES", dashes, [], "Replace most em dashes with full stops, commas or parentheses; keep a few at most.");

  const sentences = plain.split(/(?<=[.!?])\s+/).map(sentence => sentence.split(/\s+/).filter(Boolean).length).filter(count => count >= 3);
  const mean = sentences.reduce((sum, count) => sum + count, 0) / Math.max(1, sentences.length);
  const sd = Math.sqrt(sentences.reduce((sum, count) => sum + (count - mean) ** 2, 0) / Math.max(1, sentences.length));
  return { words, findings, metrics: { aiVocabularyPer1000: vocabDensity, puffery: puffery.count, negativeParallelisms: parallel.count, ingTails: tails.count, titleCaseHeadings: titleCase.length, boldPer1000: per1000(bold), emDashesPer1000: per1000(dashes), sentenceMean: Math.round(mean * 10) / 10, sentenceSd: Math.round(sd * 10) / 10 } };
}

// ---------------------------------------------------------------- sentence-level findings

export interface FlaggedSentence { text: string; problems: string[] }

const SPLIT = /(?<!\b(?:Dr|Mr|Mrs|Ms|St|Jr|Sr|vs|Inc|Ltd|Co|No|Fig|e\.g|i\.e|etc|approx)\.)(?<=[.!?])\s+(?=[A-Z0-9"“(\[*])/;

// The exact sentences (as they appear in the Markdown) that carry a pattern, for a surgical edit.
// Tables, code, quotes blocks and example cards are left alone.
export function flaggedSentences(body: string): FlaggedSentence[] {
  const out: FlaggedSentence[] = [];
  let inFence = false, inCard = false, dashes = 0, contrasts = 0;
  for (const line of body.split("\n")) {
    if (/^```/.test(line)) { inFence = !inFence; continue; }
    if (/^:::/.test(line)) { inCard = !inCard && !/^:::\s*$/.test(line) ? true : false; continue; }
    if (inFence || inCard || /^\s*(\||>|<|!\[)/.test(line) || !line.trim()) continue;
    if (/^#{2,3}\s/.test(line)) {
      const heading = line.replace(/^#+\s+/, "");
      const rest = heading.split(/\s+/).slice(1).filter(word => /^[A-Za-z]{4,}$/.test(word));
      if (rest.length >= 2 && rest.filter(word => /^[A-Z]/.test(word)).length / rest.length > 0.6) out.push({ text: line, problems: ["title-case heading"] });
      continue;
    }
    const content = line.replace(/^\s*([-*]|\d+[.)])\s+/, "");
    for (const sentence of content.split(SPLIT)) {
      const plain = stripQuotes(sentence.replace(/!\[[^\]]*\]\([^)]*\)/g, " ").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1"));
      const problems: string[] = [];
      if (PARALLEL.some(pattern => new RegExp(pattern.source, "i").test(plain))) { contrasts++; if (contrasts > 1) problems.push("contrast formula (\"not X but Y\" / \"X, not Y\")"); }
      if (plain.includes("—")) { dashes++; if (dashes > 2) problems.push("em dash"); }
      if (PUFFERY.some(pattern => new RegExp(pattern.source, "i").test(plain))) problems.push("significance padding or stock phrase");
      if (new RegExp(TAIL_ING.source, "i").test(plain)) problems.push("trailing -ing commentary clause");
      if (new RegExp(BORROWED.source, "i").test(plain)) problems.push("first-person claim of research or an article: if it belongs to a source, name the source instead of \"we\"/\"our\"");
      const vocab = AI_WORDS.filter(word => new RegExp(`\\b${word.replace("-", "\\-")}\\b`, "i").test(plain));
      if (vocab.length) problems.push(`AI vocabulary: ${vocab.join(", ")}`);
      if (problems.length && sentence.trim().length > 3) out.push({ text: sentence.trim(), problems });
    }
  }
  return out.slice(0, 40);
}
