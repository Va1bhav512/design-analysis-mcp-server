import { existsSync, readFileSync } from "node:fs";
import { extname } from "node:path";
import { log } from "../logger.js";
import { VisionClient } from "../vision/client.js";
import {
  video_to_frames,
  readFramesAsBase64,
} from "../analyzers/video_to_frames.js";
import { Reference, makeError } from "./types.js";

const COMPARE_SYSTEM_PROMPT = `You are a senior frontend engineer comparing two designs (Design A and Design B) to identify EVERY difference that would matter during implementation.

Be exhaustive. Cover:

1. Layout differences — grid, spacing, alignment, section structure, responsive approach
2. Typography differences — font family, size, weight, line-height, letter-spacing, text animation approach
3. Color differences — palette, contrast levels, gradient usage, color semantics
4. Component differences — button styles, card layouts, form elements, navigation patterns, interactive states
5. Animation/motion differences — what animates, how, timing, easing, complexity
6. Accessibility differences — contrast ratios, focus indicators, semantic structure
7. Implementation complexity — which design is harder/easier to build and why
8. Effectiveness verdict — which design is more effective and why, with specific evidence

Return your analysis as **valid JSON only** with this structure:
{
  "layout_differences": "Design A uses a 12-column grid with 24px gutter. Design B uses a 8-column grid with 16px gutter. Design B has a sticky sidebar.",
  "typography_differences": "Design A uses serif for headings (Playfair Display). Design B uses sans-serif throughout (Inter). Design A has per-character animation on hero. Design B uses simple fade-in.",
  "color_differences": "Design A: purple-primary (#7c3aed). Design B: blue-primary (#2563eb). Design A uses more saturated accents. Design B is more muted.",
  "component_differences": "Design A has outlined buttons with hover fill. Design B has solid buttons with shadow on hover. Design A uses image cards. Design B uses icon cards.",
  "animation_differences": "Design A has slot-machine hero text (complex). Design B uses simple slide-up (simple). Design A has parallax scroll. Design B is static.",
  "accessibility_differences": "Design A has better contrast (4.8:1 body). Design B body contrast is borderline (3.8:1). Both lack visible focus indicators.",
  "complexity_comparison": "Design A is significantly more complex due to per-character animation, parallax, and gradient overlays.",
  "effectiveness_comparison": {"better_design": "A", "reasoning": "More memorable hero, better visual hierarchy, stronger brand identity despite higher implementation cost."},
  "summary": "Design A is more ambitious and effective but requires 2-3x more implementation effort than Design B."
}`;

export async function compare_designs(
  referenceA: Reference,
  referenceB: Reference,
  visionClient: VisionClient
) {
  log.info("compare_designs called", {
    refA: referenceA.path,
    refB: referenceB.path,
  });

  try {
    const imagesA = await loadImages(referenceA, "A");
    const imagesB = await loadImages(referenceB, "B");

    if (imagesA.length === 0 || imagesB.length === 0) {
      return makeError(
        "NO_IMAGES",
        "At least one reference contains no readable images."
      );
    }

    const comparisonImages = [...imagesA.slice(0, 5), ...imagesB.slice(0, 5)];
    const { result: comparisonText } = await visionClient.analyzeImages(
      COMPARE_SYSTEM_PROMPT,
      comparisonImages,
      `Compare Design A (first ${Math.min(imagesA.length, 5)} images) with Design B (last ${Math.min(imagesB.length, 5)} images). Focus on implementation-relevant differences. Return JSON only.`
    );

    let comparison: Record<string, unknown> = {};
    try {
      const jsonMatch = comparisonText.match(/\{[\s\S]*\}/);
      if (jsonMatch) comparison = JSON.parse(jsonMatch[0]);
    } catch {
      comparison = { raw_comparison: comparisonText };
    }

    return {
      design_a: { path: referenceA.path, frame_count: imagesA.length },
      design_b: { path: referenceB.path, frame_count: imagesB.length },
      comparison,
      raw_comparison_text: comparisonText,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log.error("compare_designs failed", { error: message });
    return makeError("COMPARISON_FAILED", message, {
      refA: referenceA.path,
      refB: referenceB.path,
    });
  }
}

async function loadImages(
  ref: Reference,
  _label: string
): Promise<string[]> {
  const path = ref.path;

  if (!existsSync(path)) {
    throw new Error(`Reference not found: ${path}`);
  }

  const ext = extname(path).toLowerCase();
  const videoExts = [".mp4", ".mov", ".avi", ".webm", ".mkv", ".m4v"];

  if (videoExts.includes(ext)) {
    const frameResult = video_to_frames(path, "standard");
    return readFramesAsBase64(frameResult.frames_dir, 5);
  } else {
    const data = readFileSync(path);
    return [data.toString("base64")];
  }
}
