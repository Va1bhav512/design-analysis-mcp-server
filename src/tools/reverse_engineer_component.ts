import { existsSync, readFileSync } from "node:fs";
import { extname } from "node:path";
import { log } from "../logger.js";
import { VisionClient } from "../vision/client.js";
import { video_to_frames, readFramesAsBase64, cropFramesToRegion } from "../analyzers/video_to_frames.js";
import { Reference, Region, makeError } from "./types.js";

const COMPONENT_PROMPT = `You are reverse-engineering a single component from cropped frames.

PRINCIPLES:
1. Describe what you see visually, not what you assume is implemented
2. For every estimate, include a confidence score (0-1)
3. List alternatives when uncertain

Focus on:
- What IS this component? (button, card, input, modal, etc.)
- What is its visual structure? (describe the layers/children you see)
- What MECHANISM might create this visual? (flexbox row? CSS grid? absolute positioning?)
- What STATES are visible? (any hover, active, focus, disabled state visible in frames?)
- What ANIMATION does this component have?

Return **valid JSON only**:
{
  "component_type": {"guess": "Feature card", "confidence": 0.9},
  "visual_structure": "Card with image on top, title below, description text, and CTA button at bottom. Layered as: card container → image → text stack → button.",
  "layout_hypothesis": {"guess": "flexbox column, align-items: center", "confidence": 0.6, "alternatives": ["CSS grid with single column (0.2)", "block layout with margin (0.2)"]},
  "states": {"observed": ["default"], "inferred": ["hover (likely shadow/translateY lift)", "active (likely darker background)"], "confidence": 0.3},
  "animation": {"observed": [], "inferred_notes": "No animation visible for this component in frames"},
  "styling_notes": {"border_radius": {"guess": "12px", "confidence": 0.4}, "shadow": {"guess": "subtle box-shadow, 0 4px 6px rgba(0,0,0,0.05)", "confidence": 0.3}},
  "accessibility_notes": ["Likely needs role='article' or role='listitem'", "Image needs alt text", "Button needs accessible name"],
  "implementation_notes": ["Straightforward card component", "Image aspect ratio is the main unknown"]
}`;

export async function reverse_engineer_component(
  reference: Reference,
  visionClient: VisionClient,
  region?: Region,
  element_description?: string
) {
  log.info("reverse_engineer_component called", { reference, region });

  try {
    if (!existsSync(reference.path)) {
      return makeError("FILE_NOT_FOUND", `File not found: ${reference.path}.`);
    }

    let images: string[] = [];
    const ext = extname(reference.path).toLowerCase();
    const videoExts = [".mp4", ".mov", ".avi", ".webm", ".mkv", ".m4v"];

    if (videoExts.includes(ext)) {
      if (region) {
        const fr = video_to_frames(reference.path, "burst", 3);
        const cropped = cropFramesToRegion(fr.frames_dir, {
          x: region.x, y: region.y,
          width: region.width, height: region.height,
        });
        images = readFramesAsBase64(cropped, 20);
      } else {
        const fr = video_to_frames(reference.path, "animation");
        images = readFramesAsBase64(fr.frames_dir, 30);
      }
    } else {
      const data = readFileSync(reference.path);
      images = [data.toString("base64")];
    }

    if (images.length === 0) {
      return makeError("NO_IMAGES", "No images could be read from the input.");
    }

    const desc = element_description || region?.element_description || "the component in these frames";
    const contextHint = region
      ? `CROPPED view showing region [${region.x}, ${region.y}, ${region.width}x${region.height}].`
      : "";

    const { result } = await visionClient.analyzeImages(
      COMPONENT_PROMPT,
      images,
      `${contextHint} Reverse-engineer "${desc}". For every estimate, include confidence score. If uncertain, say so. Return JSON only.`
    );

    let componentData: Record<string, unknown> = {};
    try {
      const jsonMatch = result.match(/\{[\s\S]*\}/);
      if (jsonMatch) componentData = JSON.parse(jsonMatch[0]);
    } catch {
      componentData = { raw_analysis: result };
    }

    return {
      component: componentData,
      region: region || null,
      source: reference.path,
      raw_analysis: result,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log.error("reverse_engineer_component failed", { error: message });
    return makeError("COMPONENT_ANALYSIS_FAILED", message);
  }
}
