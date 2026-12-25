import { getEnv } from "../../config/env";
import { getLogger } from "../../config/logger";
import { redactProviderError } from "../../utils/errors";
import { metrics } from "../metrics.service";
import { getSharedCircuitBreaker, type CircuitBreaker } from "./circuitBreaker";
import { callGeminiText } from "./providers/gemini.provider";
import { callGroqText } from "./providers/groq.provider";

export type AiProvider = "gemini" | "groq" | "fallback";

export interface ProviderCallOptions {
  provider?: AiProvider;
  geminiApiKey?: string;
  groqApiKey?: string;
  timeoutMs?: number;
  maxTokens?: number;
  breaker?: CircuitBreaker;
  invokeProvider?: (
    provider: "gemini" | "groq",
    systemPrompt: string,
    userPrompt: string,
  ) => Promise<string>;
}

export async function runWithProviderFallback(
  systemPrompt: string,
  userPrompt: string,
  timeoutMs: number,
  maxTokens: number,
  options: ProviderCallOptions,
): Promise<{ text: string; source: "gemini" | "groq" } | null> {
  const env = getEnv();
  const provider = options.provider ?? env.AI_PROVIDER;
  const geminiKey = options.geminiApiKey ?? env.GEMINI_API_KEY;
  const groqKey = options.groqApiKey ?? env.GROQ_API_KEY;
  const breaker = options.breaker ?? getSharedCircuitBreaker();

  if (provider === "fallback") {
    metrics.incrementAiFallbacks();
    return null;
  }

  if (!breaker.canExecute()) {
    getLogger().warn({ circuitState: breaker.getState() }, "AI circuit breaker open; using fallback");
    metrics.incrementAiFallbacks();
    return null;
  }

  const candidateOrder: Array<"gemini" | "groq"> =
    provider === "gemini" ? ["gemini", "groq"] : ["groq"];

  let attemptedAny = false;
  let lastErr: unknown = null;

  for (const candidate of candidateOrder) {
    const key = candidate === "gemini" ? geminiKey : groqKey;
    if (!options.invokeProvider && !key) {
      continue;
    }
    attemptedAny = true;
    try {
      const text = options.invokeProvider
        ? await options.invokeProvider(candidate, systemPrompt, userPrompt)
        : candidate === "gemini"
          ? await callGeminiText(
              systemPrompt,
              userPrompt,
              key!,
              env.GEMINI_MODEL,
              timeoutMs,
              maxTokens,
            )
          : await callGroqText(
              systemPrompt,
              userPrompt,
              key!,
              env.GROQ_MODEL,
              timeoutMs,
              maxTokens,
            );
      breaker.recordSuccess();
      return { text, source: candidate };
    } catch (err) {
      lastErr = err;
      getLogger().warn(
        { error: redactProviderError(err), provider: candidate },
        "AI provider call failed",
      );
    }
  }

  if (attemptedAny) {
    breaker.recordFailure();
    if (lastErr) {
      getLogger().warn(
        { circuitState: breaker.getState() },
        "All configured AI providers failed; using fallback",
      );
    }
  }
  metrics.incrementAiFallbacks();
  return null;
}
