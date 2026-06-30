import { readFileSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { log } from "./logger.js";

export interface ModelConfig {
  provider: "openai" | "anthropic" | "gemini";
  model: string;
  api_key_env: string;
  priority: number;
}

export interface FfmpegConfig {
  frame_interval_sec: number;
  frame_quality: number;
  scene_threshold: number;
}

export interface AnalysisConfig {
  max_frames_per_video: number;
  max_pdf_pages: number;
  scroll_detection_window: number;
}

export interface AppConfig {
  models: ModelConfig[];
  output_dir: string;
  frames_dir: string;
  pdf_dir: string;
  ffmpeg: FfmpegConfig;
  analysis: AnalysisConfig;
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

function findConfigPath(): string {
  const candidates: string[] = [
    ...(process.env.DESIGN_ANALYSIS_CONFIG
      ? [process.env.DESIGN_ANALYSIS_CONFIG]
      : []),
    resolve(process.cwd(), "config.yaml"),
    resolve(process.cwd(), "config.yml"),
    resolve(__dirname, "..", "config.yaml"),
    resolve(__dirname, "..", "config.yml"),
  ];
  for (const p of candidates) {
    if (p && existsSync(p)) return p;
  }
  return candidates[1] ?? "config.yaml";
}

let cached: AppConfig | null = null;

export function loadConfig(): AppConfig {
  if (cached) return cached;

  const configPath = findConfigPath();
  if (!existsSync(configPath)) {
    log.error("Config file not found", { path: configPath });
    throw new Error(
      `Config file not found at ${configPath}. Create config.yaml or set DESIGN_ANALYSIS_CONFIG.`
    );
  }

  log.info("Loading config", { path: configPath });
  const raw = readFileSync(configPath, "utf-8");
  const parsed = parse(raw) as AppConfig;

  if (!parsed.models || parsed.models.length === 0) {
    throw new Error("Config must define at least one model");
  }

  parsed.models.sort((a, b) => a.priority - b.priority);

  cached = parsed;
  return cached;
}

export function getConfig(): AppConfig {
  if (!cached) return loadConfig();
  return cached;
}
