import { INSUFFICIENT_DATA_ANSWER } from "../../config/constants";
import { getEnv } from "../../config/env";
import { getLogger } from "../../config/logger";
import type { InningsNumber } from "../../models/Match";
import { ballRepository } from "../../repositories/ball.repo";
import { matchRepository } from "../../repositories/match.repo";
import type { MatchEventEnvelope, SerializedBall } from "../../types";
import { redactProviderError } from "../../utils/errors";
import { metrics } from "../metrics.service";
import { publishMatchEvent } from "../pubsub.service";
import {
  MatchStatsService,
  type InningsSummaryContext,
  type MatchStatsContext,
} from "../stats.service";
import { CircuitBreaker, getSharedCircuitBreaker, type CircuitState } from "./circuitBreaker";
import {
  ASK_SYSTEM_PROMPT,
  COMMENTARY_SYSTEM_PROMPT,
  INNINGS_SUMMARY_SYSTEM_PROMPT,
  MODERATION_SYSTEM_PROMPT,
} from "./prompts";
import {
  buildFallbackCommentary,
  buildFallbackInningsHighlights,
  buildFallbackMatchAnswer,
  matchesAbuseFilter,
} from "./providers/fallback.provider";
import { callGeminiText } from "./providers/gemini.provider";
import { callGroqText } from "./providers/groq.provider";
import { BoundedAsyncQueue } from "./queue";

export {
  INSUFFICIENT_DATA_ANSWER,
  BoundedAsyncQueue,
  CircuitBreaker,
  getSharedCircuitBreaker,
  buildFallbackCommentary,
  buildFallbackInningsHighlights,
  buildFallbackMatchAnswer,
  matchesAbuseFilter,
  type CircuitState,
};

export type AiProvider = "gemini" | "groq" | "fallback";
export type ModerationDecision = "ALLOW" | "BLOCK";

export interface ModerationResult {
  decision: ModerationDecision;
  source: "regex" | AiProvider;
  reason?: string;
}

export interface CommentaryResult {
  text: string;
  source: AiProvider;
}

export interface AskAnswerResult {
  answer: string;
  source: AiProvider;
}

export interface InningsSummaryResult {
  highlights: [string, string, string];
  source: AiProvider;
}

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

async function runWithProviderFallback(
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

export interface ModerateChatOptions extends ProviderCallOptions {
  classifier?: (text: string) => Promise<ModerationDecision>;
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

export async function generateBallCommentary(
  ball: SerializedBall,
  options: ProviderCallOptions = {},
): Promise<CommentaryResult> {
  const timeoutMs = options.timeoutMs ?? getEnv().AI_TIMEOUT_MS;
  const userPrompt = JSON.stringify(ball);
  const llm = await runWithProviderFallback(
    COMMENTARY_SYSTEM_PROMPT,
    userPrompt,
    timeoutMs,
    60,
    options,
  );
  if (!llm) {
    return { text: buildFallbackCommentary(ball), source: "fallback" };
  }
  return { text: llm.text.replace(/\s+/g, " ").trim(), source: llm.source };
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

function parseThreeHighlights(
  raw: string,
  fallback: [string, string, string],
): [string, string, string] {
  let items: string[] = [];
  const trimmed = raw.trim();
  const jsonStart = trimmed.indexOf("[");
  const jsonEnd = trimmed.lastIndexOf("]");
  if (jsonStart >= 0 && jsonEnd > jsonStart) {
    try {
      const parsed = JSON.parse(trimmed.slice(jsonStart, jsonEnd + 1)) as unknown;
      if (Array.isArray(parsed)) {
        items = parsed
          .filter((item): item is string => typeof item === "string")
          .map((item) => item.trim())
          .filter(Boolean);
      }
    } catch {
      // Fall through to line-based parsing.
    }
  }
  if (items.length === 0) {
    items = trimmed
      .split(/\r?\n/)
      .map((line) => line.replace(/^(\d+[.)]|[-*•])\s*/, "").trim())
      .filter(Boolean);
  }
  return [items[0] ?? fallback[0], items[1] ?? fallback[1], items[2] ?? fallback[2]];
}

export async function generateInningsSummary(
  context: InningsSummaryContext,
  options: ProviderCallOptions = {},
): Promise<InningsSummaryResult> {
  const fallback = buildFallbackInningsHighlights(context);
  const timeoutMs = options.timeoutMs ?? getEnv().AI_TIMEOUT_MS;
  const userPrompt = JSON.stringify(context);
  const llm = await runWithProviderFallback(
    INNINGS_SUMMARY_SYSTEM_PROMPT,
    userPrompt,
    timeoutMs,
    180,
    options,
  );
  if (!llm) {
    return { highlights: fallback, source: "fallback" };
  }
  return { highlights: parseThreeHighlights(llm.text, fallback), source: llm.source };
}

export interface CommentaryScheduler {
  enqueue(ball: SerializedBall): boolean;
  drain(): Promise<void>;
  clear(): void;
}

export interface CommentaryQueueDeps {
  generate?: (ball: SerializedBall) => Promise<CommentaryResult>;
  updateBallCommentary?: (matchId: string, seq: number, text: string) => Promise<void>;
  publish?: (envelope: Omit<MatchEventEnvelope, "publishedAt">) => Promise<number>;
  maxSize?: number;
  concurrency?: number;
}

export class CommentaryQueue implements CommentaryScheduler {
  private readonly queue: BoundedAsyncQueue;
  private readonly generate: (ball: SerializedBall) => Promise<CommentaryResult>;
  private readonly updateBallCommentary: (
    matchId: string,
    seq: number,
    text: string,
  ) => Promise<void>;
  private readonly publish: (envelope: Omit<MatchEventEnvelope, "publishedAt">) => Promise<number>;

  constructor(deps: CommentaryQueueDeps = {}) {
    const env = getEnv();
    this.queue = new BoundedAsyncQueue(
      deps.maxSize ?? env.AI_COMMENTARY_QUEUE_MAX,
      deps.concurrency ?? 2,
    );
    this.generate = deps.generate ?? ((ball) => generateBallCommentary(ball));
    this.updateBallCommentary =
      deps.updateBallCommentary ??
      ((matchId, seq, text) => ballRepository.updateCommentary(matchId, seq, text));
    this.publish = deps.publish ?? publishMatchEvent;
  }

  enqueue(ball: SerializedBall): boolean {
    return this.queue.enqueue(async () => {
      const result = await this.generate(ball);
      await this.updateBallCommentary(ball.matchId, ball.seq, result.text);
      await this.publish({
        type: "commentary",
        matchId: ball.matchId,
        seq: ball.seq,
        payload: { text: result.text },
      });
    });
  }

  getPendingCount(): number {
    return this.queue.getPendingCount();
  }

  getDroppedCount(): number {
    return this.queue.getDroppedCount();
  }

  async drain(): Promise<void> {
    await this.queue.drain();
  }

  clear(): void {
    this.queue.clear();
  }
}

export interface InningsSummaryHandlerInput {
  matchId: string;
  cycleId: number;
  innings: InningsNumber;
  seq: number;
}

export interface InningsSummaryHandler {
  handle(input: InningsSummaryHandlerInput): Promise<void>;
}

export interface InningsSummaryServiceDeps {
  statsService?: Pick<MatchStatsService, "getInningsSummaryContext">;
  generate?: (context: InningsSummaryContext) => Promise<InningsSummaryResult>;
  saveSummary?: (
    matchId: string,
    summary: { cycleId: number; innings: InningsNumber; highlights: string[]; createdAt: Date },
  ) => Promise<void>;
  publish?: (envelope: Omit<MatchEventEnvelope, "publishedAt">) => Promise<number>;
}

export class InningsSummaryService implements InningsSummaryHandler {
  private readonly statsService: Pick<MatchStatsService, "getInningsSummaryContext">;
  private readonly generate: (context: InningsSummaryContext) => Promise<InningsSummaryResult>;
  private readonly saveSummary: (
    matchId: string,
    summary: { cycleId: number; innings: InningsNumber; highlights: string[]; createdAt: Date },
  ) => Promise<void>;
  private readonly publish: (envelope: Omit<MatchEventEnvelope, "publishedAt">) => Promise<number>;

  constructor(deps: InningsSummaryServiceDeps = {}) {
    this.statsService = deps.statsService ?? new MatchStatsService();
    this.generate = deps.generate ?? ((ctx) => generateInningsSummary(ctx));
    this.saveSummary =
      deps.saveSummary ??
      ((matchId, summary) => matchRepository.appendInningsSummary(matchId, summary));
    this.publish = deps.publish ?? publishMatchEvent;
  }

  async handle(input: InningsSummaryHandlerInput): Promise<void> {
    const context = await this.statsService.getInningsSummaryContext(
      input.matchId,
      input.cycleId,
      input.innings,
    );
    const result = await this.generate(context);
    const createdAt = new Date();
    const summary = {
      cycleId: input.cycleId,
      innings: input.innings,
      highlights: [...result.highlights],
      createdAt,
    };

    await this.saveSummary(input.matchId, summary);
    await this.publish({
      type: "innings_summary",
      matchId: input.matchId,
      seq: input.seq,
      payload: {
        cycleId: summary.cycleId,
        innings: summary.innings,
        highlights: summary.highlights,
        createdAt: createdAt.toISOString(),
      },
    });

    getLogger().info(
      {
        matchId: input.matchId,
        cycleId: input.cycleId,
        innings: input.innings,
        source: result.source,
      },
      "Innings summary generated and published",
    );
  }
}
