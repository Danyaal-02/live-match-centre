import { getEnv } from "../../config/env";
import { getLogger } from "../../config/logger";
import { metrics } from "../metrics.service";
import { getSharedCircuitBreaker } from "./circuitBreaker";
import { MODERATION_SYSTEM_PROMPT } from "./prompts";
import {
  runWithProviderFallback,
  type AiProvider,
  type ProviderCallOptions,
} from "./providerRunner";
import { matchesAbuseFilter } from "./providers/fallback.provider";

export type ModerationDecision = "ALLOW" | "BLOCK";

export interface ModerationResult {
  decision: ModerationDecision;
  source: "regex" | AiProvider;
  reason?: string;
}

export interface ModerateChatOptions extends ProviderCallOptions {
  classifier?: (text: string) => Promise<ModerationDecision>;
}

function parseBinaryDecision(raw: string): ModerationDecision | null {
  const upper = raw.trim().toUpperCase();
  if (upper.startsWith("BLOCK")) {
    return "BLOCK";
  }
  if (upper.startsWith("ALLOW")) {
    return "ALLOW";
  }
  return null;
}

export async function moderateChatMessage(
  text: string,
  options: ModerateChatOptions = {},
): Promise<ModerationResult> {
  if (matchesAbuseFilter(text)) {
    return { decision: "BLOCK", source: "regex", reason: "Abusive or disallowed content detected" };
  }

  const env = getEnv();
  const timeoutMs = options.timeoutMs ?? env.AI_MODERATION_TIMEOUT_MS;
  const breaker = options.breaker ?? getSharedCircuitBreaker();

  if (options.classifier) {
    if (!breaker.canExecute()) {
      metrics.incrementAiFallbacks();
      return { decision: "ALLOW", source: "fallback" };
    }
    try {
      const decision = await options.classifier(text);
      breaker.recordSuccess();
      const source =
        options.provider && options.provider !== "fallback" ? options.provider : "fallback";
      return {
        decision,
        source,
        ...(decision === "BLOCK" ? { reason: "Message blocked by moderation" } : {}),
      };
    } catch (err) {
      breaker.recordFailure();
      getLogger().warn({ err }, "Custom chat moderator failed; falling back to regex result");
      metrics.incrementAiFallbacks();
      return { decision: "ALLOW", source: "fallback" };
    }
  }

  const llm = await runWithProviderFallback(MODERATION_SYSTEM_PROMPT, text, timeoutMs, 5, options);
  if (!llm) {
    return { decision: "ALLOW", source: "fallback" };
  }
  const decision = parseBinaryDecision(llm.text);
  if (!decision) {
    breaker.recordFailure();
    metrics.incrementAiFallbacks();
    return { decision: "ALLOW", source: "fallback" };
  }
  return {
    decision,
    source: llm.source,
    ...(decision === "BLOCK" ? { reason: "Message blocked by moderation" } : {}),
  };
}
