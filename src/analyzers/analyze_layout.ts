import { log } from "../logger.js";
import { VisionClient } from "../vision/client.js";
import { readFramesAsBase64 } from "./video_to_frames.js";

export interface LayoutRegion {
  type: string;
  position_description: string;
  description: string;
  visual_weight: "high" | "medium" | "low";
}

export interface LayoutAnalysis {
  layout_principles: string[];
  grid_type: { guess: string; confidence: number; alternatives: string[] };
  regions: LayoutRegion[];
  spacing_principles: string;
  alignment_principles: string;
  hierarchy_description: string;
  responsive_indicators: string[];
  measurements: Record<string, { estimate: string; confidence: number }>;
  raw_analysis: string;
}

const LAYOUT_SYSTEM_PROMPT = `You are reverse-engineering the layout of a design. Focus on PRINCIPLES first, then estimate measurements.

PHILOSOPHY: Vision models cannot reliably measure pixels. Always qualify estimates with confidence.

STEP 1 — Identify layout principles (these are high confidence):
- What grid philosophy does this use? (symmetric/asymmetric/masonry/magazine/free-form)
- What is the compositional approach? (centered/offset/Z-pattern/F-pattern/radial/full-bleed)
- How is white space used? (generous/tight/strategic/asymmetric)
- What is the visual rhythm? (modular/editorial/卡片-based/horizontal-bands)

STEP 2 — Estimate specific measurements (these are LOW confidence unless obvious):
- If you estimate grid columns, say "likely 12 columns" NOT "12 columns"
- If you estimate pixel values, say "roughly 80-120px" NOT "96px"
- If uncertain about spacing, describe the RELATIVE proportions instead of exact values

STEP 3 — For each estimate, provide a confidence score:
- confidence > 0.8: Almost certain (visible column guides, clear gap pattern)
- confidence 0.5-0.8: Reasonable guess based on visual patterns
- confidence < 0.5: Speculative — clearly label as such

IMPORTANT: It is BETTER to say "uncertain" than to guess wrong. Downstream models will check confidence scores and ignore low-confidence estimates.

Return your analysis as **valid JSON only** with this structure:
{
  "layout_principles": ["Symmetric 12-column grid", "Generous use of negative space", "Strong horizontal banding"],
  "grid_type": {"guess": "12-column CSS grid with 24px gutter", "confidence": 0.65, "alternatives": ["8-column flexbox grid", "CSS Grid with asymmetric columns"]},
  "regions": [{"type": "hero-header", "position_description": "top full-width", "description": "Full-width hero with headline and CTA", "visual_weight": "high"}],
  "spacing_principles": "Consistent 8px unit system. Sections separated by roughly 2× the internal spacing. Cards have generous padding relative to content.",
  "alignment_principles": "Left-aligned body text. Hero content vertically centered. Section headers aligned with grid. Decorative elements break alignment intentionally.",
  "hierarchy_description": "Z-pattern: hero headline → CTA → feature cards. Largest to smallest visual weight.",
  "responsive_indicators": ["Likely collapses to single column below ~768px", "Hero likely stacks vertically on mobile"],
  "measurements": {"section_margin": {"estimate": "80-120px vertical between sections", "confidence": 0.4}, "content_max_width": {"estimate": "~1200px (typical landing page)", "confidence": 0.5}, "base_unit": {"estimate": "8px spacing unit", "confidence": 0.7}}
}`;

export async function analyze_layout(
  imagesBase64: string[],
  visionClient: VisionClient
): Promise<LayoutAnalysis> {
  log.info("Analyzing layout", { imageCount: imagesBase64.length });

  const { result } = await visionClient.analyzeImages(
    LAYOUT_SYSTEM_PROMPT,
    imagesBase64,
    "Reverse-engineer the layout. First describe principles (high confidence), then estimate measurements (with confidence scores). If uncertain, say so. Return JSON only."
  );

  return parseLayoutResponse(result);
}

export async function analyze_layout_from_frames(
  framesDir: string,
  visionClient: VisionClient,
  maxFrames: number = 5
): Promise<LayoutAnalysis> {
  log.info("Analyzing layout from frames", { framesDir });
  const images = readFramesAsBase64(framesDir, maxFrames);
  return analyze_layout(images, visionClient);
}

function parseLayoutResponse(raw: string): LayoutAnalysis {
  try {
    const jsonMatch = raw.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      const parsed = JSON.parse(jsonMatch[0]);
      return {
        layout_principles: parsed.layout_principles || [],
        grid_type: parsed.grid_type || { guess: "unknown", confidence: 0, alternatives: [] },
        regions: parsed.regions || [],
        spacing_principles: parsed.spacing_principles || "See raw analysis",
        alignment_principles: parsed.alignment_principles || "See raw analysis",
        hierarchy_description: parsed.hierarchy_description || "See raw analysis",
        responsive_indicators: parsed.responsive_indicators || [],
        measurements: parsed.measurements || {},
        raw_analysis: raw,
      };
    }
  } catch {
    // fallback
  }

  return {
    layout_principles: [],
    grid_type: { guess: "Could not parse", confidence: 0, alternatives: [] },
    regions: [],
    spacing_principles: "See raw analysis",
    alignment_principles: "See raw analysis",
    hierarchy_description: "See raw analysis",
    responsive_indicators: [],
    measurements: {},
    raw_analysis: raw,
  };
}
