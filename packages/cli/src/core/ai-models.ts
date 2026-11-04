// Model clients for the autopilot: a writer (any OpenAI-compatible chat API), Perplexity's
// decision model, Exa web research and an image model. Keys come from the environment only and
// are never written to output or artifacts. BLOGDAWG_*_BASE overrides an endpoint (tests, proxies).

type Json = Record<string, unknown>;
const str = (value: unknown): string => typeof value === "string" ? value : "";
const num = (value: unknown): number => typeof value === "number" && Number.isFinite(value) ? value : 0;
const list = (value: unknown): Json[] => Array.isArray(value) ? value.filter((item): item is Json => Boolean(item) && typeof item === "object") : [];

export class ModelError extends Error {}

function redact(text: string): string {
  let out = text;
  for (const name of ["DEEPSEEK_API_KEY", "OPENAI_API_KEY", "OPENROUTER_API_KEY", "PERPLEXITY_API_KEY", "EXA_API_KEY", "BLOGDAWG_LLM_KEY"]) {
    const value = process.env[name];
    if (value && value.length > 8) out = out.split(value).join("[redacted]");
  }
  return out;
}

const sleep = (ms: number) => new Promise(done => setTimeout(done, ms));

// Slicing text can split an emoji's surrogate pair; strict JSON parsers (Perplexity's) reject the
// lone half. Replace lone surrogates before anything leaves the client.
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;
export function wellFormedJson(body: unknown): string {
  return JSON.stringify(body, (_key, value: unknown) => typeof value === "string" ? value.replace(LONE_SURROGATE, "\uFFFD") : value);
}

export async function postJson(url: string, body: unknown, headers: Record<string, string>, timeoutMs: number, attempts = 3): Promise<Json> {
  let last = "";
  const payload = wellFormedJson(body);
  for (let attempt = 1; attempt <= attempts; attempt++) {
    let status = 0;
    try {
      const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: payload, signal: AbortSignal.timeout(timeoutMs) });
      status = response.status;
      const text = await response.text();
      if (response.ok) {
        try { return JSON.parse(text) as Json; } catch { throw new ModelError(`${new URL(url).host} returned a non-JSON body.`); }
      }
      last = `${new URL(url).host} HTTP ${status}: ${redact(text).slice(0, 400)}`;
      if (status !== 429 && status < 500) break;
    } catch (error) {
      if (error instanceof ModelError) throw error;
      last = `${new URL(url).host}: ${redact(error instanceof Error ? error.message : String(error))}`;
    }
    if (attempt < attempts) await sleep(1500 * attempt * (status === 429 ? 3 : 1));
  }
  throw new ModelError(last);
}

// ---------------------------------------------------------------- usage ledger

export interface Usage { calls: number; inputTokens: number; outputTokens: number; reportedUsd: number; images: number; searches: number; decisions: number }
export function newUsage(): Usage { return { calls: 0, inputTokens: 0, outputTokens: 0, reportedUsd: 0, images: 0, searches: 0, decisions: 0 }; }
export function addUsage(into: Usage, from: Usage): void {
  for (const key of Object.keys(into) as (keyof Usage)[]) into[key] += from[key];
  into.reportedUsd = Math.round(into.reportedUsd * 10000) / 10000;
}

// ---------------------------------------------------------------- writer

export type WriterProvider = "deepseek" | "openai" | "openrouter" | "custom";
export const WRITERS: Record<Exclude<WriterProvider, "custom">, { key: string; base: string; model: string }> = {
  deepseek: { key: "DEEPSEEK_API_KEY", base: "https://api.deepseek.com/v1", model: "deepseek-flash" },
  openai: { key: "OPENAI_API_KEY", base: "https://api.openai.com/v1", model: "gpt-5.5" },
  openrouter: { key: "OPENROUTER_API_KEY", base: "https://openrouter.ai/api/v1", model: "deepseek/deepseek-v4.1-flash" },
};

export interface Writer { provider: WriterProvider; model: string; base: string; key: string }

// "auto" picks the first configured provider; "openai:gpt-5.5" or "deepseek" pins one. A custom
// OpenAI-compatible endpoint is BLOGDAWG_LLM_BASE + BLOGDAWG_LLM_KEY (+ BLOGDAWG_LLM_MODEL).
export function resolveWriter(spec = "auto"): Writer {
  const [name = "auto", pinned = ""] = spec.split(/:(.*)/s);
  if (name === "custom" || (name === "auto" && process.env.BLOGDAWG_LLM_BASE && process.env.BLOGDAWG_LLM_KEY)) {
    const base = process.env.BLOGDAWG_LLM_BASE ?? "", key = process.env.BLOGDAWG_LLM_KEY ?? "", model = pinned || process.env.BLOGDAWG_LLM_MODEL || "";
    if (!base || !key || !model) throw new ModelError("A custom writer needs BLOGDAWG_LLM_BASE, BLOGDAWG_LLM_KEY and a model (BLOGDAWG_LLM_MODEL or custom:<model>).");
    return { provider: "custom", model, base: base.replace(/\/+$/, ""), key };
  }
  const order = name === "auto" ? (Object.keys(WRITERS) as (keyof typeof WRITERS)[]) : [name as keyof typeof WRITERS];
  for (const provider of order) {
    const spec = WRITERS[provider];
    if (!spec) throw new ModelError(`Unknown writer "${name}". Use auto, deepseek, openai, openrouter or custom.`);
    const key = process.env[spec.key] ?? "";
    if (!key) { if (name !== "auto") throw new ModelError(`The ${provider} writer needs ${spec.key}.`); continue; }
    const override = process.env[`BLOGDAWG_${provider.toUpperCase()}_BASE`];
    return { provider, model: pinned || spec.model, base: (override || spec.base).replace(/\/+$/, ""), key };
  }
  throw new ModelError(`No writer model key is set. Set one of ${Object.values(WRITERS).map(item => item.key).join(", ")}, or BLOGDAWG_LLM_BASE + BLOGDAWG_LLM_KEY.`);
}

export interface ChatMessage { role: "system" | "user" | "assistant"; content: string }

export type Effort = "low" | "high" | "max";
export interface ChatOptions { json?: boolean; maxTokens?: number; timeoutMs?: number; effort?: Effort; retried?: boolean }

export async function chat(writer: Writer, messages: ChatMessage[], usage: Usage, options: ChatOptions = {}): Promise<string> {
  const body: Json = { model: writer.model, messages };
  if (options.json) body.response_format = { type: "json_object" };
  const reasoning = writer.provider === "openai" && /^gpt-5|^gpt-6|^o\d/.test(writer.model);
  if (reasoning) body.max_completion_tokens = options.maxTokens ?? 16000;
  else body.max_tokens = options.maxTokens ?? 8000;
  // DeepSeek thinks by default at "high"; cheap steps ask for less, the article for more.
  if (options.effort && writer.provider === "deepseek") body.reasoning_effort = options.effort;
  if (options.effort && reasoning) body.reasoning_effort = options.effort === "max" ? "high" : options.effort;
  if (writer.provider === "openrouter") body.usage = { include: true };
  const response = await postJson(`${writer.base}/chat/completions`, body, { Authorization: `Bearer ${writer.key}` }, options.timeoutMs ?? 300000);
  const choice = list(response.choices)[0] ?? {};
  const message = (choice.message ?? {}) as Json;
  const tokens = (response.usage ?? {}) as Json;
  usage.calls += 1;
  usage.inputTokens += num(tokens.prompt_tokens);
  usage.outputTokens += num(tokens.completion_tokens);
  usage.reportedUsd += num(tokens.cost);
  const text = str(message.content).trim();
  if (!text) {
    // A thinking model can spend the whole budget reasoning and return nothing ("length"), and
    // DeepSeek's JSON mode can return blanks. Retry once with more room and less thinking.
    const finish = str(choice.finish_reason) || "unknown";
    if (!options.retried && (finish === "length" || options.json)) {
      const lower: Effort = options.effort === "max" ? "high" : "low";
      return chat(writer, messages, usage, { ...options, retried: true, effort: lower, maxTokens: Math.min(32000, (options.maxTokens ?? 8000) * 2) });
    }
    throw new ModelError(`${writer.provider} ${writer.model} returned an empty answer (finish: ${finish}).`);
  }
  return text;
}

// Repair the two mistakes models make most in long JSON: raw newlines or tabs inside strings and
// trailing commas. Anything worse is retried.
export function repairJson(text: string): string {
  let out = "", inString = false, escaped = false;
  for (const char of text) {
    if (inString) {
      if (escaped) { escaped = false; out += char; continue; }
      if (char === "\\") { escaped = true; out += char; continue; }
      if (char === "\"") { inString = false; out += char; continue; }
      if (char === "\n") { out += "\\n"; continue; }
      if (char === "\r") continue;
      if (char === "\t") { out += "\\t"; continue; }
      out += char;
    } else {
      if (char === "\"") inString = true;
      out += char;
    }
  }
  return out.replace(/,\s*([}\]])/g, "$1");
}

export function parseJsonReply(text: string): Json {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(text)?.[1] ?? text;
  const start = fenced.indexOf("{"), end = fenced.lastIndexOf("}");
  if (start < 0 || end <= start) throw new ModelError("The model did not return a JSON object.");
  const body = fenced.slice(start, end + 1);
  try { return JSON.parse(body) as Json; } catch { /* try a repair */ }
  try { return JSON.parse(repairJson(body)) as Json; } catch { throw new ModelError("The model returned malformed JSON."); }
}

export async function chatPrompt(writer: Writer, prompt: { system: string; user: string }, usage: Usage, options: ChatOptions = {}): Promise<string> {
  return chat(writer, [{ role: "system", content: prompt.system }, { role: "user", content: prompt.user }], usage, options);
}

export async function jsonPrompt(writer: Writer, prompt: { system: string; user: string }, usage: Usage, effort?: Effort, maxTokens = 8000): Promise<Json> {
  return chatJson(writer, prompt.system, prompt.user, usage, maxTokens, effort);
}

export async function chatJson(writer: Writer, system: string, user: string, usage: Usage, maxTokens = 8000, effort?: Effort): Promise<Json> {
  // Reasoning models spend part of the budget thinking; a small cap returns an empty answer.
  maxTokens = Math.max(maxTokens, 8000);
  const messages: ChatMessage[] = [{ role: "system", content: `${system}\n\nReply with one json object only.` }, { role: "user", content: user }];
  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    const turn = attempt === 2 ? [...messages, { role: "user" as const, content: "Your previous reply was not valid json. Reply again with one valid json object only: escape quotes and newlines inside strings, no trailing commas." }] : messages;
    try { return parseJsonReply(await chat(writer, turn, usage, { json: true, maxTokens, ...(effort ? { effort } : {}) })); } catch (error) { lastError = error; if (!(error instanceof ModelError) || /HTTP 4\d\d/.test(error.message)) throw error; }
  }
  throw lastError;
}

// ---------------------------------------------------------------- decisions

// Perplexity's decision model returns probabilities instead of text: yes/no (noul), one of
// named options (choice) or a level on an ordered rubric (score). Without a Perplexity key the
// writer model answers the same questions as JSON probabilities, so the pipeline still runs.
export type Question =
  | { type: "noul"; instructions: string }
  | { type: "choice"; instructions: string; criteria: Record<string, string> }
  | { type: "score"; instructions: string; criteria: string[] };
export type Answer =
  | { type: "noul"; noul: number }
  | { type: "choice"; choice: string; confidence: number; probabilities: Record<string, number> }
  | { type: "score"; score: number; confidence: number; probabilities: Record<string, number> };
export type ImagePart = { type: "image_url"; image_url: { url: string } };
export interface Decision { answers: Record<string, Answer>; via: "perplexity" | "writer" }

export const DECIDER_MODEL = "pplx-decider-latest";
const decisionsBase = () => (process.env.BLOGDAWG_DECISIONS_BASE || "https://api.perplexity.ai").replace(/\/+$/, "");

export function hasDecider(): boolean { return Boolean(process.env.PERPLEXITY_API_KEY); }

function clamp01(value: number): number { return Math.min(1, Math.max(0, value)); }

function checkAnswer(name: string, question: Question, raw: Json): Answer {
  if (question.type === "noul") {
    const value = num(raw.noul ?? raw.p_yes ?? raw.probability);
    return { type: "noul", noul: clamp01(value) };
  }
  const labels = question.type === "choice" ? Object.keys(question.criteria) : question.criteria.map((_, index) => String(index));
  const given = (raw.probabilities ?? {}) as Json;
  let probabilities: Record<string, number> = Object.fromEntries(labels.map(label => [label, clamp01(num(given[label]))]));
  const total = Object.values(probabilities).reduce((sum, value) => sum + value, 0);
  if (total <= 0) throw new ModelError(`Decision ${name} returned no probabilities.`);
  probabilities = Object.fromEntries(Object.entries(probabilities).map(([label, value]) => [label, value / total]));
  const best = labels.reduce((top, label) => (probabilities[label] ?? 0) > (probabilities[top] ?? 0) ? label : top, labels[0] ?? "");
  const confidence = typeof raw.confidence === "number" ? clamp01(raw.confidence) : probabilities[best] ?? 0;
  if (question.type === "choice") return { type: "choice", choice: best, confidence, probabilities };
  const score = labels.reduce((sum, label) => sum + Number(label) * (probabilities[label] ?? 0), 0);
  return { type: "score", score, confidence, probabilities };
}

export async function decide(state: unknown, questions: Record<string, Question>, usage: Usage, writer?: Writer): Promise<Decision> {
  const names = Object.keys(questions);
  if (!names.length) return { answers: {}, via: "perplexity" };
  if (names.length > 128) throw new ModelError("A decision request takes at most 128 questions.");
  if (hasDecider()) {
    const response = await postJson(`${decisionsBase()}/v1/decisions`, { model: DECIDER_MODEL, state, questions }, { Authorization: `Bearer ${process.env.PERPLEXITY_API_KEY}` }, 120000);
    const answers = (response.answers ?? {}) as Json;
    usage.decisions += 1;
    usage.inputTokens += num(((response.usage ?? {}) as Json).input_tokens);
    const out: Record<string, Answer> = {};
    for (const name of names) {
      const raw = answers[name];
      if (!raw || typeof raw !== "object") throw new ModelError(`Decision ${name} is missing from the response.`);
      out[name] = checkAnswer(name, questions[name]!, raw as Json);
    }
    return { answers: out, via: "perplexity" };
  }
  if (!writer) throw new ModelError("Decisions need PERPLEXITY_API_KEY or a writer model.");
  if (Array.isArray(state) && state.some(part => part && typeof part === "object" && (part as Json).type === "image_url")) throw new ModelError("Image checks need PERPLEXITY_API_KEY (the decision model reads images).");
  const brief = names.map(name => {
    const question = questions[name]!;
    if (question.type === "noul") return `"${name}": yes/no. ${question.instructions} Reply {"noul": <probability of yes>}.`;
    if (question.type === "choice") return `"${name}": pick one. ${question.instructions} Options: ${Object.entries(question.criteria).map(([key, text]) => `${key} = ${text}`).join("; ")}. Reply {"probabilities": {<option>: p, ...}}.`;
    return `"${name}": rubric. ${question.instructions} Levels: ${question.criteria.map((text, index) => `${index} = ${text}`).join("; ")}. Reply {"probabilities": {"0": p, "1": p, ...}}.`;
  }).join("\n");
  const reply = await chatJson(writer, "You are a strict, calibrated evaluator. Give honest probabilities, not flattering ones.", `Content to evaluate:\n${typeof state === "string" ? state : JSON.stringify(state)}\n\nAnswer every question with probabilities that sum to 1 where there are options.\n${brief}\n\nReturn {"answers": {"<name>": {...}}}.`, usage, 4000);
  const answers = (reply.answers ?? reply) as Json;
  const out: Record<string, Answer> = {};
  for (const name of names) out[name] = checkAnswer(name, questions[name]!, (answers[name] ?? {}) as Json);
  return { answers: out, via: "writer" };
}

// A rubric answer as 0..1, a yes/no as its probability.
export function level(answer: Answer | undefined): number {
  if (!answer) return 0;
  if (answer.type === "noul") return answer.noul;
  if (answer.type === "score") return answer.score / Math.max(1, Object.keys(answer.probabilities).length - 1);
  return answer.confidence;
}

export function imagePart(bytes: Buffer, mime: string): ImagePart {
  return { type: "image_url", image_url: { url: `data:${mime};base64,${bytes.toString("base64")}` } };
}

// ---------------------------------------------------------------- research (Exa)

export interface WebResult { url: string; title: string; published: string; text: string }
const exaBase = () => (process.env.BLOGDAWG_EXA_BASE || "https://api.exa.ai").replace(/\/+$/, "");
export function hasResearch(): boolean { return Boolean(process.env.EXA_API_KEY); }

export async function webSearch(query: string, usage: Usage, options: { results?: number; chars?: number; includeDomains?: string[]; excludeDomains?: string[] } = {}): Promise<WebResult[]> {
  if (!hasResearch()) throw new ModelError("Web research needs EXA_API_KEY.");
  const body: Json = { query, type: "auto", numResults: options.results ?? 6, contents: { text: { maxCharacters: options.chars ?? 8000 } } };
  if (options.includeDomains?.length) body.includeDomains = options.includeDomains;
  if (options.excludeDomains?.length) body.excludeDomains = options.excludeDomains;
  const response = await postJson(`${exaBase()}/search`, body, { "x-api-key": process.env.EXA_API_KEY ?? "" }, 90000);
  usage.searches += 1;
  usage.reportedUsd += num(((response.costDollars ?? {}) as Json).total);
  return list(response.results).map(item => ({ url: str(item.url), title: str(item.title), published: str(item.publishedDate).slice(0, 10), text: str(item.text) })).filter(item => /^https?:\/\//.test(item.url));
}

// ---------------------------------------------------------------- images

export const IMAGE_MODELS = { openai: "gpt-image-2.5-flare", openrouter: "google/gemini-3.1-flash-image" } as const;
export function imageProvider(): "openai" | "openrouter" | "" {
  if (process.env.OPENAI_API_KEY) return "openai";
  if (process.env.OPENROUTER_API_KEY) return "openrouter";
  return "";
}

export async function generateImage(prompt: string, usage: Usage, model?: string): Promise<{ bytes: Buffer; model: string }> {
  const provider = imageProvider();
  if (!provider) throw new ModelError("Cover images need OPENAI_API_KEY or OPENROUTER_API_KEY.");
  if (provider === "openai") {
    const chosen = model || IMAGE_MODELS.openai;
    const base = (process.env.BLOGDAWG_OPENAI_BASE || "https://api.openai.com/v1").replace(/\/+$/, "");
    const response = await postJson(`${base}/images/generations`, { model: chosen, prompt, size: "1536x1024", quality: "medium", n: 1 }, { Authorization: `Bearer ${process.env.OPENAI_API_KEY}` }, 240000, 2);
    const data = list(response.data)[0] ?? {};
    const b64 = str(data.b64_json);
    if (!b64) throw new ModelError("The image model returned no image.");
    usage.images += 1;
    return { bytes: Buffer.from(b64, "base64"), model: chosen };
  }
  const chosen = model || IMAGE_MODELS.openrouter;
  const base = (process.env.BLOGDAWG_OPENROUTER_BASE || "https://openrouter.ai/api/v1").replace(/\/+$/, "");
  const response = await postJson(`${base}/chat/completions`, { model: chosen, messages: [{ role: "user", content: prompt }], modalities: ["image", "text"], image_config: { aspect_ratio: "3:2" }, usage: { include: true } }, { Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}` }, 240000, 2);
  const message = ((list(response.choices)[0] ?? {}).message ?? {}) as Json;
  const url = str(((list(message.images)[0] ?? {}).image_url as Json | undefined)?.url);
  const match = /^data:image\/[a-z]+;base64,(.+)$/s.exec(url);
  if (!match) throw new ModelError("The image model returned no image.");
  usage.images += 1;
  usage.reportedUsd += num(((response.usage ?? {}) as Json).cost);
  return { bytes: Buffer.from(match[1] ?? "", "base64"), model: chosen };
}
