import { execSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { log } from "../logger.js";
import { readFramesAsBase64 } from "./video_to_frames.js";
import { VisionClient } from "../vision/client.js";

export interface AnimatedProperty {
  property: string;
  observed_direction: string;
  confidence: number;
  alternative_explanations: string[];
}

export interface AnimationDetail {
  target_element: string;
  trigger: string;
  visual_effect_description: string;
  mechanism_hypothesis: string;
  mechanism_confidence: number;
  alternative_mechanisms: string[];
  observed_properties: AnimatedProperty[];
  timing: {
    duration_ms: number;
    duration_confidence: number;
    delay_ms: number | null;
    stagger_ms: number | null;
    stagger_direction: string | null;
    easing_feel: string;
    easing_hypothesis: string;
    easing_confidence: number;
  };
  sequence_description: string[];
  purpose: string;
  implementation_suggestions: string[];
}

export interface TransitionFrame {
  frame_a: number;
  frame_b: number;
  transition_type: string;
}

export interface MotionAnalysisResult {
  motion_principles: string[];
  animations: AnimationDetail[];
  transitions: TransitionFrame[];
  interaction_philosophy: string;
  most_memorable_animation: string | null;
  raw_analysis: string;
}

const FIND_ANIMATIONS_PROMPT = `You are reverse-engineering animations from sequential video frames (~10 fps).

CRITICAL RULES:
1. Describe what you actually SEE, not what you assume is happening under the hood.
2. For every observation, distinguish between:
   - HIGH CONFIDENCE: visible movement direction, opacity change, element appearing/disappearing
   - LOW CONFIDENCE: exact pixel values, specific CSS properties, exact easing curves
3. Always list alternative mechanisms when uncertain.

PHASE 1 — Identify every animation happening:
For each animated element:
a) What does it LOOK like? (descriptive: "slides up from below", "tumbles into position", "fades in with blur")
b) What triggers it? (page load? scroll? hover? continuous loop?)
c) Estimated timing from frame count (at 10fps, 5 frames ≈ 500ms)
d) Sequence order — what animates first? second? third?
e) Stagger — do multiple items animate in sequence? What's the direction?

PHASE 2 — For each animation, hypothesize the mechanism:
- "Looks like translateY (vertical slide) — confidence: 0.8"
- "Could also be clip-path reveal — confidence: 0.3"
- "Alternatively could be scale + opacity — confidence: 0.2"
List alternatives whenever uncertain.

PHASE 3 — Interaction philosophy (high-level):
- Is the motion architectural or decorative?
- Does motion serve a purpose (guiding attention, providing feedback) or is it purely aesthetic?
- What is the overall motion language? (playful, premium, minimal, chaotic, mechanical, organic?)

Return **valid JSON only** with this structure:
{
  "motion_principles": ["Architectural motion — elements feel like physical objects", "Staggered reveals guide reading order", "Motion is restrained, used only for emphasis"],
  "animations": [{
    "target_element": "Hero headline 'Build something amazing'",
    "trigger": "on-load",
    "visual_effect_description": "Text characters appear one by one, each tumbling vertically into place from above. Each character settles with a small bounce. The effect reads like a slot machine or mechanical counter.",
    "mechanism_hypothesis": "Per-character vertical translateY with overshoot, staggered left-to-right by ~50ms per character",
    "mechanism_confidence": 0.75,
    "alternative_mechanisms": ["Vertical clip-reveal with per-character overflow:hidden containers (confidence: 0.2)", "Mask animation revealing characters (confidence: 0.15)", "Individual character keyframe animations (confidence: 0.7)"],
    "observed_properties": [{"property": "translateY", "observed_direction": "from above to final position, overshoots then settles", "confidence": 0.7, "alternative_explanations": ["clip-path vertical reveal (0.2)", "scale transform (0.1)"]}, {"property": "opacity", "observed_direction": "goes from semi-transparent to fully opaque", "confidence": 0.85, "alternative_explanations": []}],
    "timing": {"duration_ms": 400, "duration_confidence": 0.65, "delay_ms": 200, "stagger_ms": 50, "stagger_direction": "left-to-right", "easing_feel": "bouncy, overshoots then settles", "easing_hypothesis": "cubic-bezier with overshoot, or spring animation", "easing_confidence": 0.4},
    "sequence_description": ["Background loads first", "Headline characters animate in sequence (200ms + 50ms per char)", ~800ms total for 12 characters", "Subtitle fades in after headline completes"],
    "purpose": "Creates a premium, mechanical feel. Each letter arriving deliberately signals craftsmanship.",
    "implementation_suggestions": ["Split heading into per-character <span> elements", "CSS animation per character with animation-delay: calc(var(--char-index) * 50ms)", "Use translateY(20px) with overshoot to translateY(-3px) at 60%, then translateY(0) at 100%", "Alternative: Framer Motion variants with staggerChildren"]
  }],
  "transitions": [{"frame_a": 0, "frame_b": 5, "transition_type": "scene change (likely cut)"}],
  "interaction_philosophy": "The animation language is mechanical and deliberate — elements feel engineered rather than decorative. Motion guides attention in a fixed sequence rather than reacting to user input.",
  "most_memorable_animation": "The slot-machine hero headline. This is the single most distinctive animation — everything else is standard fade/slide.",
  "raw_analysis": "..."
}`;

export async function analyze_motion_from_frames(
  framesDir: string,
  visionClient: VisionClient,
  deepAnalysis: boolean = false
): Promise<MotionAnalysisResult> {
  log.info("Analyzing motion from frames", { framesDir, deepAnalysis });

  const transitions = detectSceneTransitions(framesDir);
  const images = readFramesAsBase64(framesDir, 60);

  let visionResult = "";
  if (images.length > 0) {
    try {
      const { result } = await visionClient.analyzeImages(
        FIND_ANIMATIONS_PROMPT,
        images,
        "Reverse-engineer every animation. Describe visual effects FIRST (what you see), then hypothesize mechanisms with confidence scores. Always list alternatives. Return JSON only."
      );
      visionResult = result;
    } catch (err) {
      log.warn("Motion analysis vision call failed", { error: String(err) });
    }
  }

  return parseMotionResponse(visionResult, transitions);
}

function detectSceneTransitions(framesDir: string): TransitionFrame[] {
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
            frame_a: i - 1,
            frame_b: i,
            transition_type: psnr < 15 ? "cut" : "fade",
          });
        }
      }
    } catch {
      // skip
    }
  }

  return transitions;
}

function parseMotionResponse(
  raw: string,
  transitions: TransitionFrame[]
): MotionAnalysisResult {
  let parsed: Partial<MotionAnalysisResult> = {};

  try {
    const jsonMatch = raw.match(/\{[\s\S]*\}/);
    if (jsonMatch) parsed = JSON.parse(jsonMatch[0]);
  } catch {
    // use defaults
  }

  return {
    motion_principles: parsed.motion_principles || [],
    animations: parsed.animations || [],
    transitions,
    interaction_philosophy:
      parsed.interaction_philosophy || "See raw analysis",
    most_memorable_animation: parsed.most_memorable_animation || null,
    raw_analysis: raw,
  };
}
