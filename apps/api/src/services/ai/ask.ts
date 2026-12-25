import { getEnv } from "../../config/env";
import type { MatchStatsContext } from "../stats.service";
import { ASK_SYSTEM_PROMPT } from "./prompts";
import {
  runWithProviderFallback,
  type AiProvider,
  type ProviderCallOptions,
} from "./providerRunner";
import { buildFallbackMatchAnswer } from "./providers/fallback.provider";

export interface AskAnswerResult {
  answer: string;
  source: AiProvider;
}

export async function answerMatchQuestion(
  question: string,
  context: MatchStatsContext,
  options: ProviderCallOptions = {},
): Promise<AskAnswerResult> {
  const timeoutMs = options.timeoutMs ?? getEnv().AI_TIMEOUT_MS;
  const userPrompt = JSON.stringify({ question, matchRecord: context });
  const llm = await runWithProviderFallback(ASK_SYSTEM_PROMPT, userPrompt, timeoutMs, 180, options);
  if (!llm) {
    return { answer: buildFallbackMatchAnswer(question, context), source: "fallback" };
  }
  return { answer: llm.text.trim(), source: llm.source };
}
