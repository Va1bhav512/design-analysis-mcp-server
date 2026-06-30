import { existsSync, readFileSync } from "node:fs";
import { extname } from "node:path";
import { log } from "../logger.js";
import { VisionClient } from "../vision/client.js";
import { video_to_frames, readFramesAsBase64 } from "../analyzers/video_to_frames.js";
import { analyze_typography } from "../analyzers/analyze_typography.js";
import { Reference, makeError } from "./types.js";

/**
 * Layer 2: Analyze ONLY typography, including text animations.
 * Ignores layout, colors, composition.
 */
export async function analyze_typography_tool(
  reference: Reference,
  visionClient: VisionClient
) {
  log.info("analyze_typography tool called", { reference });

  try {
    if (!existsSync(reference.path)) {
      return makeError("FILE_NOT_FOUND", `File not found: ${reference.path}`);
    }

    const ext = extname(reference.path).toLowerCase();
    const videoExts = [".mp4", ".mov", ".avi", ".webm", ".mkv", ".m4v"];
    let images: string[];

    if (videoExts.includes(ext)) {
      // Use animation mode so we capture enough frames to see text animations
      const frameResult = video_to_frames(reference.path, "animation");
      images = readFramesAsBase64(frameResult.frames_dir, 50);
    } else {
      const data = readFileSync(reference.path);
      images = [data.toString("base64")];
    }

    if (images.length === 0) {
      return makeError("NO_IMAGES", "No images could be read from the input.");
    }

    const typography = await analyze_typography(images, visionClient);

    return {
      typography,
      source: reference.path,
      frame_count: images.length,
      note: "This analysis ignores layout, colors, and composition. Focus is purely on fonts, type scale, hierarchy, and text animations.",
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log.error("analyze_typography tool failed", { error: message });
    return makeError("ANALYSIS_FAILED", message);
  }
}
