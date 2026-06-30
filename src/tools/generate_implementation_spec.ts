import { existsSync, readFileSync } from "node:fs";
import { extname } from "node:path";
import { log } from "../logger.js";
import { VisionClient } from "../vision/client.js";
import {
  video_to_frames,
  readFramesAsBase64,
} from "../analyzers/video_to_frames.js";
import { Reference, makeError } from "./types.js";

const SPEC_SYSTEM_PROMPT = `You are a senior frontend engineer generating a complete implementation specification from design screenshots.

Your specification will be handed to another engineer who has NEVER seen the design. They must be able to implement it from your spec alone.

Cover EVERYTHING:

1. Component tree — every visual component, its purpose, parent-child relationships. Include a tree diagram as text.

2. Layout — grid system, columns, breakpoints, responsive behavior. Specify exact CSS properties (flex, grid, gap, padding, margin).

3. Design tokens — extract precise values:
   - Colors: hex values for every distinct color. Group by role (primary, secondary, background, text, border, accent, error, success)
   - Typography: for each text style, provide font-family, size (px/rem), weight, line-height, letter-spacing, case
   - Spacing: base unit (4px? 8px?), spacing scale, margin/padding values for each component
   - Shadows: box-shadow values
   - Border-radius: values for each corner radius used

4. Components — for each unique component:
   - HTML/tag structure
   - CSS properties (with estimated values)
   - All states: default, hover, active, focus, disabled, loading, error
   - Responsive variants

5. Animation specs — for each animation:
   - Target element
   - Trigger (on-load, on-scroll, on-hover, on-click, on-viewport-enter)
   - Animated properties
   - Duration, delay, easing, stagger
   - Implementation approach (CSS animation, Framer Motion, GSAP)

6. Accessibility — ARIA roles, keyboard navigation, focus management, color contrast compliance, screen reader notes

Return as **valid JSON**:
{
  "component_tree": [{"name": "PageLayout", "children": ["Header", "HeroSection", "FeaturesGrid", "Footer"], "purpose": "Root layout wrapper"}],
  "layout_spec": {"grid": "12-column CSS Grid, 24px gutter, 1200px max-width", "breakpoints": {"sm": "640px", "md": "768px", "lg": "1024px", "xl": "1280px"}, "responsive_behavior": "Hero stacks vertically below 768px. Cards go from 3-col → 2-col → 1-col."},
  "design_tokens": {"colors": {"primary": "#6366f1", "secondary": "#8b5cf6", "background": "#ffffff", "text_primary": "#0f172a", "text_secondary": "#64748b", "border": "#e2e8f0"}, "typography": {"font_family": "Inter, system-ui, sans-serif", "scale": {"hero": {"size": "64px", "weight": "800", "line_height": "1.1"}, "h1": {"size": "36px", "weight": "700"}, "body": {"size": "16px", "weight": "400", "line_height": "1.6"}}}, "spacing": {"unit": "8px", "scale": ["4px", "8px", "16px", "24px", "32px", "48px", "64px"]}},
  "components": [{"name": "PrimaryButton", "html": "<button class=\"btn btn-primary\">", "css": {"display": "inline-flex", "align_items": "center", "padding": "12px 24px", "background": "#6366f1", "color": "#fff", "border": "none", "border_radius": "8px", "font_size": "16px", "font_weight": "600", "cursor": "pointer", "transition": "all 0.2s ease"}, "states": {"hover": {"transform": "translateY(-1px)", "box_shadow": "0 4px 12px rgba(99,102,241,0.4)"}, "active": {"transform": "translateY(0)"}, "focus": {"outline": "2px solid #6366f1", "outline_offset": "2px"}, "disabled": {"opacity": "0.5", "cursor": "not-allowed"}}}],
  "animation_spec": [{"target": "Hero heading", "trigger": "on-load", "properties": {"opacity": "0→1", "translateY": "30px→0"}, "duration": "600ms", "delay": "200ms", "easing": "ease-out cubic-bezier(0.16,1,0.3,1)", "implementation": "CSS @keyframes + animation-delay per character span"}],
  "accessibility": {"aria_roles": {"banner": "header", "navigation": "nav", "main": "main"}, "keyboard_nav": "Skip-to-content link, Tab order follows visual order", "focus_management": "Visible focus ring on all interactive elements", "color_contrast": "Primary text passes WCAG AA (4.5:1). Caption text needs adjustment."}
}`;

export async function generate_implementation_spec(
  reference: Reference,
  visionClient: VisionClient
) {
  log.info("generate_implementation_spec called", { reference });

  try {
    if (!existsSync(reference.path)) {
      return makeError(
        "FILE_NOT_FOUND",
        `File not found: ${reference.path}.`
      );
    }

    let images: string[] = [];
    const ext = extname(reference.path).toLowerCase();
    const videoExts = [".mp4", ".mov", ".avi", ".webm", ".mkv", ".m4v"];

    if (videoExts.includes(ext)) {
      const frameResult = video_to_frames(reference.path, "animation");
      images = readFramesAsBase64(frameResult.frames_dir, 30);
    } else {
      const data = readFileSync(reference.path);
      images = [data.toString("base64")];
    }

    if (images.length === 0) {
      return makeError("NO_IMAGES", "No images could be read from the input.");
    }

    const { result: specText } = await visionClient.analyzeImages(
      SPEC_SYSTEM_PROMPT,
      images,
      "Generate a complete implementation specification for this design. Include exact CSS values, design tokens, component states, and animation specs. Return JSON only."
    );

    let spec: Record<string, unknown> = {};
    try {
      const jsonMatch = specText.match(/\{[\s\S]*\}/);
      if (jsonMatch) spec = JSON.parse(jsonMatch[0]);
    } catch {
      spec = { raw_spec: specText };
    }

    return {
      specification: spec,
      source: reference.path,
      raw_spec_text: specText,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log.error("generate_implementation_spec failed", { error: message });
    return makeError("SPEC_FAILED", message, {
      reference: reference.path,
    });
  }
}
