import { existsSync, readFileSync } from "node:fs";
import { extname } from "node:path";
import { log } from "../logger.js";
import { VisionClient } from "../vision/client.js";
import { video_to_frames, readFramesAsBase64 } from "../analyzers/video_to_frames.js";
import { Reference, makeError } from "./types.js";

const UNIQUENESS_PROMPT = `You are analyzing the INTERACTION PHILOSOPHY of a design from video frames.

This is NOT a layout analysis. This is NOT a color analysis. This is NOT a typography analysis.

Your ONLY job: identify what makes this design feel distinctive.

MENTAL MODEL:
Imagine a designer watches this page/interaction for 30 seconds.
Three days later, what 5 ideas do they still remember?

That's what you're identifying.

RULES:
1. Focus on techniques, not technologies. "Mechanical rolling headline" not "CSS animation with translateY."
2. Describe the FEELING and PRINCIPLE, not the implementation.
3. If it reminds you of another design system or brand, name it (e.g., "feels like Stripe's documentation — architectural, precise")
4. Distinguish between:
   - DIFFICULT to implement but impactful (worth the effort)
   - EASY to implement and impactful (low-hanging fruit)
   - NOVEL techniques that are genuinely unusual

STRUCTURE YOUR RESPONSE:

1. FIRST IMPRESSION (30-second test):
   What would a designer remember after 30 seconds? List 3-5 things.

2. THE SINGLE MOST RECOGNIZABLE ANIMATION/INTERACTION:
   What is the hero moment of this design?
   Why does it work?
   If you removed it, what would the design lose?

3. INTERACTION PHILOSOPHY:
   What principles govern the motion/interaction language?
   - Architectural vs decorative?
   - Mechanical vs organic?
   - Restrained vs exuberant?
   - Reactive vs choreographed?

4. TOP 10 IDEAS WORTH BORROWING:
   For each idea:
   - What it is (descriptive, not technical)
   - Why it's effective
   - How to recreate the FEELING without copying

5. THINGS TO AVOID COPYING:
   What is too specific to this design to port to another?

6. DESIGN FAMILY / INFLUENCES:
   What design language does this feel related to?

Return **valid JSON only**:
{
  "thirty_second_test": ["The headline characters tumble into place like a mechanical counter — this is the first thing anyone notices", "The layout feels modular and reconfigurable, not fixed — sections transform as you scroll", "Motion feels architectural, not decorative — elements move like physical objects with weight"],
  "most_recognizable_element": {
    "element": "Hero headline slot-machine animation",
    "why_it_works": "The per-character mechanical tumble is unexpected for a landing page. It signals that every detail is crafted. It's memorable because most hero animations are simple fades or slides — this feels engineered.",
    "what_would_be_lost_without_it": "The page would feel standard. The mechanical character animation is the single strongest brand signal."
  },
  "interaction_philosophy": {
    "principles": ["Motion is architectural — elements have weight and obey physical rules", "Choreographed sequences guide attention in a fixed order", "Layout is fluid and reconfigurable rather than fixed"],
    "motion_feel": "mechanical and deliberate",
    "comparison": "Feels inspired by Stripe's documentation meets Apple's product pages — precise, architectural, with mechanical micro-moments"
  },
  "ideas_worth_borrowing": [
    {"idea": "Mechanical per-character text reveal", "why_effective": "Creates immediate sense of craftsmanship and attention to detail", "recreate_feeling": "Use a staggered text reveal with overshoot — even a simple slide-up with per-word stagger and spring easing evokes similar care"},
    {"idea": "Modular reconfigurable layout", "why_effective": "Keeps user engaged as the page evolves rather than staying static", "recreate_feeling": "Use CSS Grid with changing column counts at scroll sections, or a Canvas-based layout that morphs"}
  ],
  "things_to_avoid_copying": ["The specific character tumble timing (40ms stagger at 12 characters) is too unique", "The exact grid proportions are distinct to this brand"],
  "design_influences": ["Stripe (architectural motion)", "Apple (precision and polish)", "Awwwards-winning portfolio sites (experimental typography)"],
  "confidence_summary": {"thirty_second_test": 0.9, "most_recognizable": 0.85, "interaction_philosophy": 0.8, "ideas": 0.7, "influences": 0.5}
}`;

export async function design_uniqueness(
  reference: Reference,
  visionClient: VisionClient
) {
  log.info("design_uniqueness called", { reference });

  try {
    if (!existsSync(reference.path)) {
      return makeError("FILE_NOT_FOUND", `File not found: ${reference.path}.`);
    }

    const ext = extname(reference.path).toLowerCase();
    const videoExts = [".mp4", ".mov", ".avi", ".webm", ".mkv", ".m4v"];
    let images: string[] = [];

    if (videoExts.includes(ext)) {
      const frameResult = video_to_frames(reference.path, "animation");
      images = readFramesAsBase64(frameResult.frames_dir, 40);
    } else {
      const data = readFileSync(reference.path);
      images = [data.toString("base64")];
    }

    if (images.length === 0) {
      return makeError("NO_IMAGES", "No images could be read from the input.");
    }

    const { result } = await visionClient.analyzeImages(
      UNIQUENESS_PROMPT,
      images,
      "Ignore layout, colors, and typography specifics. Focus ONLY on what interaction techniques are distinctive and memorable. If a designer watched this for 30 seconds, what would they remember 3 days later? Return JSON only."
    );

    let uniqueness: Record<string, unknown> = {};
    try {
      const jsonMatch = result.match(/\{[\s\S]*\}/);
      if (jsonMatch) uniqueness = JSON.parse(jsonMatch[0]);
    } catch {
      uniqueness = { raw_analysis: result };
    }

    return {
      design_uniqueness: uniqueness,
      source: reference.path,
      raw_analysis: result,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log.error("design_uniqueness failed", { error: message });
    return makeError("UNIQUENESS_ANALYSIS_FAILED", message);
  }
}
