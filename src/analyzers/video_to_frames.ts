import { execSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { getConfig } from "../config.js";
import { log } from "../logger.js";

export interface FrameResult {
  frames_dir: string;
  frame_count: number;
  duration_sec: number;
  source_fps: number;
  width: number;
  height: number;
}

export type ExtractionMode = "standard" | "animation" | "burst";

/**
 * Extract frames from a video.
 *
 * Modes:
 * - standard: ~1 fps, good for layout / typography analysis (configurable via frame_interval_sec)
 * - animation: 10 fps, good for general motion / transition analysis
 * - burst: 15 fps limited to first `burstDuration` seconds, best for capturing fast discrete animations
 */
export function video_to_frames(
  videoPath: string,
  mode: ExtractionMode = "standard",
  burstDuration: number = 3
): FrameResult {
  log.info("Extracting frames from video", { videoPath, mode });

  if (!existsSync(videoPath)) {
    throw new Error(`Video file not found: ${videoPath}`);
  }

  const config = getConfig();
  const outputDir = resolve(config.frames_dir);
  const videoName = extname(videoPath)
    ? videoPath.split("/").pop()?.replace(extname(videoPath), "") || "video"
    : "video";
  const sessionDir = join(outputDir, `${videoName}_${mode}_${Date.now()}`);

  if (!existsSync(outputDir)) mkdirSync(outputDir, { recursive: true });
  if (!existsSync(sessionDir)) mkdirSync(sessionDir, { recursive: true });

  const framePattern = join(sessionDir, "frame_%04d.png");

  // Probe
  try {
    execSync(`ffprobe -v error -show_entries format=duration -of csv=p=0 "${videoPath}"`, {
      timeout: 30000,
    });
  } catch {
    throw new Error(`Cannot probe video file: ${videoPath}. Is ffprobe installed?`);
  }

  const durationStr = execSync(
    `ffprobe -v error -show_entries format=duration -of csv=p=0 "${videoPath}"`,
    { encoding: "utf-8", timeout: 30000 }
  ).trim();
  const durationSec = parseFloat(durationStr) || 0;

  const fpsStr = execSync(
    `ffprobe -v error -select_streams v:0 -show_entries stream=r_frame_rate -of csv=p=0 "${videoPath}"`,
    { encoding: "utf-8", timeout: 30000 }
  ).trim();
  const [num, den] = fpsStr.split("/").map(Number);
  const sourceFps = den && den > 0 ? num / den : 30;

  const resolutionStr = execSync(
    `ffprobe -v error -select_streams v:0 -show_entries stream=width,height -of csv=p=0 "${videoPath}"`,
    { encoding: "utf-8", timeout: 30000 }
  ).trim();
  const [widthStr, heightStr] = resolutionStr.split(",");
  const width = parseInt(widthStr) || 0;
  const height = parseInt(heightStr) || 0;

  // Determine extraction rate
  const maxFrames = config.analysis.max_frames_per_video;
  let extractionFps: number;

  switch (mode) {
    case "animation":
      extractionFps = 10;
      break;
    case "burst":
      // High fps but only over a short window
      extractionFps = 15;
      break;
    case "standard":
    default: {
      const interval = config.ffmpeg.frame_interval_sec;
      extractionFps = interval > 0 ? 1 / interval : 1;
      break;
    }
  }

  // For burst mode, only process first `burstDuration` seconds
  const effectiveDuration =
    mode === "burst" ? Math.min(burstDuration, durationSec) : durationSec;

  let frameCount = Math.min(Math.ceil(effectiveDuration * extractionFps), maxFrames);
  if (frameCount < 2) frameCount = 2;

  const actualFps = frameCount / Math.max(effectiveDuration, 1);

  log.info("Running ffmpeg to extract frames", {
    videoPath,
    mode,
    extractionFps: actualFps.toFixed(2),
    frameCount,
    effectiveDuration,
    outputDir: sessionDir,
  });

  const ffmpegInput = mode === "burst"
    ? `-i "${videoPath}" -t ${burstDuration}`
    : `-i "${videoPath}"`;

  execSync(
    `ffmpeg ${ffmpegInput} -vf "fps=${actualFps}" -q:v ${config.ffmpeg.frame_quality} -frame_pts 1 "${framePattern}" -y`,
    { stdio: "pipe", timeout: 300000 }
  );

  const files = readdirSync(sessionDir)
    .filter((f) => f.endsWith(".png"))
    .sort();

  log.info("Frame extraction complete", {
    frameCount: files.length,
    mode,
    outputDir: sessionDir,
  });

  return {
    frames_dir: sessionDir,
    frame_count: files.length,
    duration_sec: effectiveDuration,
    source_fps: sourceFps,
    width,
    height,
  };
}

export function readFramesAsBase64(
  framesDir: string,
  maxFrames: number = 50
): string[] {
  if (!existsSync(framesDir)) {
    throw new Error(`Frames directory not found: ${framesDir}`);
  }

  const files = readdirSync(framesDir)
    .filter((f) => f.endsWith(".png"))
    .sort()
    .slice(0, maxFrames);

  return files.map((f) => {
    const data = readFileSync(join(framesDir, f));
    return data.toString("base64");
  });
}

/**
 * Crop a region of interest from every frame in a directory.
 * Uses ffmpeg to crop: crop=w:h:x:y
 */
export function cropFramesToRegion(
  framesDir: string,
  region: { x: number; y: number; width: number; height: number }
): string {
  const cropDir = join(framesDir, "cropped");
  if (!existsSync(cropDir)) mkdirSync(cropDir, { recursive: true });

  const files = readdirSync(framesDir)
    .filter((f) => f.endsWith(".png"))
    .sort();

  if (files.length === 0) throw new Error("No frames to crop");

  const inputPattern = join(framesDir, "frame_%04d.png");
  const outputPattern = join(cropDir, "crop_%04d.png");

  execSync(
    `ffmpeg -i "${inputPattern}" -vf "crop=${region.width}:${region.height}:${region.x}:${region.y}" "${outputPattern}" -y`,
    { stdio: "pipe", timeout: 60000 }
  );

  log.info("Cropped frames to region", {
    region,
    frameCount: files.length,
    cropDir,
  });

  return cropDir;
}
