import { execSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { log } from "../logger.js";
import { video_to_frames, readFramesAsBase64, cropFramesToRegion } from "./video_to_frames.js";
import { VisionClient } from "../vision/client.js";

export interface AnimationDetail {
  target_element: string;
  trigger: "on-load" | "on-scroll" | "on-hover" | "on-click" | "on-viewport-enter" | "continuous" | "unknown";
  properties: {
    opacity: { from: number; to: number } | null;
    scale: { from: number; to: number } | null;
    rotation: { from: number; to: number } | null;
    translate_x: { from: number; to: number; unit: "px" | "%" } | null;
    translate_y: { from: number; to: number; unit: "px" | "%" } | null;
    blur: { from: number; to: number } | null;
    mask: string | null;
    clip_path: string | null;
    transform_origin: string | null;
  };
  timing: {
    duration_ms: number;
    delay_ms: number;
    stagger_ms: number | null;
    stagger_direction: "none" | "forward" | "reverse" | "center-out";
    easing: string;
    easing_bezier: [number, number, number, number] | null;
    spring_tension: number | null;
    spring_friction: number | null;
  };
  sequence: string[];
  attention_purpose: string;
  implementation_suggestion: string;
  confidence: "high" | "medium" | "low";
}

export interface TransitionFrame {
  frame_index_a: number;
  frame_index_b: number;
  transition_type: "fade" | "slide-left" | "slide-right" | "slide-up" | "slide-down" | "zoom-in" | "zoom-out" | "cut" | "complex" | "unknown";
  duration_sec: number;
  confidence: number;
}

export interface MotionAnalysisResult {
  animations: AnimationDetail[];
  transitions: TransitionFrame[];
  has_parallax: boolean;
  has_sticky_elements: boolean;
  has_scroll_triggered: boolean;
  scroll_animations: string[];
  micro_interactions: string[];
  overall_motion_language: string;
  raw_analysis: string;
}

const FIND_ANIMATIONS_PROMPT = `You are a frontend engineer reverse-engineering animations from sequential video frames.

These frames are from a screen recording of a digital product. Your task is to identify EVERY animation occurring.

For each animation you spot, provide:
1. Target element — what is being animated? Be specific (e.g. "hero heading 'Build Faster'", "sign-up button", "card #3 in the features grid", "background gradient")
2. Trigger — on-load? on-scroll? on-hover? on-viewport-enter? continuous loop?
3. Animated properties — opacity? scale? rotation? translation? blur? clip-path? mask? Which properties change?
4. Timing estimate — duration (ms), delay (ms), stagger between items
5. Easing estimate — ease-in-out? ease-out? cubic-bezier? spring? overshoot?
6. Sequence — what order do things animate in? Is there a clear choreography?

Return your analysis as **valid JSON only** with this structure:
{
  "animations": [{
    "target_element": "Hero headline 'Build something amazing'",
    "trigger": "on-load",
    "properties": {"opacity": {"from": 0, "to": 1}, "translate_y": {"from": 30, "to": 0, "unit": "px"}, "scale": null, "rotation": null, "blur": null, "mask": null, "clip_path": null, "transform_origin": "50% 50%"},
    "timing": {"duration_ms": 600, "delay_ms": 200, "stagger_ms": null, "stagger_direction": "none", "easing": "ease-out", "easing_bezier": null, "spring_tension": null, "spring_friction": null},
    "sequence": ["Background fades in (0-400ms)", "Heading slides up + fades (200-800ms)", "Subtitle fades in (600-1000ms)", "CTA button scales in (900-1200ms)"],
    "attention_purpose": "Draw eye to main value proposition first, then supporting text, then action",
    "implementation_suggestion": "CSS animation with opacity + translateY, stagger children via animation-delay",
    "confidence": "high"
  }],
  "has_parallax": false,
  "has_sticky_elements": false,
  "has_scroll_triggered": true,
  "overall_motion_language": "Subtle slide-up + fade, staggered reveal, ~1000ms total sequence"
}`;

const ANIMATION_DEEP_DIVE_PROMPT = `You are a senior frontend engineer reverse-engineering a single animation with surgical precision.

You are given sequential frames showing ONLY a specific element's animation. Ignore everything else in the original design.

Reverse engineer this single animation exhaustively:

1. Target element — exactly what is this element? Full text content if text.
2. Animation type — what mechanism drives this? Is it:
   - per-character? (each letter independently)
   - per-word? (each word independently)
   - per-line? (each line of text)
   - container-based? (whole element as one unit)

3. Transform properties — for each that applies, estimate exact from/to values:
   - Opacity (0→1, 0→0.5, etc.)
   - Scale (0.8→1, 1→1.05, etc.)
   - Rotation (0deg→5deg, etc.)
   - Translate X (in px or %)
   - Translate Y (in px or %)
   - Blur (0px→? or ?→0px)
   - Mask / Clip path
   - Transform origin

4. Timing:
   - Total duration in milliseconds (estimate frame count × frame interval)
   - Delay before start
   - Per-item stagger delay (if per-character/per-word)
   - Stagger direction: left→right? right→left? center-out? random?

5. Easing — be extremely specific:
   - ease, ease-in, ease-out, ease-in-out?
   - If custom cubic-bezier, estimate the four values
   - If spring-like, estimate tension and friction
   - Does it overshoot? By how much? (e.g. scale overshoots to 1.08 then settles at 1.0)

6. Implementation suggestion — write a short code-like description:
   - CSS approach: "animation with @keyframes, opacity + transform, per-character spans with animation-delay"
   - JS approach: "GSAP timeline with stagger, ease: 'back.out(1.7)'"
   - Library hint: "Framer Motion variants with staggerChildren"

Return your analysis as **valid JSON only** with this structure:
{
  "target_element": "Hero heading 'Build something amazing'",
  "animation_type": "per-character",
  "properties": {"opacity": {"from": 0, "to": 1}, "scale": {"from": 0.8, "to": 1}, "rotation": null, "translate_x": null, "translate_y": {"from": 20, "to": 0, "unit": "px"}, "blur": null, "mask": null, "clip_path": null, "transform_origin": "50% 50%"},
  "timing": {"duration_ms": 400, "delay_ms": 100, "stagger_ms": 50, "stagger_direction": "left-to-right", "easing": "cubic-bezier(0.16, 1, 0.3, 1)", "easing_bezier": [0.16, 1, 0.3, 1], "spring_tension": null, "spring_friction": null},
  "sequence": ["Characters slide up from 20px with opacity 0", "Each character staggered by 50ms left to right", "Each character overshoots translateY by about 5px then settles"],
  "attention_purpose": "Creates a polished, premium feel for the hero — each letter arriving feels deliberate",
  "implementation_suggestion": "Split text into <span> per character. Each span: animation: charIn 0.4s cubic-bezier(0.16,1,0.3,1) forwards; animation-delay: calc(var(--char-index) * 50ms). @keyframes charIn { 0% { opacity: 0; transform: translateY(20px) scale(0.8); } 70% { transform: translateY(-5px) scale(1.02); } 100% { opacity: 1; transform: translateY(0) scale(1); } }",
  "confidence": "high"
}`;

export async function analyze_motion_from_video(
  videoPath: string,
  visionClient: VisionClient,
  deepAnalysis: boolean = false
): Promise<MotionAnalysisResult> {
  log.info("Analyzing motion from video", { videoPath, deepAnalysis });

  const frameResult = video_to_frames(videoPath, "animation");
  return analyze_motion_from_frames(frameResult.frames_dir, visionClient, deepAnalysis);
}

export async function analyze_motion_from_frames(
  framesDir: string,
  visionClient: VisionClient,
  deepAnalysis: boolean = false
): Promise<MotionAnalysisResult> {
  log.info("Analyzing motion from frames", { framesDir, deepAnalysis });

  const transitions = detectVideoTransitions(framesDir);
  const images = readFramesAsBase64(framesDir, 60);

  // Pass 1: Find all animations
  let visionResult = "";
  if (images.length > 0) {
    try {
      const { result } = await visionClient.analyzeImages(
        FIND_ANIMATIONS_PROMPT,
        images,
        "Identify every animation and transition occurring in these sequential frames. For each animation, estimate timing, properties, and sequence. Return JSON only."
      );
      visionResult = result;
    } catch (err) {
      log.warn("First-pass motion analysis failed", { error: String(err) });
    }
  }

  let parsed: Partial<MotionAnalysisResult> = {};
  try {
    const jsonMatch = visionResult.match(/\{[\s\S]*\}/);
    if (jsonMatch) parsed = JSON.parse(jsonMatch[0]);
  } catch {
    // use defaults
  }

  let animations: AnimationDetail[] = parsed.animations || [];

  // Pass 2: Deep dive into each animation if requested
  if (deepAnalysis && images.length > 0) {
    animations = await deepDiveAnimations(images, animations, visionClient);
  }

  return {
    animations,
    transitions,
    has_parallax: parsed.has_parallax || false,
    has_sticky_elements: parsed.has_sticky_elements || false,
    has_scroll_triggered: parsed.has_scroll_triggered || false,
    scroll_animations: parsed.scroll_animations || [],
    micro_interactions: parsed.micro_interactions || [],
    overall_motion_language: parsed.overall_motion_language || "See raw analysis",
    raw_analysis: visionResult,
  };
}

async function deepDiveAnimations(
  allImages: string[],
  animations: AnimationDetail[],
  visionClient: VisionClient
): Promise<AnimationDetail[]> {
  const deepened: AnimationDetail[] = [];

  for (let i = 0; i < animations.length && i < 3; i++) {
    const anim = animations[i];
    log.info("Deep-dive analyzing animation", {
      index: i,
      target: anim.target_element,
    });

    try {
      const { result } = await visionClient.analyzeImages(
        ANIMATION_DEEP_DIVE_PROMPT,
        allImages.slice(0, 40),
        `Focus ONLY on the "${anim.target_element}" animation. Ignore all other elements. Describe every animation detail for this element. Return JSON only.`
      );

      const jsonMatch = result.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        const detailed = JSON.parse(jsonMatch[0]);
        deepened.push({
          ...anim,
          target_element: detailed.target_element || anim.target_element,
          properties: detailed.properties || anim.properties,
          timing: detailed.timing || anim.timing,
          sequence: detailed.sequence || anim.sequence,
          implementation_suggestion:
            detailed.implementation_suggestion || anim.implementation_suggestion,
          confidence: detailed.confidence || anim.confidence,
        });
        continue;
      }
    } catch (err) {
      log.warn("Deep-dive failed for animation, keeping first-pass data", {
        target: anim.target_element,
        error: String(err),
      });
    }

    deepened.push(anim);
  }

  return deepened;
}

function detectVideoTransitions(framesDir: string): TransitionFrame[] {
  const files = readdirSync(framesDir)
    .filter((f) => f.endsWith(".png"))
    .sort();

  if (files.length < 2) return [];

  const transitions: TransitionFrame[] = [];

  for (let i = 1; i < files.length; i++) {
    try {
      const result = execSync(
        `ffmpeg -i "${join(framesDir, files[i - 1])}" -i "${join(framesDir, files[i])}" -filter_complex "[0:v][1:v]psnr" -f null - 2>&1 | grep average: | tail -1`,
        { encoding: "utf-8", timeout: 15000 }
      );
      const match = result.match(/average:\s*([\d.]+)/);
      if (match) {
        const psnr = parseFloat(match[1]);
        if (psnr < 30) {
          transitions.push({
            frame_index_a: i - 1,
            frame_index_b: i,
            transition_type: psnr < 15 ? "cut" : "fade",
            duration_sec: 1 / 10,
            confidence: Math.max(0, 1 - psnr / 100),
          });
        }
      }
    } catch {
      // skip
    }
  }

  return transitions;
}
