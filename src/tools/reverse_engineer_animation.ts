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

const FIND_ANIMATIONS_PROMPT = `You are a frontend engineer reverse-engineering every visible animation from sequential video frames.

These frames are from a screen recording at ~10-15 fps. Your task: identify EVERY animation, no matter how subtle.

For each animation, provide:
1. target_element — exact description (e.g. "hero heading 'Build Faster' text", "sign-up button", "card #2 in grid")
2. trigger — on-load, on-scroll, on-hover, on-click, on-viewport-enter, continuous, unknown
3. animation_type — per-character, per-word, per-line, fade-in, slide-up, slide-down, slide-left, slide-right, scale-in, blur-in, typewriter, mask-reveal, slot-machine, split-flap, rotation, bounce, spring, parallax, sticky, morph, gradient-shift, unknown
4. estimated pixel region — where on screen does this animation happen? Give approximate x, y, width, height
5. properties — which visual properties change?
6. timing — duration ms, delay ms, stagger ms between items, stagger direction
7. easing estimate

Be exhaustive. If you see 5 animations, list all 5. Missing one means the engineer won't know to implement it.

Return **valid JSON only** with this structure:
{
  "animations": [{
    "target_element": "Hero heading 'Build something amazing'",
    "trigger": "on-load",
    "animation_type": "per-character slot-machine",
    "estimated_region": {"x": 100, "y": 200, "width": 600, "height": 80},
    "properties_changed": ["translateY", "opacity", "scale"],
    "timing_summary": "800ms total, each char staggered by 60ms left-to-right",
    "duration_ms": 800,
    "delay_ms": 200,
    "stagger_ms": 60,
    "easing_estimate": "overshoot cubic-bezier(0.16, 1, 0.3, 1)"
  }]
}`;

const ANIMATION_DEEP_DIVE_PROMPT = `You are a senior frontend engineer reverse-engineering EXACTLY ONE animation from cropped sequential frames.

These frames are CROPPED to show ONLY the animated element. Ignore everything else.

Your job: surgically reverse-engineer every implementation detail.

1. Target element — what exactly is being animated? Full text content if text.

2. Animation mechanism — HOW does this work? Be extremely specific:
   - Per-character? Each letter moves independently? How many characters?
   - Per-word? Each word?
   - Container-level? Whole element at once?
   - Mask/clip reveal? Text is masked and revealed?
   - Typewriter? Characters appear one at a time at cursor position?
   - Slot-machine? Characters tumble/scroll vertically into position?
   - Split-flap? Each character flips/rotates on Y-axis?
   - Bounce/spring? Element overshoots then settles?
   - Morph? Shape changes?

3. For EACH animated property, estimate exact from/to values:
   - opacity: from X to Y (e.g. 0→1, 0→0.5→1, 0.5→1)
   - scale: from X to Y (e.g. 0.8→1, 1→1.05→1)
   - rotation: from Xdeg to Ydeg
   - translateX: from Xpx to Ypx or X% to Y%
   - translateY: from Xpx to Ypx or X% to Y%
   - blur: from Xpx to Ypx
   - clip-path: any inset/polygon changes?
   - transform-origin: where is the transform centered?

4. Timing — estimate from frame count × frame interval:
   - Total animation duration in ms
   - Delay before start in ms
   - Per-element stagger delay (if character/word-level)
   - Stagger direction: left→right? right→left? center-out? random? top→bottom?

5. Easing — be precise:
   - CSS named: ease, ease-in, ease-out, ease-in-out, linear?
   - If custom cubic-bezier, estimate the 4 values (e.g. [0.16, 1, 0.3, 1])
   - If spring-like: does it overshoot? By how much? (e.g. scale peaks at 1.08 then settles at 1.0)
   - Is the easing different for different properties? (e.g. opacity uses ease-out, transform uses spring)

6. Implementation suggestion — give a concrete code-level description:
   - "Wrap each character in <span>, apply CSS animation with per-character custom property --char-index for stagger"
   - "Use Framer Motion: motion.h1 with initial/ animate variants, staggerChildren: 0.05"
   - "GSAP timeline: gsap.fromTo(heading.children, {y: 30, opacity: 0}, {y: 0, opacity: 1, stagger: 0.05, ease: 'back.out(1.7)'})"
   - "CSS @keyframes with animation-delay: calc(var(--i) * 60ms)"

Return **valid JSON only** with this structure:
{
  "target_element": "Hero heading text",
  "animation_type": "per-character slot-machine",
  "mechanism_description": "Each character independently animates from below with a vertical slide-up. Characters overshoot by ~5px then settle back to resting position. Opacity fades from 0 → 1 concurrently. Characters animate left-to-right with 60ms stagger.",
  "properties": {
    "opacity": {"from": 0, "to": 1, "midpoint": null},
    "scale": {"from": 0.85, "to": 1, "overshoot_to": 1.04},
    "translate_y": {"from": 40, "to": 0, "unit": "px", "overshoot_to": -5},
    "blur": null,
    "clip_path": null,
    "transform_origin": "50% 50%"
  },
  "timing": {
    "total_duration_ms": 800,
    "item_duration_ms": 400,
    "delay_ms": 200,
    "stagger_ms": 60,
    "stagger_direction": "left-to-right",
    "stagger_order": ["B", "u", "i", "l", "d", " ", "F", "a", "s", "t"]
  },
  "easing": {
    "type": "custom-bezier + spring overshoot",
    "cubic_bezier": [0.16, 1, 0.3, 1],
    "overshoot": true,
    "overshoot_amount": "translateY goes 5px past target then settles"
  },
  "implementation_suggestion": "Split heading into per-character <span> elements. CSS: @keyframes charSlide { 0% { opacity:0; transform: translateY(40px) scale(0.85); } 60% { transform: translateY(-5px) scale(1.04); } 100% { opacity:1; transform: translateY(0) scale(1); } }. Each span gets animation-delay: calc(var(--char-index) * 60ms). animation: charSlide 0.4s cubic-bezier(0.16,1,0.3,1) both;",
  "confidence": "high"
}`;

export async function reverse_engineer_animation(
  reference: Reference,
  visionClient: VisionClient,
  region?: Region,
  element?: string
) {
  log.info("reverse_engineer_animation called", {
    reference,
    region,
    element,
  });

  try {
    if (!existsSync(reference.path)) {
      return makeError(
        "FILE_NOT_FOUND",
        `File not found: ${reference.path}.`
      );
    }

    const ext = extname(reference.path).toLowerCase();
    const videoExts = [".mp4", ".mov", ".avi", ".webm", ".mkv", ".m4v"];

    if (!videoExts.includes(ext) && !region) {
      return makeError(
        "NOT_A_VIDEO",
        "reverse_engineer_animation works best with video files. For static images, only limited analysis is possible. Consider reverse_engineer_component for static images."
      );
    }

    // If a specific region was provided, jump straight to deep-dive
    if (region) {
      return analyzeSpecificRegion(reference, region, element, visionClient);
    }

    // ── Pass 1: Extract high-FPS frames ──
    const frameResult = video_to_frames(reference.path, "burst", 5);
    const images = readFramesAsBase64(frameResult.frames_dir, 60);

    if (images.length < 3) {
      return makeError(
        "TOO_FEW_FRAMES",
        `Only ${images.length} frames extracted. Animation analysis needs more temporal resolution.`
      );
    }

    log.info("Pass 1: Finding animations", { frameCount: images.length });

    // ── Pass 1: Find animations via vision ──
    const { result: findResult } = await visionClient.analyzeImages(
      FIND_ANIMATIONS_PROMPT,
      images,
      "Identify every animation in these sequential frames. Be exhaustive — list ALL animations you see. Return JSON only."
    );

    let foundAnimations: Array<Record<string, unknown>> = [];
    try {
      const parsed = JSON.parse(findResult.match(/\{[\s\S]*\}/)?.[0] ?? "{}");
      foundAnimations = (parsed.animations as Array<Record<string, unknown>>) || [];
    } catch {
      log.warn("Could not parse animation list from vision", { raw: findResult.slice(0, 200) });
    }

    if (foundAnimations.length === 0) {
      return {
        animations: [],
        frames_analyzed: images.length,
        note: "No animations detected. The recording may be static or the motion may be too subtle for the current frame rate.",
        raw_response: findResult,
        source: reference.path,
      };
    }

    log.info("Found animations", { count: foundAnimations.length, names: foundAnimations.map((a: any) => a.target_element) });

    // ── Pass 2: Deep-dive each animation ──
    const deepDivedAnimations = [];

    for (let i = 0; i < foundAnimations.length; i++) {
      const anim = foundAnimations[i] as any;
      const estRegion = anim.estimated_region;

      log.info("Pass 2: Deep-diving animation", {
        index: i,
        target: anim.target_element,
        region: estRegion,
      });

      if (estRegion && estRegion.width && estRegion.height) {
        // Crop frames to the estimated region for focused analysis
        try {
          const croppedDir = cropFramesToRegion(frameResult.frames_dir, {
            x: Math.max(0, Math.floor(estRegion.x)),
            y: Math.max(0, Math.floor(estRegion.y)),
            width: Math.max(10, Math.ceil(estRegion.width)),
            height: Math.max(10, Math.ceil(estRegion.height)),
          });
          const croppedImages = readFramesAsBase64(croppedDir, 40);

          if (croppedImages.length > 0) {
            const { result: deepResult } = await visionClient.analyzeImages(
              ANIMATION_DEEP_DIVE_PROMPT,
              croppedImages,
              `Focus ONLY on "${anim.target_element}". This is a CROPPED view showing ONLY this element. Reverse-engineer every animation detail. Return JSON only.`
            );

            let detailed = null;
            try {
              const jsonMatch = deepResult.match(/\{[\s\S]*\}/);
              if (jsonMatch) detailed = JSON.parse(jsonMatch[0]);
            } catch {
              // fallback
            }

            if (detailed) {
              deepDivedAnimations.push({
                ...detailed,
                trigger: anim.trigger,
                first_pass_hints: anim,
              });
              continue;
            }
          }
        } catch (err) {
          log.warn("Crop deep-dive failed, falling back to full-frame", {
            target: anim.target_element,
            error: String(err),
          });
        }
      }

      // Fallback: use full frames for deep dive with focused prompt
      try {
        const { result: deepResult } = await visionClient.analyzeImages(
          ANIMATION_DEEP_DIVE_PROMPT,
          images.slice(0, 40),
          `Focus EXCLUSIVELY on "${anim.target_element}". Ignore ALL other elements. Only describe this one element's animation. Return JSON only.`
        );
        const jsonMatch = deepResult.match(/\{[\s\S]*\}/);
        if (jsonMatch) {
          const detailed = JSON.parse(jsonMatch[0]);
          deepDivedAnimations.push({
            ...detailed,
            trigger: anim.trigger,
            first_pass_hints: anim,
          });
        } else {
          deepDivedAnimations.push(anim);
        }
      } catch {
        deepDivedAnimations.push(anim);
      }
    }

    return {
      animations: deepDivedAnimations,
      frames_analyzed: images.length,
      source: reference.path,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log.error("reverse_engineer_animation failed", { error: message });
    return makeError("ANIMATION_ANALYSIS_FAILED", message);
  }
}

/**
 * When a specific region is provided, skip the find-animations pass
 * and go directly to deep-dive analysis of that region.
 */
async function analyzeSpecificRegion(
  reference: Reference,
  region: Region,
  element: string | undefined,
  visionClient: VisionClient
) {
  const frameResult = video_to_frames(reference.path, "burst", 5);
  const croppedDir = cropFramesToRegion(frameResult.frames_dir, {
    x: region.x,
    y: region.y,
    width: region.width,
    height: region.height,
  });
  const croppedImages = readFramesAsBase64(croppedDir, 60);

  const focusElement = element || region.element_description || "the specified region";

  const { result: deepResult } = await visionClient.analyzeImages(
    ANIMATION_DEEP_DIVE_PROMPT,
    croppedImages,
    `Focus EXCLUSIVELY on "${focusElement}" (region [${region.x}, ${region.y}, ${region.width}x${region.height}]). This is CROPPED to show ONLY this element. Return JSON only.`
  );

  let detailed = null;
  try {
    const jsonMatch = deepResult.match(/\{[\s\S]*\}/);
    if (jsonMatch) detailed = JSON.parse(jsonMatch[0]);
  } catch {
    // fallback
  }

  return {
    animations: detailed ? [detailed] : [],
    raw_deep_dive: deepResult,
    region,
    frames_analyzed: croppedImages.length,
    source: reference.path,
  };
}
