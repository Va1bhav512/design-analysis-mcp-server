import { log } from "../logger.js";
import { VisionClient } from "../vision/client.js";
import { readFramesAsBase64 } from "./video_to_frames.js";

export interface FontInfo {
  name_guess: string;
  category: "serif" | "sans-serif" | "monospace" | "display" | "script" | "unknown";
  weight_guess: string;
  size_category: "heading" | "subheading" | "body" | "caption" | "unknown";
  usage: string;
}

export interface TextAnimationDetail {
  element_text: string;
  animation_type:
    | "per-character"
    | "per-word"
    | "per-line"
    | "fade-in"
    | "slide-up"
    | "typewriter"
    | "mask-reveal"
    | "blur-in"
    | "opacity"
    | "rotation"
    | "translate"
    | "clip"
    | "stagger"
    | "overshoot"
    | "spring"
    | "split-flap"
    | "slot-machine"
    | "scale"
    | "unknown";
  stagger_direction: "none" | "left-to-right" | "right-to-left" | "top-to-bottom" | "random";
  stagger_delay_estimate_ms: number;
  duration_estimate_ms: number;
  easing_estimate: string;
  implementation_hint: string;
}

export interface TypographyAnalysis {
  fonts: FontInfo[];
  type_scale: string;
  line_height_estimate: string;
  contrast_and_readability: string;
  typographic_hierarchy: string;
  text_animations: TextAnimationDetail[];
  raw_analysis: string;
}

const TYPOGRAPHY_SYSTEM_PROMPT = `You are a frontend engineer reverse-engineering the typography of a design.

Analyze ONLY typography. Ignore layout, colors, and overall composition.

First pass — static typography:
1. Identify font families — give your best guess (e.g. "Inter", "SF Pro", "Playfair Display"). If uncertain, describe the category (geometric sans, humanist serif, etc.).
2. Font weights — light (300), regular (400), medium (500), semibold (600), bold (700), black (900).
3. Type scale — list every distinct text size you see and its purpose (e.g. "48px — hero heading", "16px — body text"). Note the ratio between sizes.
4. Line height — tight (~1.2), comfortable (~1.5), generous (~1.8). Quote specific relationships if visible.
5. Letter spacing — tight (negative), normal, wide (tracked out).
6. Contrast — text against background. Is there sufficient contrast? Any text on images?

Second pass — text animation. CRITICAL — inspect every text element that changes between frames:
For each animated text element, describe:
- What the text says
- How it animates in:
  * per-character? (each letter appears one by one)
  * per-word? (each word)
  * per-line? (each line)
  * fade-in, slide-up, typewriter?
  * mask reveal? blur-in?
  * opacity fade, rotation, translation, clip reveal?
  * staggeryes/no — direction and delay between items
  * overshoot / spring effect?
  * split-flap or slot-machine effect? (characters tumble/ flip into place)

Be extremely specific. A slot-machine animation where each character scrolls vertically into position vs. a simple fade-in are completely different implementations.

Return your analysis as **valid JSON only** with this structure:
{
  "fonts": [{"name_guess": "Inter", "category": "sans-serif", "weight_guess": "600", "size_category": "heading", "usage": "hero headline"}],
  "type_scale": "10px caption → 14px body → 18px subheading → 32px heading → 48px hero",
  "line_height_estimate": "comfortable (~1.5 body, ~1.2 heading)",
  "contrast_and_readability": "Good contrast on light sections (#111 on #fff). Low contrast concern on hero overlay image.",
  "typographic_hierarchy": "Hero heading > section headings > body text > captions",
  "text_animations": [{"element_text": "Build something amazing", "animation_type": "slot-machine", "stagger_direction": "left-to-right", "stagger_delay_estimate_ms": 60, "duration_estimate_ms": 800, "easing_estimate": "cubic-bezier(0.16, 1, 0.3, 1)", "implementation_hint": "Each character uses CSS transform: translateY with per-character delay. Characters overshoot by 20% then settle."}]
}`;

export async function analyze_typography(
  imagesBase64: string[],
  visionClient: VisionClient
): Promise<TypographyAnalysis> {
  log.info("Analyzing typography", { imageCount: imagesBase64.length });

  const { result } = await visionClient.analyzeImages(
    TYPOGRAPHY_SYSTEM_PROMPT,
    imagesBase64,
    "Reverse-engineer the typography of this design. First describe static font/scale/hierarchy, THEN for every text element that changes between frames, describe the exact animation mechanism (per-character? per-word? stagger? easing?). Return JSON only."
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
        fonts: parsed.fonts || [],
        type_scale: parsed.type_scale || "",
        line_height_estimate: parsed.line_height_estimate || "",
        contrast_and_readability: parsed.contrast_and_readability || "",
        typographic_hierarchy: parsed.typographic_hierarchy || "",
        text_animations: parsed.text_animations || [],
        raw_analysis: raw,
      };
    }
  } catch {
    // fall through
  }

  return {
    fonts: [],
    type_scale: "See raw analysis",
    line_height_estimate: "See raw analysis",
    contrast_and_readability: "See raw analysis",
    typographic_hierarchy: "See raw analysis",
    text_animations: [],
    raw_analysis: raw,
  };
}
