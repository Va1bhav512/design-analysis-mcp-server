import { z } from "zod";

export const ReferenceSchema = z.object({
  path: z.string().describe("Local filesystem path to the video or image file"),
  type: z
    .enum(["video", "image", "directory"])
    .optional()
    .describe("File type hint (auto-detected if omitted)"),
  name: z
    .string()
    .optional()
    .describe("Optional display name for the reference"),
});

export const RegionSchema = z.object({
  x: z.number().int().nonnegative().describe("X coordinate of the region's top-left corner in pixels"),
  y: z.number().int().nonnegative().describe("Y coordinate of the region's top-left corner in pixels"),
  width: z.number().int().positive().describe("Width of the region in pixels"),
  height: z.number().int().positive().describe("Height of the region in pixels"),
  element_description: z
    .string()
    .optional()
    .describe("Text description of what element this region contains (e.g. 'hero heading', 'sign-up button')"),
});

export type Reference = z.infer<typeof ReferenceSchema>;
export type Region = z.infer<typeof RegionSchema>;

export interface ToolError {
  error: true;
  code: string;
  message: string;
  details?: Record<string, unknown>;
}

export function makeError(
  code: string,
  message: string,
  details?: Record<string, unknown>
): ToolError {
  return { error: true, code, message, details };
}


