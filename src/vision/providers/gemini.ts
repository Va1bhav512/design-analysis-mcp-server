import { log } from "../../logger.js";

interface GeminiPart {
  text?: string;
  inline_data?: { mime_type: string; data: string };
}

interface GeminiContent {
  role: "user" | "model";
  parts: GeminiPart[];
}

interface GeminiResponse {
  candidates: Array<{
    content: GeminiContent;
    finishReason?: string;
  }>;
}

export async function callGemini(
  model: string,
  apiKey: string,
  systemPrompt: string,
  imageBase64: string,
  userMessage: string
): Promise<string> {
  log.info("Calling Gemini vision model", { model });

  const contents: GeminiContent[] = [
    {
      role: "user",
      parts: [
        {
          inline_data: { mime_type: "image/png", data: imageBase64 },
        },
        { text: userMessage },
      ],
    },
  ];

  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        system_instruction: {
          parts: [{ text: systemPrompt }],
        },
        contents,
        generationConfig: {
          temperature: 0.1,
          maxOutputTokens: 4096,
        },
      }),
    }
  );

  if (!res.ok) {
    const body = await res.text();
    log.error("Gemini API error", {
      status: res.status,
      statusText: res.statusText,
      body,
    });
    throw new Error(`Gemini API error ${res.status}: ${body}`);
  }

  const data = (await res.json()) as GeminiResponse;
  const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) {
    throw new Error(
      `Gemini returned empty content. Finish reason: ${data.candidates?.[0]?.finishReason}`
    );
  }

  return text;
}

export async function callGeminiWithMultipleImages(
  model: string,
  apiKey: string,
  systemPrompt: string,
  imagesBase64: string[],
  userMessage: string
): Promise<string> {
  log.info("Calling Gemini vision model (multi-image)", {
    model,
    imageCount: imagesBase64.length,
  });

  const parts: GeminiPart[] = [
    ...imagesBase64.map((b64) => ({
      inline_data: { mime_type: "image/png" as const, data: b64 },
    })),
    { text: userMessage },
  ];

  const contents: GeminiContent[] = [{ role: "user", parts }];

  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        system_instruction: {
          parts: [{ text: systemPrompt }],
        },
        contents,
        generationConfig: {
          temperature: 0.1,
          maxOutputTokens: 8192,
        },
      }),
    }
  );

  if (!res.ok) {
    const body = await res.text();
    log.error("Gemini API error (multi-image)", {
      status: res.status,
      statusText: res.statusText,
      body,
    });
    throw new Error(`Gemini API error ${res.status}: ${body}`);
  }

  const data = (await res.json()) as GeminiResponse;
  const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) {
    throw new Error(
      `Gemini returned empty content. Finish reason: ${data.candidates?.[0]?.finishReason}`
    );
  }

  return text;
}
