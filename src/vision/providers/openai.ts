import { log } from "../../logger.js";

interface OpenAIMessage {
  role: "user" | "system";
  content: Array<
    | { type: "text"; text: string }
    | { type: "image_url"; image_url: { url: string; detail?: "low" | "high" | "auto" } }
  >;
}

interface OpenAIResponse {
  choices: Array<{
    message: { content: string | null };
  }>;
}

export async function callOpenAI(
  model: string,
  apiKey: string,
  systemPrompt: string,
  imageBase64: string,
  userMessage: string
): Promise<string> {
  log.info("Calling OpenAI vision model", { model });

  const messages: OpenAIMessage[] = [
    {
      role: "system",
      content: [{ type: "text", text: systemPrompt }],
    },
    {
      role: "user",
      content: [
        { type: "text", text: userMessage },
        {
          type: "image_url",
          image_url: {
            url: `data:image/png;base64,${imageBase64}`,
            detail: "high",
          },
        },
      ],
    },
  ];

  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      messages,
      max_tokens: 4096,
      temperature: 0.1,
    }),
  });

  if (!res.ok) {
    const body = await res.text();
    log.error("OpenAI API error", {
      status: res.status,
      statusText: res.statusText,
      body,
    });
    throw new Error(`OpenAI API error ${res.status}: ${body}`);
  }

  const data = (await res.json()) as OpenAIResponse;
  const content = data.choices?.[0]?.message?.content;
  if (!content) {
    throw new Error("OpenAI returned empty content");
  }

  return content;
}

export async function callOpenAIWithMultipleImages(
  model: string,
  apiKey: string,
  systemPrompt: string,
  imagesBase64: string[],
  userMessage: string
): Promise<string> {
  log.info("Calling OpenAI vision model (multi-image)", {
    model,
    imageCount: imagesBase64.length,
  });

  const content: OpenAIMessage["content"] = [
    { type: "text", text: userMessage },
    ...imagesBase64.map((b64) => ({
      type: "image_url" as const,
      image_url: {
        url: `data:image/png;base64,${b64}`,
        detail: "high" as const,
      },
    })),
  ];

  const messages: OpenAIMessage[] = [
    { role: "system", content: [{ type: "text", text: systemPrompt }] },
    { role: "user", content },
  ];

  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      messages,
      max_tokens: 8192,
      temperature: 0.1,
    }),
  });

  if (!res.ok) {
    const body = await res.text();
    log.error("OpenAI API error (multi-image)", {
      status: res.status,
      statusText: res.statusText,
      body,
    });
    throw new Error(`OpenAI API error ${res.status}: ${body}`);
  }

  const data = (await res.json()) as OpenAIResponse;
  const content_ = data.choices?.[0]?.message?.content;
  if (!content_) {
    throw new Error("OpenAI returned empty content");
  }

  return content_;
}
