import { execSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { extname, join, resolve } from "node:path";
import { getConfig } from "../config.js";
import { log } from "../logger.js";

export interface PdfResult {
  pdf_path: string;
  page_count: number;
}

export function images_to_pdf(
  imagePaths: string[],
  outputName?: string
): PdfResult {
  log.info("Creating PDF from images", { imageCount: imagePaths.length });

  const config = getConfig();
  const pdfDir = resolve(config.pdf_dir);
  if (!existsSync(pdfDir)) mkdirSync(pdfDir, { recursive: true });

  const resolvedPaths = imagePaths.map((p) => resolve(p));
  for (const p of resolvedPaths) {
    if (!existsSync(p)) {
      throw new Error(`Image file not found: ${p}`);
    }
  }

  const validImages = resolvedPaths.filter((p) => {
    const ext = extname(p).toLowerCase();
    return [".png", ".jpg", ".jpeg", ".webp", ".bmp", ".tiff", ".tif"].includes(
      ext
    );
  });

  if (validImages.length === 0) {
    throw new Error("No valid image files provided");
  }

  const name = outputName || `design_${Date.now()}`;
  const outputPath = join(pdfDir, `${name}.pdf`);

  const pageLimit = config.analysis.max_pdf_pages;
  const pages = validImages.slice(0, pageLimit);

  try {
    execSync(`which convert`, { stdio: "pipe", timeout: 5000 });
    execSync(`convert "${pages.join('" "')}" "${outputPath}"`, {
      stdio: "pipe",
      timeout: 60000,
    });
    log.info("PDF created via ImageMagick", {
      outputPath,
      pageCount: pages.length,
    });
    return { pdf_path: outputPath, page_count: pages.length };
  } catch {
    // ImageMagick not available — try img2pdf
  }

  try {
    execSync(`which img2pdf`, { stdio: "pipe", timeout: 5000 });
    const tmpList = join(pdfDir, `_imglist_${Date.now()}.txt`);
    writeFileSync(tmpList, pages.join("\n"), "utf-8");
    execSync(`img2pdf --pagesize A4 -o "${outputPath}" $(cat "${tmpList}")`, {
      stdio: "pipe",
      timeout: 60000,
    });
    log.info("PDF created via img2pdf", {
      outputPath,
      pageCount: pages.length,
    });
    return { pdf_path: outputPath, page_count: pages.length };
  } catch {
    // img2pdf also not available — try native JS fallback
  }

  log.warn("No PDF library available; saving as HTML fallback");
  const content = pages
    .map((p) => {
      const data = readFileSync(p).toString("base64");
      const ext = extname(p).toLowerCase().slice(1);
      return `<img src="data:image/${ext};base64,${data}" style="page-break-after:always;max-width:100%"/>`;
    })
    .join("\n");

  const html = `<!DOCTYPE html><html><body>${content}</body></html>`;
  const fallbackPath = outputPath.replace(/\.pdf$/, ".html");
  writeFileSync(fallbackPath, html, "utf-8");
  log.warn("Fallback: saved as HTML instead of PDF", { fallbackPath });

  return { pdf_path: fallbackPath, page_count: pages.length };
}

export function images_to_pdf_from_dirs(
  dirs: string[],
  outputName?: string
): PdfResult {
  const allImages: string[] = [];

  for (const dir of dirs) {
    if (!existsSync(dir)) continue;
    const files = readdirSync(dir)
      .filter((f) => /\.(png|jpg|jpeg|webp)$/i.test(f))
      .sort()
      .map((f) => join(dir, f));
    allImages.push(...files);
  }

  return images_to_pdf(allImages, outputName);
}
