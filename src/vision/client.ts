import { loadConfig, ModelConfig } from "../config.js";
import { log } from "../logger.js";
import { callOpenAI, callOpenAIWithMultipleImages } from "./providers/openai.js";
import {
  callAnthropic,
  callAnthropicWithMultipleImages,
} from "./providers/anthropic.js";
import { callGemini, callGeminiWithMultipleImages } from "./providers/gemini.js";

type CallFn = (
  model: string,
  apiKey: string,
  systemPrompt: string,
  imageBase64: string,
  userMessage: string
) => Promise<string>;

type CallMultiFn = (
  model: string,
  apiKey: string,
  systemPrompt: string,
  imagesBase64: string[],
  userMessage: string
) => Promise<string>;

const singleImageDispatchers: Record<string, CallFn> = {
  openai: callOpenAI,
  anthropic: callAnthropic,
  gemini: callGemini,
};

const multiImageDispatchers: Record<string, CallMultiFn> = {
  openai: callOpenAIWithMultipleImages,
  anthropic: callAnthropicWithMultipleImages,
  gemini: callGeminiWithMultipleImages,
};

export class VisionClient {
  private models: ModelConfig[];

  constructor() {
    const config = loadConfig();
    this.models = config.models;
    log.info("VisionClient initialized", {
      modelCount: this.models.length,
      models: this.models.map((m) => `${m.provider}/${m.model}`),
    });
  }

  async analyzeImage(
    systemPrompt: string,
    imageBase64: string,
    userMessage: string
  ): Promise<{ result: string; modelUsed: string; attempts: number }> {
    let lastError: Error | null = null;

    for (const modelCfg of this.models) {
      const dispatcher = singleImageDispatchers[modelCfg.provider];
      if (!dispatcher) {
        log.warn("Unknown provider, skipping", { provider: modelCfg.provider });
        continue;
      }

      const apiKey = process.env[modelCfg.api_key_env];
      if (!apiKey) {
        log.warn("API key not set, skipping provider", {
          provider: modelCfg.provider,
          envVar: modelCfg.api_key_env,
        });
        continue;
      }

      try {
        log.info("Attempting vision call", {
          provider: modelCfg.provider,
          model: modelCfg.model,
        });
        const result = await dispatcher(
          modelCfg.model,
          apiKey,
          systemPrompt,
          imageBase64,
          userMessage
        );
        log.info("Vision call succeeded", {
          provider: modelCfg.provider,
          model: modelCfg.model,
        });
        return { result, modelUsed: `${modelCfg.provider}/${modelCfg.model}`, attempts: 1 };
      } catch (err) {
        lastError = err instanceof Error ? err : new Error(String(err));
        log.warn("Vision call failed, trying next model", {
          provider: modelCfg.provider,
          model: modelCfg.model,
          error: lastError.message,
        });
      }
    }

    throw new Error(
      `All vision models exhausted. Last error: ${lastError?.message}`
    );
  }

  async analyzeImages(
    systemPrompt: string,
    imagesBase64: string[],
    userMessage: string
  ): Promise<{ result: string; modelUsed: string; attempts: number }> {
    let lastError: Error | null = null;

    for (const modelCfg of this.models) {
      const dispatcher = multiImageDispatchers[modelCfg.provider];
      if (!dispatcher) {
        log.warn("Unknown provider, skipping", { provider: modelCfg.provider });
        continue;
      }

      const apiKey = process.env[modelCfg.api_key_env];
      if (!apiKey) {
        log.warn("API key not set, skipping provider", {
          provider: modelCfg.provider,
          envVar: modelCfg.api_key_env,
        });
        continue;
      }

      try {
        log.info("Attempting multi-image vision call", {
          provider: modelCfg.provider,
          model: modelCfg.model,
          imageCount: imagesBase64.length,
        });
        const result = await dispatcher(
          modelCfg.model,
          apiKey,
          systemPrompt,
          imagesBase64,
          userMessage
        );
        log.info("Multi-image vision call succeeded", {
          provider: modelCfg.provider,
          model: modelCfg.model,
        });
        return { result, modelUsed: `${modelCfg.provider}/${modelCfg.model}`, attempts: 1 };
      } catch (err) {
        lastError = err instanceof Error ? err : new Error(String(err));
        log.warn("Multi-image vision call failed, trying next model", {
          provider: modelCfg.provider,
          model: modelCfg.model,
          error: lastError.message,
        });
      }
    }

    throw new Error(
      `All vision models exhausted. Last error: ${lastError?.message}`
    );
  }
}
