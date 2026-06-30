import { log } from "../../logger.js";

interface AnthropicContent {
  type: "text" | "image";
  text?: string;
  source?: { type: "base64"; media_type: "image/png"; data: string };
}

interface AnthropicMessage {
  role: "user" | "assistant";
  content: AnthropicContent[];
}

interface AnthropicResponse {
  content: Array<{ type: "text"; text: string }>;
}

export async function callAnthropic(
  model: string,
  apiKey: string,
  systemPrompt: string,
  imageBase64: string,
  userMessage: string
): Promise<string> {
  log.info("Calling Anthropic vision model", { model });

  const messages: AnthropicMessage[] = [
    {
      role: "user",
      content: [
        {
          type: "image",
          source: {
            type: "base64",
            media_type: "image/png",
            data: imageBase64,
          },
        },
        { type: "text", text: userMessage },
      ],
    },
  ];

  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model,
      max_tokens: 4096,
      system: systemPrompt,
      messages,
      temperature: 0.1,
    }),
  });

  if (!res.ok) {
    const body = await res.text();
    log.error("Anthropic API error", {
      status: res.status,
      statusText: res.statusText,
      body,
    });
    throw new Error(`Anthropic API error ${res.status}: ${body}`);
  }

  const data = (await res.json()) as AnthropicResponse;
  const text = data.content?.find((c) => c.type === "text")?.text;
  if (!text) {
    throw new Error("Anthropic returned empty content");
  }

  return text;
}

export async function callAnthropicWithMultipleImages(
  model: string,
  apiKey: string,
  systemPrompt: string,
  imagesBase64: string[],
  userMessage: string
): Promise<string> {
  log.info("Calling Anthropic vision model (multi-image)", {
    model,
    imageCount: imagesBase64.length,
  });

  const content: AnthropicContent[] = [
    ...imagesBase64.map((b64) => ({
      type: "image" as const,
      source: {
        type: "base64" as const,
        media_type: "image/png" as const,
        data: b64,
      },
    })),
    { type: "text" as const, text: userMessage },
  ];

  const messages: AnthropicMessage[] = [{ role: "user", content }];

  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model,
      max_tokens: 8192,
      system: systemPrompt,
      messages,
      temperature: 0.1,
    }),
  });

  if (!res.ok) {
    const body = await res.text();
    log.error("Anthropic API error (multi-image)", {
      status: res.status,
      statusText: res.statusText,
      body,
    });
    throw new Error(`Anthropic API error ${res.status}: ${body}`);
  }

  const data = (await res.json()) as AnthropicResponse;
  const text = data.content?.find((c) => c.type === "text")?.text;
  if (!text) {
    throw new Error("Anthropic returned empty content");
  }

  return text;
}
