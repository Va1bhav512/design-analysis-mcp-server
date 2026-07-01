import { log } from "../logger.js";
import { VisionClient } from "../vision/client.js";
import { readFramesAsBase64 } from "./video_to_frames.js";

export interface FontEstimate {
  guess: string;
  category: "serif" | "sans-serif" | "monospace" | "display" | "script" | "unknown";
  confidence: number;
  alternatives: string[];
  usage: string;
}

export interface TextAnimationDetail {
  element_text: string;
  mechanism_description: string;
  mechanism_confidence: number;
  alternative_mechanisms: string[];
  stagger_estimate: string;
  duration_estimate_ms: number;
  duration_confidence: number;
  implementation_hints: string[];
  visual_effect_description: string;
}

export interface TypographyAnalysis {
  typography_principles: string[];
  fonts: FontEstimate[];
  type_scale_principles: string;
  text_animations: TextAnimationDetail[];
  raw_analysis: string;
}

const TYPOGRAPHY_SYSTEM_PROMPT = `You are reverse-engineering the typography of a design. Focus on PRINCIPLES first, then estimate details with confidence.

IMPORTANT: Vision models CANNOT identify specific fonts, measure exact sizes, or distinguish font weights reliably. Always qualify with confidence.

PHASE 1 — High confidence observations:
- Font category: serif/sans-serif/monospace/display/script
- Type scale principle: does there seem to be a modular scale? (major second? perfect fourth? custom?)
- Typographic hierarchy: Which text is heading vs body vs caption?
- Line length / measure: short lines (reading)? long lines (immersive)?
- Text animation MECHANISM: Focus on WHAT it looks like, not how it's implemented.

PHASE 2 — Lower confidence estimates (always include confidence score):
- Specific font names: only guess if highly distinctive (e.g. obvious Playfair Display serifs). Otherwise say "unknown geometric sans" or "unknown humanist serif".
- Exact sizes: describe RELATIVE proportions instead ("headings are roughly 3× body text size")
- Weights: note visible weight differences, but say "medium-to-bold" not "weight: 600"

PHASE 3 — Text animation (CRITICAL):
For text that animates between frames, describe the VISUAL EFFECT — what does it LOOK like?
- "Characters appear to scroll vertically into position, like a slot machine"
- "Text fades in with a blur, sharpening over time"
- "Words slide up from below in sequence"
Then list POSSIBLE implementation mechanisms (each with confidence):
- Per-character with translateY: confidence 0.7
- Vertical clip reveal with overflow hidden: confidence 0.3
- Mask animation: confidence 0.2

It is BETTER to say "uncertain, could be X or Y" than to confidently assert the wrong mechanism.

Return your analysis as **valid JSON only** with this structure:
{
  "typography_principles": ["Generous modular scale with dramatic size contrast", "Single font family throughout (consistent)", "Headings are dramatically larger than body (4-5×)"],
  "fonts": [{"guess": "Inter or similar geometric sans", "category": "sans-serif", "confidence": 0.55, "alternatives": ["Manrope", "Plus Jakarta Sans", "DM Sans"], "usage": "All body text, headings use the same family in heavier weight"}],
  "type_scale_principles": "Headings are roughly 3-4× body size. Body is ~16px. Headings step up: subheading ~20px, section heading ~32px, hero heading ~56-64px. Proportions suggest a custom major third scale.",
  "text_animations": [{
    "element_text": "Build something amazing",
    "mechanism_description": "Characters appear to tumble/scroll vertically from below into position, settling with a slight bounce. Each character arrives slightly after the previous one (left to right stagger).",
    "mechanism_confidence": 0.85,
    "alternative_mechanisms": ["translateY per-character with overshoot", "clip-path vertical reveal on each character", "overflow:hidden container with translateY on inner spans"],
    "stagger_estimate": "Each character delayed by ~40-60ms relative to previous, left-to-right",
    "duration_estimate_ms": 800,
    "duration_confidence": 0.7,
    "implementation_hints": ["Per-character <span> elements with CSS animation", "animation-delay controlled by --char-index custom property", "Overshoot could use cubic-bezier(0.16, 1, 0.3, 1) or a spring function"],
    "visual_effect_description": "Slot-machine-like vertical tumble. Each character drops from ~20px above its final position, overshoots by ~3-5px, then settles. Opacity fades from 0.3 to 1 during the drop."
  }],
  "raw_analysis": "..."
}`;

export async function analyze_typography(
  imagesBase64: string[],
  visionClient: VisionClient
): Promise<TypographyAnalysis> {
  log.info("Analyzing typography", { imageCount: imagesBase64.length });

  const { result } = await visionClient.analyzeImages(
    TYPOGRAPHY_SYSTEM_PROMPT,
    imagesBase64,
    "Reverse-engineer the typography. Focus on what you CAN see (principles, category, animation visual effect). For estimates, include confidence scores. If uncertain about font names, say so. Return JSON only."
  );

  return parseTypographyResponse(result);
}

export async function analyze_typography_from_frames(
  framesDir: string,
  visionClient: VisionClient,
  maxFrames: number = 50
): Promise<TypographyAnalysis> {
  log.info("Analyzing typography from frames", { framesDir });
  const images = readFramesAsBase64(framesDir, maxFrames);
  return analyze_typography(images, visionClient);
}

function parseTypographyResponse(raw: string): TypographyAnalysis {
  try {
    const jsonMatch = raw.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      const parsed = JSON.parse(jsonMatch[0]);
      return {
        typography_principles: parsed.typography_principles || [],
        fonts: parsed.fonts || [],
        type_scale_principles: parsed.type_scale_principles || "See raw analysis",
        text_animations: parsed.text_animations || [],
        raw_analysis: raw,
      };
    }
  } catch {
    // fall through
  }

  return {
    typography_principles: [],
    fonts: [],
    type_scale_principles: "See raw analysis",
    text_animations: [],
    raw_analysis: raw,
  };
}
