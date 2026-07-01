#!/usr/bin/env node

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { loadConfig } from "./config.js";
import { log } from "./logger.js";
import { VisionClient } from "./vision/client.js";
import { ReferenceSchema, RegionSchema } from "./tools/types.js";

import { analyze_design } from "./tools/analyze_design.js";
import { analyze_layout_tool } from "./tools/analyze_layout_tool.js";
import { analyze_typography_tool } from "./tools/analyze_typography_tool.js";
import { analyze_scroll_tool } from "./tools/analyze_scroll_tool.js";
import { reverse_engineer_animation } from "./tools/reverse_engineer_animation.js";
import { reverse_engineer_component } from "./tools/reverse_engineer_component.js";
import { design_uniqueness } from "./tools/design_uniqueness.js";
import { compare_designs } from "./tools/compare_designs.js";
import { critique_design } from "./tools/critique_design.js";
import { generate_implementation_spec } from "./tools/generate_implementation_spec.js";
import { extract_assets } from "./tools/extract_assets.js";

const SERVER_INFO = {
  name: "design-analysis-mcp",
  version: "3.0.0",
};

function errorContent(err: unknown) {
  const message = err instanceof Error ? err.message : String(err);
  return {
    content: [
      {
        type: "text" as const,
        text: JSON.stringify({ error: true, code: "TOOL_ERROR", message }, null, 2),
      },
    ],
    isError: true,
  };
}

function okContent(data: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }],
  };
}

async function main() {
  log.info("Starting Design Analysis MCP Server v3");

  try {
    loadConfig();
  } catch (err) {
    log.error("Failed to load configuration", { error: String(err) });
    process.exit(1);
  }

  let visionClient: VisionClient;
  try {
    visionClient = new VisionClient();
  } catch (err) {
    log.error("Failed to initialize vision client", { error: String(err) });
    process.exit(1);
  }

  const server = new McpServer(SERVER_INFO);

  // ──────────────────────────────────────────────
  // 1. analyze_design — orchestrator
  // ──────────────────────────────────────────────
  server.registerTool(
    "analyze_design",
    {
      description:
        "Full design analysis orchestrator. Runs ALL layers (layout, typography, scroll, motion) and aggregates results. For focused analysis, use layer-specific tools.",
      inputSchema: z.object({
        reference: ReferenceSchema.describe("Design file (video or image path)"),
      }),
    },
    async ({ reference }) => {
      try {
        const result = await analyze_design(reference, visionClient);
        return okContent(result);
      } catch (err) {
        return errorContent(err);
      }
    }
  );

  // ──────────────────────────────────────────────
  // 2. analyze_layout — Layer 1
  // ──────────────────────────────────────────────
  server.registerTool(
    "analyze_layout",
    {
      description:
        "Layer 1: Analyze ONLY layout, spacing, composition, and hierarchy. Ignores animation, typography, and colors. Returns grid system, regions, spacing patterns, alignment, and visual hierarchy.",
      inputSchema: z.object({
        reference: ReferenceSchema.describe("Design file (video or image path)"),
      }),
    },
    async ({ reference }) => {
      try {
        const result = await analyze_layout_tool(reference, visionClient);
        return okContent(result);
      } catch (err) {
        return errorContent(err);
      }
    }
  );

  // ──────────────────────────────────────────────
  // 3. analyze_typography — Layer 2
  // ──────────────────────────────────────────────
  server.registerTool(
    "analyze_typography",
    {
      description:
        "Layer 2: Analyze ONLY typography, including text animations (per-character, per-word, stagger, easing). Describes fonts, type scale, line breaks, weights, and how every text element animates.",
      inputSchema: z.object({
        reference: ReferenceSchema.describe("Design file (video or image path)"),
      }),
    },
    async ({ reference }) => {
      try {
        const result = await analyze_typography_tool(reference, visionClient);
        return okContent(result);
      } catch (err) {
        return errorContent(err);
      }
    }
  );

  // ──────────────────────────────────────────────
  // 4. analyze_scroll — Layer 3
  // ──────────────────────────────────────────────
  server.registerTool(
    "analyze_scroll",
    {
      description:
        "Layer 3: Analyze scroll behavior from a video recording. Detects scroll segments, pixel shifts, parallax, and sticky elements. Requires a video of scrolling interaction.",
      inputSchema: z.object({
        reference: ReferenceSchema.describe("Video recording of scrolling"),
      }),
    },
    async ({ reference }) => {
      try {
        const result = await analyze_scroll_tool(reference, visionClient);
        return okContent(result);
      } catch (err) {
        return errorContent(err);
      }
    }
  );

  // ──────────────────────────────────────────────
  // 5. reverse_engineer_animation — Multi-pass
  // ──────────────────────────────────────────────
  server.registerTool(
    "reverse_engineer_animation",
    {
      description:
        "Reverse-engineer every animation in a video with multi-pass analysis. Pass 1: extract high-FPS frames and find all animations. Pass 2: crop each animation region and deep-dive into timing, easing, stagger, per-character details, and implementation suggestions. Optionally provide a specific region to skip Pass 1 and analyze a single element.",
      inputSchema: z.object({
        reference: ReferenceSchema.describe("Video file with animations to reverse-engineer"),
        region: RegionSchema.optional().describe(
          "Optional: specific screen region (x, y, width, height) to analyze. Skips the find-animations pass."
        ),
        element: z
          .string()
          .optional()
          .describe("Optional: text description of the element to focus on (e.g. 'hero heading', 'sign-up button')"),
      }),
    },
    async ({ reference, region, element }) => {
      try {
        const result = await reverse_engineer_animation(
          reference,
          visionClient,
          region,
          element
        );
        return okContent(result);
      } catch (err) {
        return errorContent(err);
      }
    }
  );

  // ──────────────────────────────────────────────
  // 6. reverse_engineer_component
  // ──────────────────────────────────────────────
  server.registerTool(
    "reverse_engineer_component",
    {
      description:
        "Reverse-engineer a single component from a design. Optionally specify a screen region to crop + zoom for focused analysis. Returns HTML structure, CSS layout, styling details, all states (hover/active/focus/disabled), and accessibility requirements.",
      inputSchema: z.object({
        reference: ReferenceSchema.describe("Design file (video or image path)"),
        region: RegionSchema.optional().describe(
          "Optional: specific screen region (x, y, width, height) to crop and analyze"
        ),
        element_description: z
          .string()
          .optional()
          .describe("Optional: description of the element to analyze (e.g. 'pricing card', 'nav item')"),
      }),
    },
    async ({ reference, region, element_description }) => {
      try {
        const result = await reverse_engineer_component(
          reference,
          visionClient,
          region,
          element_description
        );
        return okContent(result);
      } catch (err) {
        return errorContent(err);
      }
    }
  );

  // ──────────────────────────────────────────────
  // 7. design_uniqueness — 30-second test
  // ──────────────────────────────────────────────
  server.registerTool(
    "design_uniqueness",
    {
      description:
        "Analyze what makes a design DISTINCTIVE and MEMORABLE. The '30-second test': if a designer watched this for 30 seconds, what 5 ideas would they remember 3 days later? Identifies the single most recognizable animation, interaction philosophy, top ideas worth borrowing, and things to avoid copying. Ignores layout/colors/typography specifics — focuses purely on interaction uniqueness.",
      inputSchema: z.object({
        reference: ReferenceSchema.describe("Design file (video or image path)"),
      }),
    },
    async ({ reference }) => {
      try {
        const result = await design_uniqueness(reference, visionClient);
        return okContent(result);
      } catch (err) {
        return errorContent(err);
      }
    }
  );

  // ──────────────────────────────────────────────
  // 9. compare_designs
  // ──────────────────────────────────────────────
  server.registerTool(
    "compare_designs",
    {
      description:
        "Compare two designs (videos or images) side by side. Returns layout, typography, color, component, animation, and accessibility differences with implementation complexity assessment.",
      inputSchema: z.object({
        referenceA: ReferenceSchema.describe("First design reference"),
        referenceB: ReferenceSchema.describe("Second design reference"),
      }),
    },
    async ({ referenceA, referenceB }) => {
      try {
        const result = await compare_designs(referenceA, referenceB, visionClient);
        return okContent(result);
      } catch (err) {
        return errorContent(err);
      }
    }
  );

  // ──────────────────────────────────────────────
  // 10. critique_design
  // ──────────────────────────────────────────────
  server.registerTool(
    "critique_design",
    {
      description:
        "Engineering-focused design critique. Evaluates layout, typography, color, animation, accessibility, and implementation complexity with specific actionable feedback.",
      inputSchema: z.object({
        reference: ReferenceSchema.describe("Design file (video or image path)"),
      }),
    },
    async ({ reference }) => {
      try {
        const result = await critique_design(reference, visionClient);
        return okContent(result);
      } catch (err) {
        return errorContent(err);
      }
    }
  );

  // ──────────────────────────────────────────────
  // 11. generate_implementation_spec
  // ──────────────────────────────────────────────
  server.registerTool(
    "generate_implementation_spec",
    {
      description:
        "Generate a complete frontend implementation specification. Includes component tree, exact design tokens (colors, typography, spacing), component states, animation specs, and accessibility requirements — enough for an engineer to implement without ever seeing the original design.",
      inputSchema: z.object({
        reference: ReferenceSchema.describe("Design file (video or image path)"),
      }),
    },
    async ({ reference }) => {
      try {
        const result = await generate_implementation_spec(reference, visionClient);
        return okContent(result);
      } catch (err) {
        return errorContent(err);
      }
    }
  );

  // ──────────────────────────────────────────────
  // 12. extract_assets
  // ──────────────────────────────────────────────
  server.registerTool(
    "extract_assets",
    {
      description:
        "Extract every visual asset from a design: icons, illustrations, photos, logos, gradients, patterns. Returns a catalog with type, name, description, suggested format (SVG/PNG/CSS), and the full color palette.",
      inputSchema: z.object({
        reference: ReferenceSchema.describe("Design file (video or image path)"),
      }),
    },
    async ({ reference }) => {
      try {
        const result = await extract_assets(reference, visionClient);
        return okContent(result);
      } catch (err) {
        return errorContent(err);
      }
    }
  );

  // ──────────────────────────────────────────────
  // Connect
  // ──────────────────────────────────────────────
  const transport = new StdioServerTransport();
  await server.connect(transport);
  log.info("Design Analysis MCP Server v3 ready — 11 tools registered");
}

main().catch((err) => {
  log.error("Unhandled error in main", { error: String(err) });
  process.exit(1);
});
