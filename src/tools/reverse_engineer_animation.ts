import { existsSync } from "node:fs";
import { extname } from "node:path";
import { log } from "../logger.js";
import { VisionClient } from "../vision/client.js";
import {
  video_to_frames,
  readFramesAsBase64,
  cropFramesToRegion,
} from "../analyzers/video_to_frames.js";
import { Reference, Region, makeError } from "./types.js";

const FIND_ANIMATIONS_PROMPT = `You are reverse-engineering every animation from sequential video frames (~15 fps).

CRITICAL: Always distinguish between what you SEE and what you INFER.

HIGH CONFIDENCE observations (things you can actually see):
- Direction something moves (up, down, left, right, fade in/out)
- Whether multiple items animate in sequence (stagger)
- Whether something appears/disappears
- Relative timing from frame count

LOW CONFIDENCE inferences (guess with alternatives):
- Exact CSS property names (translateY vs clip-path both look like vertical movement)
- Exact pixel values
- Exact easing curves
- Specific font names

For each animation:
1. DESCRIBE the visual effect first (what it looks like)
2. HYPOTHESIZE the mechanism (with confidence score)
3. LIST alternative mechanisms that could produce the same visual effect
4. ESTIMATE timing from frame count (at 15fps, N frames ≈ N/15 seconds)

Return **valid JSON only**:
{
  "animations": [{
    "target_element": "Hero headline",
    "trigger": "on-load",
    "visual_description": "Characters tumble vertically from above into position one by one, left to right. Each settles with a small bounce. Effect reads like a mechanical counter or slot machine.",
    "mechanism_hypothesis": "Each character independently animated with translateY from above, opacity fade, and overshoot bounce",
    "mechanism_confidence": 0.75,
    "alternative_mechanisms": [
      "Vertical clip-path reveal on each character (0.15)",
      "Mask gradient animation (0.05)",
      "scaleY from 0 to 1 with translateY (0.05)"
    ],
    "estimated_region": {"x": 80, "y": 160, "width": 700, "height": 80},
    "timing": {"duration_ms": 400, "confidence": 0.6, "per_item": true, "stagger_ms": 50, "stagger_direction": "left-to-right"},
    "properties": [{"property": "vertical position", "observed": "drops from above, overshoots, settles", "confidence": 0.75}],
    "easing_guess": "spring-like overshoot, possibly cubic-bezier with bounce",
    "easing_confidence": 0.3
  }]
}`;

const ANIMATION_DEEP_DIVE_PROMPT = `You are reverse-engineering EXACTLY ONE animation from CROPPED sequential frames.

PRINCIPLE: Describe what you see, then hypothesize mechanisms with confidence.

The frames are CROPPED to show ONLY the animated element.

Step 1 — Visual effect description (HIGH confidence):
What does this look like? Be precise and descriptive:
- "Each character drops vertically from above, overshoots below its final position, then bounces up to rest"
- "The entire element fades in while scaling up from 0.9x to 1.0x"
- "Text is revealed by a horizontal wipe from left to right"

Step 2 — Mechanism hypothesis (MEDIUM confidence):
What CSS/programming technique could produce this?
- Hypothesis: "per-character translateY with spring overshoot" confidence: 0.75
- Alternative: "clip-path reveal on each character" confidence: 0.2
- Alternative: "scale transform" confidence: 0.05

Step 3 — Timing from frames (MEDIUM confidence):
- At 15fps, count frames from animation start to end
- "Started at frame 2, completed by frame 14 → ~800ms"
- Note confidence in timing estimate based on visible start/end frames

Step 4 — Implementation suggestion (LOW confidence — always label as such):
This is a GUESS based on visual similarity. Label clearly:
"Suggestion: per-character spans with CSS animation and custom property stagger. But this is an educated guess — the actual implementation could differ significantly."

Return **valid JSON only** with this structure:
{
  "target_element": "Hero heading",
  "visual_effect_description": "Characters tumble vertically from above one-by-one, left to right. Each character drops past its final position by ~3-5px, then bounces back up to settle. Opacity fades from ~0.3→1.0 during the drop.",
  "mechanism_hypothesis": {"guess": "Per-character translateY with spring overshoot", "confidence": 0.75, "alternatives": [{"mechanism": "Vertical clip-reveal per character", "confidence": 0.15}, {"mechanism": "scaleY + translateY composite", "confidence": 0.1}]},
  "timing": {"total_duration_ms": 800, "confidence": 0.65, "per_item_duration_ms": 350, "stagger_ms": 50, "stagger_direction": "left-to-right"},
  "easing": {"feel": "Spring-like, overshoots then settles. Mechanical rather than organic.", "hypothesis": "cubic-bezier(0.16, 1, 0.3, 1) or equivalent spring with tension~300, friction~15", "confidence": 0.35},
  "implementation_suggestion": {"note": "EDUCATED GUESS — verify against actual source", "suggestion": "Split text into per-character <span> elements. CSS: @keyframes charIn { 0% { transform: translateY(-30px); opacity: 0.3; } 60% { transform: translateY(5px); } 80% { transform: translateY(-2px); } 100% { transform: translateY(0); opacity: 1; } }. Apply animation-delay: calc(var(--char-index) * 50ms). Each character animates with cubic-bezier overshoot."},
  "confidence_summary": {"visual_effect": 0.9, "mechanism": 0.75, "timing": 0.65, "easing": 0.35, "implementation": 0.4}
}`;

export async function reverse_engineer_animation(
  reference: Reference,
  visionClient: VisionClient,
  region?: Region,
  element?: string
) {
  log.info("reverse_engineer_animation called", { reference, region, element });

  try {
    if (!existsSync(reference.path)) {
      return makeError("FILE_NOT_FOUND", `File not found: ${reference.path}.`);
    }

    const ext = extname(reference.path).toLowerCase();
    const videoExts = [".mp4", ".mov", ".avi", ".webm", ".mkv", ".m4v"];

    if (!videoExts.includes(ext) && !region) {
      return makeError(
        "NOT_A_VIDEO",
        "reverse_engineer_animation works best with video files."
      );
    }

    // If specific region provided, skip straight to deep-dive
    if (region) {
      return analyzeSpecificRegion(reference, region, element, visionClient);
    }

    // ── Pass 1: High-FPS frames ──
    const frameResult = video_to_frames(reference.path, "burst", 5);
    const images = readFramesAsBase64(frameResult.frames_dir, 60);

    if (images.length < 3) {
      return makeError(
        "TOO_FEW_FRAMES",
        `Only ${images.length} frames extracted. Animation analysis needs more temporal resolution.`
      );
    }

    log.info("Pass 1: Finding animations", { frameCount: images.length });

    const { result: findResult } = await visionClient.analyzeImages(
      FIND_ANIMATIONS_PROMPT,
      images,
      "Find every animation. Describe visual effects first (what you SEE), then hypothesize mechanisms with confidence scores. Always include alternatives. Return JSON only."
    );

    let foundAnimations: Array<Record<string, unknown>> = [];
    try {
      const parsed = JSON.parse(findResult.match(/\{[\s\S]*\}/)?.[0] ?? "{}");
      foundAnimations = (parsed.animations as Array<Record<string, unknown>>) || [];
    } catch {
      log.warn("Could not parse animation list");
    }

    if (foundAnimations.length === 0) {
      return {
        animations: [],
        frames_analyzed: images.length,
        note: "No animations detected.",
        raw_response: findResult,
        source: reference.path,
      };
    }

    log.info("Found animations", { count: foundAnimations.length });

    // ── Pass 2: Deep-dive each animation with cropped frames ──
    const deepDivedAnimations = [];

    for (let i = 0; i < foundAnimations.length && i < 3; i++) {
      const anim = foundAnimations[i] as any;
      const estRegion = anim.estimated_region;

      log.info("Pass 2: Deep-diving animation", {
        index: i,
        target: anim.target_element,
      });

      let deepResult = "";

      if (estRegion?.width && estRegion?.height) {
        try {
          const croppedDir = cropFramesToRegion(frameResult.frames_dir, {
            x: Math.max(0, Math.floor(estRegion.x)),
            y: Math.max(0, Math.floor(estRegion.y)),
            width: Math.max(10, Math.ceil(estRegion.width)),
            height: Math.max(10, Math.ceil(estRegion.height)),
          });
          const croppedImages = readFramesAsBase64(croppedDir, 40);

          if (croppedImages.length > 0) {
            const { result } = await visionClient.analyzeImages(
              ANIMATION_DEEP_DIVE_PROMPT,
              croppedImages,
              `CROPPED view of "${anim.target_element}". Describe its visual effect first, then hypothesize mechanism with confidence. Return JSON only.`
            );
            deepResult = result;
          }
        } catch (err) {
          log.warn("Crop deep-dive failed, using full-frame", { error: String(err) });
        }
      }

      if (!deepResult) {
        try {
          const { result } = await visionClient.analyzeImages(
            ANIMATION_DEEP_DIVE_PROMPT,
            images.slice(0, 40),
            `Focus ONLY on "${anim.target_element}". Reverse-engineer this single animation. Return JSON only.`
          );
          deepResult = result;
        } catch {
          // keep first-pass data
        }
      }

      let detailed: Record<string, unknown> | null = null;
      try {
        const jsonMatch = deepResult.match(/\{[\s\S]*\}/);
        if (jsonMatch) detailed = JSON.parse(jsonMatch[0]);
      } catch {
        // parse failed
      }

      deepDivedAnimations.push({
        ...(detailed || anim),
        first_pass_hints: detailed ? anim : undefined,
        raw_analysis: deepResult || "",
      });
    }

    return {
      animations: deepDivedAnimations,
      frames_analyzed: images.length,
      source: reference.path,
      confidence_guide:
        "confidence_summary.visual_effect is most reliable. mechanism and timing are moderately reliable. easing and implementation are low confidence guesses.",
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log.error("reverse_engineer_animation failed", { error: message });
    return makeError("ANIMATION_ANALYSIS_FAILED", message);
  }
}

async function analyzeSpecificRegion(
  reference: Reference,
  region: Region,
  element: string | undefined,
  visionClient: VisionClient
) {
  const frameResult = video_to_frames(reference.path, "burst", 5);
  const croppedDir = cropFramesToRegion(frameResult.frames_dir, {
    x: region.x, y: region.y,
    width: region.width, height: region.height,
  });
  const croppedImages = readFramesAsBase64(croppedDir, 60);

  const focusElement = element || region.element_description || "the specified region";

  const { result: deepResult } = await visionClient.analyzeImages(
    ANIMATION_DEEP_DIVE_PROMPT,
    croppedImages,
    `CROPPED view of "${focusElement}". Reverse-engineer this single animation. Return JSON only.`
  );

  let detailed = null;
  try {
    const jsonMatch = deepResult.match(/\{[\s\S]*\}/);
    if (jsonMatch) detailed = JSON.parse(jsonMatch[0]);
  } catch {}

  return {
    animations: detailed ? [detailed] : [],
    raw_deep_dive: deepResult,
    region,
    frames_analyzed: croppedImages.length,
    source: reference.path,
  };
}
