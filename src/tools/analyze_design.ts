import { existsSync, readFileSync } from "node:fs";
import { extname } from "node:path";
import { log } from "../logger.js";
import { VisionClient } from "../vision/client.js";
import { video_to_frames, readFramesAsBase64 } from "../analyzers/video_to_frames.js";
import { detect_scroll_segments } from "../analyzers/detect_scroll_segments.js";
import { analyze_layout } from "../analyzers/analyze_layout.js";
import { analyze_typography } from "../analyzers/analyze_typography.js";
import { analyze_motion_from_frames } from "../analyzers/analyze_motion.js";
import { design_uniqueness } from "./design_uniqueness.js";
import { writeAnalysisFiles } from "./analysis_writer.js";
import { Reference, makeError } from "./types.js";

/**
 * Full design analysis orchestrator.
 * 1. Extract frames
 * 2. Run all layer-specific analyzers
 * 3. Run design_uniqueness (30-second test)
 * 4. Write results to analysis/*.md files
 * 5. Return summary + file paths
 */
export async function analyze_design(
  reference: Reference,
  visionClient: VisionClient
) {
  log.info("analyze_design (orchestrator) called", { reference });

  try {
    if (!existsSync(reference.path)) {
      return makeError("FILE_NOT_FOUND", `File not found: ${reference.path}.`);
    }

    const ext = extname(reference.path).toLowerCase();
    const videoExts = [".mp4", ".mov", ".avi", ".webm", ".mkv", ".m4v"];
    const isVideo = videoExts.includes(ext);

    let framesDir: string | null = null;
    let images: string[] = [];
    let animImages: string[] = [];

    if (isVideo) {
      const standardFrames = video_to_frames(reference.path, "standard");
      framesDir = standardFrames.frames_dir;
      images = readFramesAsBase64(framesDir, 10);

      const animFrames = video_to_frames(reference.path, "animation");
      animImages = readFramesAsBase64(animFrames.frames_dir, 40);
    } else {
      const data = readFileSync(reference.path);
      images = [data.toString("base64")];
      animImages = images;
    }

    if (images.length === 0) {
      return makeError("NO_IMAGES", "No images could be read.");
    }

    const sourceName = reference.name || extname(reference.path)
      ? reference.path.split("/").pop() || "design"
      : "design";

    // Layer 1: Layout
    log.info("Layer 1: Analyzing layout");
    const layout = await analyze_layout(images, visionClient);

    // Layer 2: Typography
    log.info("Layer 2: Analyzing typography");
    const typography = await analyze_typography(animImages, visionClient);

    // Layer 3: Scroll (video only)
    let scroll = null;
    if (isVideo && framesDir) {
      try {
        scroll = detect_scroll_segments(framesDir);
      } catch {
        // non-critical
      }
    }

    // Layer 4: Motion (video only)
    let motion = null;
    if (isVideo && animImages.length > 0) {
      try {
        const animFrames = video_to_frames(reference.path, "animation");
        motion = await analyze_motion_from_frames(
          animFrames.frames_dir,
          visionClient
        );
      } catch (err) {
        log.warn("Motion analysis failed", { error: String(err) });
      }
    }

    // Design uniqueness (30-second test)
    log.info("Running design uniqueness analysis");
    let uniqueness = null;
    try {
      uniqueness = await design_uniqueness(reference, visionClient);
    } catch (err) {
      log.warn("Design uniqueness analysis failed", { error: String(err) });
    }

    // Write files
    log.info("Writing analysis files");
    const fileOutput = writeAnalysisFiles(sourceName, {
      layout: layout as unknown as Record<string, unknown>,
      typography: typography as unknown as Record<string, unknown>,
      motion: motion as unknown as Record<string, unknown>,
      scroll: scroll as unknown as Record<string, unknown>,
      uniqueness: uniqueness as unknown as Record<string, unknown>,
    });

    return {
      summary: fileOutput.files["summary.md"]
        ? `Analysis written to ${fileOutput.output_dir}/`
        : "Analysis complete",
      files: fileOutput.files,
      data: {
        layout,
        typography,
        scroll,
        motion,
        uniqueness,
      },
      source: reference.path,
      recommendation:
        "For focused analysis, use individual tools: analyze_layout, analyze_typography, analyze_scroll, reverse_engineer_animation, or design_uniqueness.",
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log.error("analyze_design orchestrator failed", { error: message });
    return makeError("ANALYSIS_FAILED", message, {
      reference: reference.path,
    });
  }
}
