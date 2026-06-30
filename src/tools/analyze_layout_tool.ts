import { existsSync, readFileSync } from "node:fs";
import { extname } from "node:path";
import { log } from "../logger.js";
import { VisionClient } from "../vision/client.js";
import { video_to_frames, readFramesAsBase64 } from "../analyzers/video_to_frames.js";
import { analyze_layout } from "../analyzers/analyze_layout.js";
import { Reference, makeError } from "./types.js";

/**
 * Layer 1: Analyze ONLY layout, spacing, composition, hierarchy.
 * Ignores animation, colors, typography.
 */
export async function analyze_layout_tool(
  reference: Reference,
  visionClient: VisionClient
) {
  log.info("analyze_layout tool called", { reference });

  try {
    if (!existsSync(reference.path)) {
      return makeError("FILE_NOT_FOUND", `File not found: ${reference.path}`);
    }

    const ext = extname(reference.path).toLowerCase();
    const videoExts = [".mp4", ".mov", ".avi", ".webm", ".mkv", ".m4v"];
    let images: string[];

    if (videoExts.includes(ext)) {
      const frameResult = video_to_frames(reference.path, "standard");
      images = readFramesAsBase64(frameResult.frames_dir, 5);
    } else {
      const data = readFileSync(reference.path);
      images = [data.toString("base64")];
    }

    if (images.length === 0) {
      return makeError("NO_IMAGES", "No images could be read from the input.");
    }

    const layout = await analyze_layout(images, visionClient);

    return {
      layout,
      source: reference.path,
      note: "This analysis ignores animation, colors, and typography details. Focus is purely on grid, spacing, composition, and hierarchy.",
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log.error("analyze_layout tool failed", { error: message });
    return makeError("ANALYSIS_FAILED", message);
  }
}
