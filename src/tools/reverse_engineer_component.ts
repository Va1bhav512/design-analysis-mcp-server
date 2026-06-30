import { existsSync, readFileSync } from "node:fs";
import { extname } from "node:path";
import { log } from "../logger.js";
import { VisionClient } from "../vision/client.js";
import {
  video_to_frames,
  readFramesAsBase64,
  cropFramesToRegion,
} from "../analyzers/video_to_frames.js";
import { Reference, Region, makeError } from "./types.js";

const COMPONENT_SYSTEM_PROMPT = `You are a senior frontend engineer reverse-engineering a SINGLE component from video frames.

The frames are CROPPED to show ONLY this component. Ignore everything outside.

Your job: reverse-engineer every implementation detail a frontend engineer would need to build this component.

1. Component identity — what is this component? (button, card, input, modal, nav item, hero section, etc.)

2. HTML structure — describe the DOM tree:
   - Every element and its role
   - Parent-child relationships
   - Semantic HTML elements used (or suggested)

3. CSS layout — how is this component positioned in the page?
   - Display type: flex, grid, block, inline, absolute, fixed, sticky
   - Sizing: width, height (estimates in px/rem/%), min/max constraints
   - Margin/Padding (estimate values)
   - Z-index / stacking context

4. Styling details:
   - Background: color, gradient, image, rounded corners (border-radius estimate)
   - Border: width, style, color, radius
   - Shadow: box-shadow values (estimate)
   - Typography: font family, size, weight, color, line-height, letter-spacing, text-align
   - Any pseudo-element content (::before, ::after)

5. States (if interactive):
   - Default
   - Hover
   - Active / pressed
   - Focus
   - Disabled
   - Loading

6. Animation within this component:
   - What animates? When? How?
   - Duration, easing, delay
   - Stagger? (if multiple children)

7. Accessibility:
   - ARIA role (implied or needed)
   - Keyboard interaction
   - Focus management
   - Screen reader text

Return **valid JSON only** with this structure:
{
  "component_type": "button / card / input / nav-item / hero-section / etc.",
  "html_structure": "div.card > img.card-image + div.card-body > h3.card-title + p.card-description + button.card-cta",
  "css_layout": {"display": "flex", "flex_direction": "column", "gap_estimate": "16px", "width_estimate": "320px", "padding_estimate": "24px", "position_relation": "static within a flex grid"},
  "styling": {"background": "linear-gradient(135deg, #667eea 0%, #764ba2 100%)", "border_radius": "12px", "box_shadow": "0 4px 6px -1px rgba(0,0,0,0.1), 0 2px 4px -2px rgba(0,0,0,0.1)", "typography": {"font_family": "Inter", "title_size": "20px", "title_weight": "600", "title_color": "#1a1a1a", "body_size": "14px", "body_color": "#666"}},
  "states": {"default": "solid background", "hover": "slight lift transform: translateY(-2px), shadow deepens"},
  "animation": null,
  "accessibility": {"implied_role": "article / button", "keyboard": "Enter/Space to activate if interactive", "focus": "outline: 2px solid blue; outline-offset: 2px"}
}`;

export async function reverse_engineer_component(
  reference: Reference,
  visionClient: VisionClient,
  region?: Region,
  element_description?: string
) {
  log.info("reverse_engineer_component called", {
    reference,
    region,
    element_description,
  });

  try {
    if (!existsSync(reference.path)) {
      return makeError("FILE_NOT_FOUND", `File not found: ${reference.path}.`);
    }

    let images: string[] = [];
    const ext = extname(reference.path).toLowerCase();
    const videoExts = [".mp4", ".mov", ".avi", ".webm", ".mkv", ".m4v"];

    if (videoExts.includes(ext)) {
      if (region) {
        const frameResult = video_to_frames(reference.path, "burst", 3);
        const cropped = cropFramesToRegion(frameResult.frames_dir, {
          x: region.x,
          y: region.y,
          width: region.width,
          height: region.height,
        });
        images = readFramesAsBase64(cropped, 20);
      } else {
        const frameResult = video_to_frames(reference.path, "animation");
        images = readFramesAsBase64(frameResult.frames_dir, 30);
      }
    } else {
      const data = readFileSync(reference.path);
      images = [data.toString("base64")];
    }

    if (images.length === 0) {
      return makeError("NO_IMAGES", "No images could be read from the input.");
    }

    const componentDesc = element_description || region?.element_description || "the component in these frames";
    const contextHint = region
      ? `The frames are CROPPED to show the region at [${region.x}, ${region.y}, ${region.width}x${region.height}].`
      : "Analyze the most prominent component in these frames.";

    const { result } = await visionClient.analyzeImages(
      COMPONENT_SYSTEM_PROMPT,
      images,
      `${contextHint} Reverse-engineer "${componentDesc}" — provide every implementation detail. Return JSON only.`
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
