// Ask real answer engines a question with live web search and return what they cited.
// Keys come from the environment only and are never written to output.
// BLOGDAWG_<ENGINE>_BASE overrides an endpoint (used by tests and proxies).

export type EngineName = "openai" | "perplexity" | "gemini";

export interface EngineAnswer {
  engine: EngineName;
  model: string;
  ok: boolean;
  error: string;
  text: string;
  cited: string[];
  consulted: string[];
  costUsd: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
  ms: number;
}

export interface EngineOptions { models?: Partial<Record<EngineName, string>>; timeoutMs?: number }

export const ENGINES: Record<EngineName, { key: string; base: string; model: string; label: string }> = {
  openai: { key: "OPENAI_API_KEY", base: "https://api.openai.com/v1", model: "gpt-5.5", label: "ChatGPT search (OpenAI Responses web_search)" },
  perplexity: { key: "PERPLEXITY_API_KEY", base: "https://api.perplexity.ai", model: "low", label: "Perplexity (Agent API)" },
  gemini: { key: "OPENROUTER_API_KEY or GEMINI_API_KEY", base: "https://generativelanguage.googleapis.com/v1beta", model: "gemini-3.8-flash", label: "Gemini grounded on Google Search (OpenRouter native search, or the Gemini API)" },
};

// Gemini goes through OpenRouter when its key is set: native Google Search grounding works
// there on google/gemini-3.5-flash; the direct Gemini API is the fallback.
const OPENROUTER_GEMINI = "google/gemini-3.5-flash";

function viaOpenRouter(engine: EngineName): boolean {
  return engine === "gemini" && Boolean(process.env.OPENROUTER_API_KEY);
}

export function engineKey(engine: EngineName): string {
  if (engine === "gemini") return process.env.OPENROUTER_API_KEY || process.env.GEMINI_API_KEY || "";
  return process.env[ENGINES[engine].key] ?? "";
}

export function defaultModel(engine: EngineName): string {
  return viaOpenRouter(engine) ? OPENROUTER_GEMINI : ENGINES[engine].model;
}

function base(engine: EngineName): string {
  return (process.env[`BLOGDAWG_${engine.toUpperCase()}_BASE`] || ENGINES[engine].base).replace(/\/+$/, "");
}

type Json = Record<string, unknown>;
const list = (value: unknown): Json[] => Array.isArray(value) ? value.filter((item): item is Json => Boolean(item) && typeof item === "object") : [];
const str = (value: unknown): string => typeof value === "string" ? value : "";
const num = (value: unknown): number | null => typeof value === "number" && Number.isFinite(value) ? value : null;

async function postJson(url: string, body: unknown, headers: Record<string, string>, timeoutMs: number): Promise<Json> {
  const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) });
  const text = await response.text();
  let parsed: Json = {};
  try { parsed = JSON.parse(text) as Json; } catch { /* reported below */ }
  if (!response.ok) {
    const message = str((parsed.error as Json | undefined)?.message) || str(parsed.error) || text.slice(0, 300);
    throw new Error(`HTTP ${response.status}: ${message.replace(/\s+/g, " ").slice(0, 300)}`);
  }
  return parsed;
}

function unique(urls: string[]): string[] {
  return [...new Set(urls.filter(url => /^https?:\/\//i.test(url)))];
}

async function askOpenAI(query: string, model: string, timeoutMs: number): Promise<Partial<EngineAnswer>> {
  const body = await postJson(`${base("openai")}/responses`, { model, input: query, tools: [{ type: "web_search" }], include: ["web_search_call.action.sources"] }, { Authorization: `Bearer ${engineKey("openai")}` }, timeoutMs);
  const output = list(body.output);
  const parts = output.filter(item => item.type === "message").flatMap(item => list(item.content));
  const usage = (body.usage ?? {}) as Json;
  return {
    text: parts.map(part => str(part.text)).join("\n"),
    cited: unique(parts.flatMap(part => list(part.annotations)).filter(note => note.type === "url_citation").map(note => str(note.url))),
    consulted: unique(output.filter(item => item.type === "web_search_call").flatMap(item => list(((item.action ?? {}) as Json).sources)).map(source => str(source.url))),
    inputTokens: num(usage.input_tokens), outputTokens: num(usage.output_tokens),
  };
}

async function askPerplexity(query: string, preset: string, timeoutMs: number): Promise<Partial<EngineAnswer>> {
  const body = await postJson(`${base("perplexity")}/v1/agent`, { preset, input: query }, { Authorization: `Bearer ${engineKey("perplexity")}` }, timeoutMs);
  if (body.status && body.status !== "completed") throw new Error(`Perplexity run ended as ${str(body.status)}.`);
  const output = list(body.output);
  const results = output.filter(item => item.type === "search_results").flatMap(item => list(item.results));
  const text = output.filter(item => item.type === "message").flatMap(item => list(item.content)).filter(part => part.type === "output_text").map(part => str(part.text)).join("\n");
  const marked = new Set([...text.matchAll(/\[web:(\d+)\]/g)].map(match => Number(match[1])));
  const usage = (body.usage ?? {}) as Json;
  return {
    text,
    cited: unique(results.filter(result => marked.has(Number(result.id))).map(result => str(result.url))),
    consulted: unique(results.map(result => str(result.url))),
    costUsd: num(((usage.cost ?? {}) as Json).total_cost),
    inputTokens: num(usage.input_tokens), outputTokens: num(usage.output_tokens),
  };
}

// Gemini cites through Google redirect links; follow each once to learn the real page.
async function resolveRedirect(uri: string, title: string, timeoutMs: number): Promise<string> {
  if (!/\/grounding-api-redirect\//.test(uri)) return uri;
  try {
    const response = await fetch(uri, { method: "GET", redirect: "manual", signal: AbortSignal.timeout(Math.min(timeoutMs, 15000)) });
    const location = response.headers.get("location");
    if (location) return new URL(location, uri).href;
  } catch { /* fall back to the domain Gemini reports */ }
  return /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(title) ? `https://${title.toLowerCase()}/` : "";
}

async function askGeminiOpenRouter(query: string, model: string, timeoutMs: number): Promise<Partial<EngineAnswer>> {
  const slug = model.includes("/") ? model : `google/${model}`;
  const url = `${(process.env.BLOGDAWG_OPENROUTER_BASE || "https://openrouter.ai/api/v1").replace(/\/+$/, "")}/chat/completions`;
  const body = await postJson(url, { model: slug, messages: [{ role: "user", content: query }], tools: [{ type: "openrouter:web_search", parameters: { engine: "native" } }], usage: { include: true } }, { Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}` }, timeoutMs);
  const message = ((list(body.choices)[0] ?? {}).message ?? {}) as Json;
  const notes = list(message.annotations).filter(note => note.type === "url_citation").map(note => (note.url_citation ?? {}) as Json);
  if (!notes.length) throw new Error(`${slug} answered without a Google search, so there is nothing to measure. Use a model with native search, such as ${OPENROUTER_GEMINI}.`);
  const resolved = unique(await Promise.all(notes.map(note => resolveRedirect(str(note.url), str(note.title), timeoutMs))));
  const usage = (body.usage ?? {}) as Json;
  return { text: str(message.content), cited: resolved, consulted: resolved, costUsd: num(usage.cost), inputTokens: num(usage.prompt_tokens), outputTokens: num(usage.completion_tokens) };
}

async function askGemini(query: string, model: string, timeoutMs: number): Promise<Partial<EngineAnswer>> {
  if (viaOpenRouter("gemini")) return askGeminiOpenRouter(query, model, timeoutMs);
  const body = await postJson(`${base("gemini")}/models/${encodeURIComponent(model)}:generateContent`, { contents: [{ parts: [{ text: query }] }], tools: [{ google_search: {} }] }, { "x-goog-api-key": engineKey("gemini") }, timeoutMs);
  const candidate = list(body.candidates)[0] ?? {};
  const grounding = (candidate.groundingMetadata ?? {}) as Json;
  const chunks = list(grounding.groundingChunks).map(chunk => (chunk.web ?? {}) as Json);
  const resolved = await Promise.all(chunks.map(web => resolveRedirect(str(web.uri), str(web.title), timeoutMs)));
  const used = new Set(list(grounding.groundingSupports).flatMap(support => Array.isArray(support.groundingChunkIndices) ? support.groundingChunkIndices as number[] : []));
  const usage = (body.usageMetadata ?? {}) as Json;
  return {
    text: list(((candidate.content ?? {}) as Json).parts).map(part => str(part.text)).join(""),
    cited: unique(resolved.filter((_, index) => used.size === 0 || used.has(index))),
    consulted: unique(resolved),
    inputTokens: num(usage.promptTokenCount), outputTokens: num(usage.candidatesTokenCount),
  };
}

export async function askEngine(engine: EngineName, query: string, options: EngineOptions = {}): Promise<EngineAnswer> {
  const model = options.models?.[engine] || defaultModel(engine), timeoutMs = options.timeoutMs ?? 120000, started = Date.now();
  const answer: EngineAnswer = { engine, model, ok: false, error: "", text: "", cited: [], consulted: [], costUsd: null, inputTokens: null, outputTokens: null, ms: 0 };
  try {
    if (!engineKey(engine)) throw new Error(`${ENGINES[engine].key} is not set.`);
    if (viaOpenRouter(engine)) answer.model = model.includes("/") ? model : `google/${model}`;
    const ask = engine === "openai" ? askOpenAI : engine === "perplexity" ? askPerplexity : askGemini;
    Object.assign(answer, await ask(query, answer.model, timeoutMs), { ok: true });
  } catch (error) {
    answer.error = error instanceof Error ? error.message : String(error);
  }
  answer.ms = Date.now() - started;
  return answer;
}
