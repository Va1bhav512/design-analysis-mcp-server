import { log } from "../logger.js";
import { VisionClient } from "../vision/client.js";
import { readFramesAsBase64 } from "./video_to_frames.js";

export interface LayoutRegion {
  type: string;
  approximate_position: string;
  description: string;
  visual_weight: "high" | "medium" | "low";
}

export interface LayoutAnalysis {
  grid_system: string;
  regions: LayoutRegion[];
  spacing_pattern: string;
  alignment: string;
  visual_hierarchy: string;
  responsive_indicators: string[];
  raw_analysis: string;
}

const LAYOUT_SYSTEM_PROMPT = `You are a frontend engineer reverse-engineering a design's layout.

Analyze ONLY layout, spacing, composition, and hierarchy. Ignore animation, typography specifics, colors.

Think step by step:
1. Identify the grid system — is it a standard column grid? CSS grid? flexbox? How many columns?
2. Identify every layout region — header, hero, content sections, sidebar, footer, cards, lists, forms. For each region, state its approximate bounding position (top/left/right/bottom) and visual weight (high/medium/low).
3. Spacing — what is the consistent spacing unit? margins between sections? padding inside cards? gap between grid items?
4. Alignment — left/center/right aligned? vertically centered? baseline alignment?
5. Visual hierarchy — what element has the most visual weight? What draws the eye first? What is the reading order?
6. Responsive indicators — does the layout seem adaptive? Are there any breakpoint hints? How would this layout collapse on mobile?

Return your analysis as **valid JSON only** with this structure:
{
  "grid_system": "CSS Grid, 12 columns, 24px gutter",
  "regions": [{"type": "hero-header", "approximate_position": "top-full-width", "description": "Full-width hero with headline and CTA button", "visual_weight": "high"}],
  "spacing_pattern": "8px base unit, 24px section margins, 16px card padding",
  "alignment": "Left-aligned text with vertically centered hero content",
  "visual_hierarchy": "Large hero headline first, then CTA button, then feature cards in Z-pattern",
  "responsive_indicators": ["Likely collapses to single column below 768px", "Cards wrap from 3-col to 2-col to 1-col"]
}`;

export async function analyze_layout(
  imagesBase64: string[],
  visionClient: VisionClient
): Promise<LayoutAnalysis> {
  log.info("Analyzing layout", { imageCount: imagesBase64.length });

  const { result } = await visionClient.analyzeImages(
    LAYOUT_SYSTEM_PROMPT,
    imagesBase64,
    "Reverse-engineer the layout of this design. Ignore animation, colors, and typography details. Focus ONLY on grid, spacing, composition, hierarchy. Return JSON only."
  );

  return parseLayoutResponse(result, imagesBase64.length > 0);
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

function parseLayoutResponse(raw: string, _hasImages: boolean): LayoutAnalysis {
  try {
    const jsonMatch = raw.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      const parsed = JSON.parse(jsonMatch[0]);
      return { ...parsed, raw_analysis: raw };
    }
  } catch {
    // fallback
  }

  return {
    grid_system: "Could not parse structured data",
    regions: [],
    spacing_pattern: "See raw analysis",
    alignment: "See raw analysis",
    visual_hierarchy: "See raw analysis",
    responsive_indicators: [],
    raw_analysis: raw,
  };
}
