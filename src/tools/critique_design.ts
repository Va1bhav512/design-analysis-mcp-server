import { existsSync, readFileSync } from "node:fs";
import { extname } from "node:path";
import { log } from "../logger.js";
import { VisionClient } from "../vision/client.js";
import {
  video_to_frames,
  readFramesAsBase64,
} from "../analyzers/video_to_frames.js";
import { Reference, makeError } from "./types.js";

const CRITIQUE_SYSTEM_PROMPT = `You are a senior frontend engineer and design critic reviewing a design from an implementation perspective.

Your review should help another engineer decide what to keep, fix, or change. Be specific and actionable.

Analyze:
1. Layout effectiveness — does the spacing make sense? Is the hierarchy clear? Any alignment inconsistencies?
2. Typography — is the scale logical? Are weights used meaningfully? Any readability concerns?
3. Color usage — is contrast sufficient? Are colors used consistently? Any accessibility issues?
4. Component design — are interactive elements obvious? Are touch targets large enough? Do states exist?
5. Animation / motion — does motion serve a purpose or is it decorative? Are durations appropriate? Any motion sickness concerns?
6. Accessibility — color contrast, font sizes, focus indicators, semantic structure
7. Implementation complexity — what parts would be easy to build? What parts need careful engineering?

Return your analysis as **valid JSON only** with this structure:
{
  "overall_rating": "poor / fair / good / excellent",
  "strengths": ["Clear visual hierarchy with consistent 8px spacing grid", "Excellent use of typographic scale"],
  "weaknesses": ["CTA button lacks hover state differentiation", "Hero text animation may cause motion sensitivity"],
  "accessibility_issues": ["Gray text on light gray (#999 on #eee) fails WCAG AA contrast", "No visible focus indicators"],
  "usability_issues": ["Card click target too small — entire card should be clickable", "Form lacks inline validation feedback"],
  "implementation_notes": ["Slot-machine text animation requires splitting text into character spans — non-trivial", "Parallax scroll needs will-change: transform for performance"],
  "actionable_improvements": [{"issue": "Low contrast caption text", "suggestion": "Change caption color from #999 to #666 (4.5:1 contrast ratio)"}],
  "summary_critique": "Overall high-quality design with a few accessibility gaps. The hero animation is the most complex implementation challenge."
}`;

export async function critique_design(
  reference: Reference,
  visionClient: VisionClient
) {
  log.info("critique_design called", { reference });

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

    const { result: critiqueText } = await visionClient.analyzeImages(
      CRITIQUE_SYSTEM_PROMPT,
      images,
      "Review this design from an engineering implementation perspective. Focus on actionable feedback. Return JSON only."
    );

    let critique: Record<string, unknown> = {};
    try {
      const jsonMatch = critiqueText.match(/\{[\s\S]*\}/);
      if (jsonMatch) critique = JSON.parse(jsonMatch[0]);
    } catch {
      critique = { raw_critique: critiqueText };
    }

    return {
      critique,
      source: reference.path,
      raw_critique_text: critiqueText,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log.error("critique_design failed", { error: message });
    return makeError("CRITIQUE_FAILED", message, {
      reference: reference.path,
    });
  }
}
