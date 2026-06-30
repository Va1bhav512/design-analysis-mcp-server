import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { log } from "../logger.js";
import { VisionClient } from "../vision/client.js";
import {
  video_to_frames,
  readFramesAsBase64,
} from "../analyzers/video_to_frames.js";
import { Reference, makeError } from "./types.js";

const ASSET_SYSTEM_PROMPT = `You are a frontend engineer extracting every visual asset from a design.

Identify and catalog every distinct visual asset a developer would need to source or recreate:

For each asset:
1. id — unique identifier (asset-1, asset-2, etc.)
2. type — icon, illustration, photograph, logo, background-texture, pattern, UI-element, gradient, decorative-element
3. name — descriptive name (e.g. "search-magnifying-glass", "hero-illustration-abstract")
4. description — what it is, where it's used, its purpose
5. location — where in the layout it appears
6. is_reusable — does this asset appear in multiple places?
7. colors — dominant colors used
8. format_suggestion — SVG, PNG, WebP, CSS gradient, Unicode/emoji, CSS-only (no asset needed)
9. dimensions_estimate — estimated width x height in px
10. animation_notes — does this asset animate? How?

Also extract the full color palette:
- Primary, secondary, accent, background, text, border, success, error, warning colors
- Gradient definitions if present
- Identify which colors are semantic (error=red, success=green) vs. decorative

Return as **valid JSON**:
{
  "assets": [{"id": "asset-1", "type": "icon", "name": "search-icon", "description": "Magnifying glass, 24x24px, in header search bar", "location": "header", "is_reusable": true, "colors": ["#64748b"], "format_suggestion": "SVG", "dimensions_estimate": "24x24", "animation_notes": "none"}],
  "color_palette": {"primary": "#6366f1", "secondary": "#8b5cf6", "background": "#ffffff", "text_primary": "#0f172a", "text_secondary": "#64748b", "border": "#e2e8f0", "success": "#10b981", "error": "#ef4444", "gradients": ["linear-gradient(135deg, #667eea 0%, #764ba2 100%)"]},
  "asset_count": 14,
  "summary": "14 assets identified. 8 are UI icons that should be SVGs. 2 illustrations that may need a designer. Hero background is a CSS gradient."
}`;

export async function extract_assets(
  reference: Reference,
  visionClient: VisionClient
) {
  log.info("extract_assets called", { reference });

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
      const frameResult = video_to_frames(reference.path, "standard");
      images = readFramesAsBase64(frameResult.frames_dir, 30);
    } else {
      const data = readFileSync(reference.path);
      images = [data.toString("base64")];
    }

    if (images.length === 0) {
      return makeError("NO_IMAGES", "No images could be read from the input.");
    }

    const { result: assetText } = await visionClient.analyzeImages(
      ASSET_SYSTEM_PROMPT,
      images,
      "Extract every visual asset from this design: icons, illustrations, photos, logos, gradients, patterns. Catalog them for a developer. Return JSON only."
    );

    let assetData: Record<string, unknown> = {};
    try {
      const jsonMatch = assetText.match(/\{[\s\S]*\}/);
      if (jsonMatch) assetData = JSON.parse(jsonMatch[0]);
    } catch {
      assetData = { raw_extraction: assetText };
    }

    const outputDir = resolve("output", "assets", `extract_${Date.now()}`);
    mkdirSync(outputDir, { recursive: true });

    const specPath = join(outputDir, "assets.json");
    writeFileSync(specPath, JSON.stringify(assetData, null, 2), "utf-8");

    log.info("Asset extraction saved to disk", { outputDir, specPath });

    return {
      assets: assetData,
      saved_to: specPath,
      source: reference.path,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log.error("extract_assets failed", { error: message });
    return makeError("EXTRACT_FAILED", message, {
      reference: reference.path,
    });
  }
}
