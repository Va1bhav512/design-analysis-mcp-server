import { existsSync, readFileSync } from "node:fs";
import { extname } from "node:path";
import { log } from "../logger.js";
import { VisionClient } from "../vision/client.js";
import {
  video_to_frames,
  readFramesAsBase64,
} from "../analyzers/video_to_frames.js";
import { detect_scroll_segments } from "../analyzers/detect_scroll_segments.js";
import { analyze_layout } from "../analyzers/analyze_layout.js";
import { analyze_typography } from "../analyzers/analyze_typography.js";
import { analyze_motion_from_frames } from "../analyzers/analyze_motion.js";
import { Reference, makeError } from "./types.js";

/**
 * Orchestrator tool: calls all layer-specific analyzers and aggregates results.
 *
 * Internally delegates to:
 *   - Layer 1: analyze_layout  (grid, spacing, composition, hierarchy)
 *   - Layer 2: analyze_typography (fonts, scale, text animations)
 *   - Layer 3: analyze_scroll (scroll segments, pixel shifts)
 *   - Layer 4: analyze_motion (transitions, per-animation details)
 *
 * For finer-grained analysis, use the individual tools:
 *   analyze_layout, analyze_typography, analyze_scroll, reverse_engineer_animation
 */
export async function analyze_design(
  reference: Reference,
  visionClient: VisionClient
) {
  log.info("analyze_design (orchestrator) called", { reference });

  try {
    const resolvedPath = reference.path;

    if (!existsSync(resolvedPath)) {
      return makeError(
        "FILE_NOT_FOUND",
        `File not found: ${resolvedPath}.`
      );
    }

    let framesDir: string | null = null;
    let images: string[] = [];
    let isVideo = false;

    const ext = extname(resolvedPath).toLowerCase();
    const videoExts = [".mp4", ".mov", ".avi", ".webm", ".mkv", ".m4v"];

    if (videoExts.includes(ext)) {
      isVideo = true;
      log.info("Input is video, extracting frames (standard + animation)", {
        path: resolvedPath,
      });

      // Standard frames for layout/typography
      const standardFrames = video_to_frames(resolvedPath, "standard");
      framesDir = standardFrames.frames_dir;
      images = readFramesAsBase64(framesDir, 20);

      if (standardFrames.frame_count === 0) {
        return makeError(
          "NO_FRAMES_EXTRACTED",
          `No frames could be extracted from video: ${resolvedPath}.`
        );
      }
    } else if (reference.type === "directory" || !ext) {
      return makeError(
        "UNSUPPORTED_TYPE",
        "analyze_design does not support directory input. Use individual tools for targeted analysis."
      );
    } else {
      log.info("Input is image, reading directly", { path: resolvedPath });
      const data = readFileSync(resolvedPath);
      images = [data.toString("base64")];
    }

    if (images.length === 0) {
      return makeError(
        "NO_IMAGES",
        "No images could be read from the input."
      );
    }

    // ── Layer 1: Layout (grid, spacing, composition, hierarchy) ──
    log.info("Layer 1: Analyzing layout");
    const layoutAnalysis = await analyze_layout(images, visionClient);

    // ── Layer 2: Typography (fonts, scale, text animations) ──
    log.info("Layer 2: Analyzing typography");
    const typographyAnalysis = await analyze_typography(images, visionClient);

    // ── Layer 3 & 4: Scroll + Motion (video only) ──
    let scrollSegments = null;
    let motionAnalysis = null;

    if (isVideo && framesDir) {
      // Layer 3: Scroll detection
      log.info("Layer 3: Detecting scroll segments");
      try {
        scrollSegments = detect_scroll_segments(framesDir);
      } catch (err) {
        log.warn("Scroll detection failed, skipping", { error: String(err) });
      }

      // Layer 4: Motion (uses animation frames for better temporal resolution)
      log.info("Layer 4: Analyzing motion");
      try {
        const animFrames = video_to_frames(resolvedPath, "animation");
        motionAnalysis = await analyze_motion_from_frames(
          animFrames.frames_dir,
          visionClient,
          false
        );
      } catch (err) {
        log.warn("Motion analysis failed, skipping", { error: String(err) });
      }
    }

    return {
      layer_1_layout: layoutAnalysis,
      layer_2_typography: typographyAnalysis,
      layer_3_scroll: scrollSegments,
      layer_4_motion: motionAnalysis,
      source: resolvedPath,
      is_video: isVideo,
      recommendation:
        isVideo
          ? "For deeper animation analysis, use reverse_engineer_animation with the same video. For component-level detail, use reverse_engineer_component."
          : "For animation analysis, a video recording is needed. Consider recording the design as a video.",
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log.error("analyze_design orchestrator failed", { error: message });
    return makeError("ANALYSIS_FAILED", message, {
      reference: reference.path,
    });
  }
}
