// Default model per tier. IDs verified against GET https://openrouter.ai/api/v1/models on 2026-12-12 (gemini-2.5-* were retired there).
// Stable (non-preview) IDs chosen on purpose; every tier is overridable in Settings.
export type Tier = "kit_strong" | "vision_strong" | "text_strong" | "text_cheap" | "vision_cheap" | "fact_check";
export type ModelPair = { openrouter: string; gemini: string };

export const DEFAULT_MODELS: Record<Tier, ModelPair> = {
  // building the HTML/CSS template kit from the look book: layout reasoning is where weaker models produce broken slides
  kit_strong: { openrouter: "google/gemini-3.1-pro-preview", gemini: "gemini-3.1-pro-preview" }, // Opus 5.5 was tried: no better (see DECISIONS.md)
  vision_strong: { openrouter: "google/gemini-3.1-pro-preview", gemini: "gemini-3.1-pro-preview" },
  // copy writing, repair, regeneration and cover direction: this is the quality-critical per-carousel call (budget: up to Rs 10 / carousel)
  text_strong: { openrouter: "google/gemini-3.1-pro-preview", gemini: "gemini-3.1-pro-preview" },
  // checking facts against the web: the most capable model available, never a cheap one (a wrong fact on a post is the costliest failure)
  fact_check: { openrouter: "anthropic/claude-fable-5.2", gemini: "gemini-3.1-pro-preview" },
  text_cheap: { openrouter: "google/gemini-3.6-flash", gemini: "gemini-3.6-flash" },
  vision_cheap: { openrouter: "google/gemini-3.6-flash", gemini: "gemini-3.6-flash" } // flash-lite was too lenient as a design judge (scored a left/centre alignment mismatch 95),
};
