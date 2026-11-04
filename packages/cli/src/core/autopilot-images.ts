// Cover images: the writer turns the brief's scene into an image prompt, the image model draws
// it, sharp makes a 1200x675 WebP under the 200 KB cover gate, and the decision model looks at
// the picture (text, defects, relevance, quality) before it is used. Failed looks are retried
// with the reason; if no attempt passes, the post publishes without a generated cover.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import sharp from "sharp";
import type { AutopilotConfig } from "./autopilot-config.js";
import type { Brief } from "./autopilot-write.js";
import { imagePromptPrompt } from "./autopilot-prompts.js";
import { decide, jsonPrompt, generateImage, hasDecider, imagePart, imageProvider, level, type Question, type Usage, type Writer } from "./ai-models.js";
import type { BlogConfig } from "./types.js";

export interface CoverAttempt { prompt: string; model: string; bytes: number; scores: Record<string, number>; pass: boolean; reasons: string[] }
export interface CoverResult { file: string; url: string; alt: string; attempts: CoverAttempt[]; skipped: string }

const LOOK: Record<string, Question> = {
  text: { type: "noul", instructions: "Does the image contain any visible letters, words, numbers, logos, watermarks or readable interface text?" },
  defects: { type: "noul", instructions: "Does the image show visible generation defects: malformed hands or faces, extra or missing fingers, warped objects, impossible geometry, melted or smeared details?" },
  relevant: { type: "score", instructions: "How clearly does the image relate to the article described in the text?", criteria: ["Unrelated", "Loosely related", "Clearly related", "Instantly communicates the article's subject"] },
  quality: { type: "score", instructions: "How good is this image as the cover photo of a respected online publication?", criteria: ["Broken or amateur", "Generic stock or obvious AI look", "Professional and clean", "Striking, editorial quality"] },
  alt: { type: "noul", instructions: "Does the alt text in the state accurately describe what the image shows?" },
};

async function promptFor(autopilot: AutopilotConfig, brief: Brief, brand: BlogConfig["brand"], feedback: string[], writer: Writer, usage: Usage): Promise<{ prompt: string; alt: string }> {
  const reply = await jsonPrompt(writer, imagePromptPrompt({ title: brief.title, answer: brief.answer, scene: brief.imageIdea, style: autopilot.imageStyle, colours: [brand.accent, brand.ink, brand.paper].filter(Boolean), failed: feedback }), usage, "low");
  const prompt = typeof reply.prompt === "string" ? reply.prompt.trim() : "";
  if (!prompt) throw new Error("No image prompt was written.");
  return { prompt, alt: typeof reply.alt === "string" ? reply.alt.trim().slice(0, 160) : brief.imageAlt };
}

export async function toCoverWebp(bytes: Buffer): Promise<Buffer> {
  for (const quality of [80, 72, 64, 56, 48]) {
    const out = await sharp(bytes).resize(1200, 675, { fit: "cover", position: "attention" }).webp({ quality }).toBuffer();
    if (out.length <= 195 * 1024) return out;
  }
  return sharp(bytes).resize(1000, 563, { fit: "cover" }).webp({ quality: 45 }).toBuffer();
}

export async function makeCover(root: string, config: BlogConfig, autopilot: AutopilotConfig, brief: Brief, slug: string, writer: Writer, usage: Usage, attemptsAllowed = 3, runDir = ""): Promise<CoverResult> {
  const result: CoverResult = { file: "", url: "", alt: "", attempts: [], skipped: "" };
  if (!autopilot.images) { result.skipped = "images are off in autopilot.json"; return result; }
  if (!imageProvider()) { result.skipped = "no image model key (OPENAI_API_KEY or OPENROUTER_API_KEY)"; return result; }
  if (!hasDecider()) { result.skipped = "cover images are checked by the decision model; set PERPLEXITY_API_KEY to generate them"; return result; }
  let feedback: string[] = [];
  for (let attempt = 1; attempt <= attemptsAllowed; attempt++) {
    try {
      const { prompt, alt } = await promptFor(autopilot, brief, config.brand, feedback, writer, usage);
      const image = await generateImage(prompt, usage);
      const webp = await toCoverWebp(image.bytes);
      const { answers } = await decide([`Article: ${brief.title}. ${brief.answer}\nAlt text: ${alt}`, imagePart(webp, "image/webp")], LOOK, usage, writer);
      const scores = Object.fromEntries(Object.keys(LOOK).map(name => [name, Math.round(level(answers[name]) * 1000) / 1000]));
      if (runDir) writeFileSync(join(runDir, `cover-${attempt}.webp`), webp);
      const reasons: string[] = [];
      if ((scores.text ?? 1) > 0.35) reasons.push("it showed text or a logo");
      if ((scores.defects ?? 1) > 0.35) reasons.push("it had visible generation defects");
      // A photo cannot show an abstract subject ("tools to find ads") without screens, which the
      // style rules out; 0.4 sits between "loosely" and "clearly related" (calibrated 2026-11-03).
      if ((scores.relevant ?? 0) < 0.4) reasons.push("it did not clearly show the article's subject");
      if ((scores.quality ?? 0) < 0.6) reasons.push("it looked generic or amateur");
      const pass = reasons.length === 0;
      result.attempts.push({ prompt, model: image.model, bytes: webp.length, scores, pass, reasons });
      if (pass) {
        const file = join(root, "static", "covers", `${slug}.webp`);
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, webp);
        result.file = `static/covers/${slug}.webp`;
        result.url = `${config.basePath.replace(/\/+$/, "")}/covers/${slug}.webp`;
        result.alt = (scores.alt ?? 0) >= 0.6 && alt ? alt : brief.imageAlt || brief.title;
        return result;
      }
      feedback = reasons;
    } catch (error) {
      result.attempts.push({ prompt: "", model: "", bytes: 0, scores: {}, pass: false, reasons: [error instanceof Error ? error.message : String(error)] });
    }
  }
  result.skipped = `no cover passed the image check in ${attemptsAllowed} attempts`;
  return result;
}
