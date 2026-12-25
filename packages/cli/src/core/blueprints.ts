// Text that init and new post write for the author to replace; check warns when it is published.
export const PLACEHOLDER_DESCRIPTION = "One honest sentence about what this post delivers.";
export const SAMPLE_DESCRIPTION = "The first post on this Blog Dawg publication, and how it was built.";
export const PLACEHOLDER_HOW_MADE = "Describe your actual research or testing method before publishing.";

export const ARTICLE_BLUEPRINTS: Record<string, string[]> = {
  essay: ["The answer in brief", "The evidence", "A worked example", "Limits and alternatives", "What to do next"],
  "how-to": ["The result you will achieve", "What you need before starting", "Step 1: Establish the starting point", "Step 2: Complete the task", "Step 3: Verify the result", "Common mistakes and fixes", "What to do next"],
  comparison: ["The short verdict: who each option suits", "What we compared and how", "The comparison at a glance", "Where each option works best", "Tradeoffs and limitations", "How to choose"],
  alternatives: ["Which alternative fits your situation", "Why look for an alternative", "How we evaluated the options", "Options and their tradeoffs", "A worked switching example", "How to decide"],
  examples: ["What these examples demonstrate", "How the examples were selected", "Example 1: Context, execution, and lesson", "Example 2: A different constraint", "Example 3: A contrasting approach", "Patterns you can apply"],
  glossary: ["The definition in plain language", "Why the term matters", "A concrete example", "Common misconceptions", "Related concepts", "Where to learn more"],
};
export function articleBlueprint(name: string): string {
  const sections = ARTICLE_BLUEPRINTS[name];
  if (!sections) throw new Error(`Unknown article template ${name}. Choose ${Object.keys(ARTICLE_BLUEPRINTS).join(", ")}.`);
  return [
    "<!-- Draft guide: answer one real reader question. Replace every prompt with your own evidence before publishing. -->",
    "State the direct answer and who it helps in a short opening paragraph.",
    ...sections.map(title => `## ${title}\n\n<!-- Add original explanation, a verifiable example, or a primary source. Explain uncertainty and scope. -->`),
    "<!-- Visual summary: graphics are generated automatically unless article.infographic is false. Inspect the result with blogdawg infographic <slug> --dry-run; use --data for a reviewed custom graphic. Automatic generation does not establish editorial accuracy. -->",
    "<!-- Offer: configure one relevant end resource through blogdawg optin set. Do not promise delivery until the provider is tested. -->",
  ].join("\n\n") + "\n";
}
