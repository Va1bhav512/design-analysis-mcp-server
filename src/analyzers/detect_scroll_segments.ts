import { execSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { getConfig } from "../config.js";
import { log } from "../logger.js";

export interface ScrollSegment {
  start_frame: number;
  end_frame: number;
  confidence: number;
  direction: "down" | "up" | "static";
  pixel_shift: number;
}

export interface ScrollDetectionResult {
  segments: ScrollSegment[];
  total_frames: number;
  total_scroll_pixels: number;
  has_scrollable_content: boolean;
}

export function detect_scroll_segments(
  framesDir: string,
  windowSize?: number
): ScrollDetectionResult {
  log.info("Detecting scroll segments", { framesDir });

  if (!existsSync(framesDir)) {
    throw new Error(`Frames directory not found: ${framesDir}`);
  }

  const config = getConfig();
  const window = windowSize || config.analysis.scroll_detection_window;

  const files = readdirSync(framesDir)
    .filter((f) => f.endsWith(".png"))
    .sort();

  if (files.length < 2) {
    return {
      segments: [],
      total_frames: files.length,
      total_scroll_pixels: 0,
      has_scrollable_content: false,
    };
  }

  const segments: ScrollSegment[] = [];
  let totalScrollPixels = 0;
  let currentSegment: ScrollSegment | null = null;

  for (let i = 1; i < files.length; i++) {
    const prevPath = join(framesDir, files[i - 1]);
    const currPath = join(framesDir, files[i]);

    const shift = measurePixelShift(prevPath, currPath);
    totalScrollPixels += Math.abs(shift);

    const direction: "down" | "up" | "static" =
      shift > 3 ? "down" : shift < -3 ? "up" : "static";
    const confidence = Math.min(Math.abs(shift) / 100, 1.0);

    if (direction !== "static" && confidence > 0.05) {
      if (
        currentSegment &&
        currentSegment.direction === direction &&
        i - currentSegment.end_frame <= window
      ) {
        currentSegment.end_frame = i;
        currentSegment.pixel_shift += Math.abs(shift);
        currentSegment.confidence = Math.min(
          currentSegment.confidence + 0.05,
          1.0
        );
      } else {
        if (currentSegment) segments.push(currentSegment);
        currentSegment = {
          start_frame: i - 1,
          end_frame: i,
          confidence,
          direction,
          pixel_shift: Math.abs(shift),
        };
      }
    } else {
      if (currentSegment) {
        segments.push(currentSegment);
        currentSegment = null;
      }
    }
  }

  if (currentSegment) segments.push(currentSegment);

  return {
    segments,
    total_frames: files.length,
    total_scroll_pixels: totalScrollPixels,
    has_scrollable_content: segments.length > 0,
  };
}

function measurePixelShift(frameA: string, frameB: string): number {
  try {
    const result = execSync(
      `ffmpeg -i "${frameA}" -i "${frameB}" -filter_complex "[0:v][1:v]psnr" -f null - 2>&1 | grep average: | tail -1`,
      { encoding: "utf-8", timeout: 15000 }
    );

    const match = result.match(/average:\s*([\d.]+)/);
    if (match) {
      const psnr = parseFloat(match[1]);
      if (psnr > 40) return 0;
      if (psnr > 30) return Math.round((40 - psnr) * 3);
      return Math.round((40 - psnr) * 6);
    }
  } catch {
    // PSNR not available, fall back to histogram comparison
  }

  try {
    const histResult = execSync(
      `ffmpeg -i "${frameA}" -i "${frameB}" -filter_complex "[0:v]histogram[ha],[1:v]histogram[hb],[ha][hb]psnr" -f null - 2>&1 | grep average: | tail -1`,
      { encoding: "utf-8", timeout: 15000 }
    );
    const match = histResult.match(/average:\s*([\d.]+)/);
    if (match) {
      const psnr = parseFloat(match[1]);
      return psnr > 45 ? 0 : Math.round((45 - psnr) * 5);
    }
  } catch {
    // Fallback: crude perceptual diff via file size delta
    try {
      const sizeA = readFileSync(frameA).length;
      const sizeB = readFileSync(frameB).length;
      return Math.round(Math.abs(sizeA - sizeB) / 1000);
    } catch {
      return 0;
    }
  }

  return 0;
}
