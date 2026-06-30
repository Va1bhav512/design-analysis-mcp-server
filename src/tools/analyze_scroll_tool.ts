import { existsSync } from "node:fs";
import { extname } from "node:path";
import { log } from "../logger.js";
import { video_to_frames } from "../analyzers/video_to_frames.js";
import { detect_scroll_segments } from "../analyzers/detect_scroll_segments.js";
import { Reference, makeError } from "./types.js";

/**
 * Analyze scroll behavior: detect scroll segments, pixel shifts,
 * sticky/parallax elements. Works with video recordings of scrolling.
 */
export async function analyze_scroll_tool(
  reference: Reference,
  _visionClient?: any
) {
  log.info("analyze_scroll tool called", { reference });

  try {
    if (!existsSync(reference.path)) {
      return makeError("FILE_NOT_FOUND", `File not found: ${reference.path}`);
    }

    const ext = extname(reference.path).toLowerCase();
    const videoExts = [".mp4", ".mov", ".avi", ".webm", ".mkv", ".m4v"];

    if (!videoExts.includes(ext)) {
      return makeError(
        "NOT_A_VIDEO",
        "Scroll analysis requires a video recording of scrolling. Image files are not supported."
      );
    }

    const frameResult = video_to_frames(reference.path, "animation");
    const scrollData = detect_scroll_segments(frameResult.frames_dir);

    return {
      scroll_analysis: {
        ...scrollData,
        total_scroll_distance_estimate_px: scrollData.total_scroll_pixels,
      },
      video_info: {
        duration_sec: frameResult.duration_sec,
        fps: frameResult.source_fps,
        width: frameResult.width,
        height: frameResult.height,
      },
      source: reference.path,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log.error("analyze_scroll tool failed", { error: message });
    return makeError("SCROLL_ANALYSIS_FAILED", message);
  }
}
