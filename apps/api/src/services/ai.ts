import { getEnv } from "../config/env";
import { getLogger } from "../config/logger";
import { Ball } from "../models/Ball";
import { Match, type InningsNumber } from "../models/Match";
import { metrics } from "./metrics";
import { publishMatchEvent, type MatchEventEnvelope } from "./pubsub";
import type { SerializedBall } from "./scoring";
import {
  MatchStatsService,
  type InningsSummaryContext,
  type MatchStatsContext,
} from "./stats";

export type AiProvider = "gemini" | "groq" | "fallback";
export type ModerationDecision = "ALLOW" | "BLOCK";

export const INSUFFICIENT_DATA_ANSWER =
  "I don't have enough data from the match record to answer that.";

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

export type CircuitState = "closed" | "open" | "half_open";

export class CircuitBreaker {
  private state: CircuitState = "closed";
  private consecutiveFailures = 0;
  private openedAt = 0;

  constructor(
    private readonly failureThreshold: number,
    private readonly cooldownMs: number,
    private readonly nowFn: () => number = Date.now,
  ) {}

  getState(): CircuitState {
    if (this.state === "open" && this.nowFn() - this.openedAt >= this.cooldownMs) {
      this.state = "half_open";
    }
    return this.state;
  }

  canExecute(): boolean {
    const state = this.getState();
    return state === "closed" || state === "half_open";
  }

  recordSuccess(): void {
    this.consecutiveFailures = 0;
    this.state = "closed";
  }

  recordFailure(): void {
    this.consecutiveFailures += 1;
    if (this.state === "half_open" || this.consecutiveFailures >= this.failureThreshold) {
      this.state = "open";
      this.openedAt = this.nowFn();
    }
  }

  reset(): void {
    this.state = "closed";
    this.consecutiveFailures = 0;
    this.openedAt = 0;
  }
}

export class BoundedAsyncQueue {
  private readonly pending: Array<() => Promise<void>> = [];
  private active = 0;
  private droppedCount = 0;

  constructor(
    private readonly maxSize: number,
    private readonly concurrency = 2,
  ) {}

  getPendingCount(): number {
    return this.pending.length;
  }

  getActiveCount(): number {
    return this.active;
  }

  getDroppedCount(): number {
    return this.droppedCount;
  }

  enqueue(job: () => Promise<void>): boolean {
    if (this.pending.length >= this.maxSize) {
      this.droppedCount += 1;
      metrics.incrementAiFallbacks();
      getLogger().warn(
        { maxSize: this.maxSize, droppedCount: this.droppedCount },
        "Bounded AI queue full; dropping job",
      );
      return false;
    }
    this.pending.push(job);
    this.pump();
    return true;
  }

  async drain(): Promise<void> {
    while (this.pending.length > 0 || this.active > 0) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }

  clear(): void {
    this.pending.length = 0;
  }

  private pump(): void {
    while (this.active < this.concurrency && this.pending.length > 0) {
      const job = this.pending.shift();
      if (!job) {
        return;
      }
      this.active += 1;
      void job()
        .catch((err) => {
          getLogger().warn({ err }, "Queued AI job failed");
        })
        .finally(() => {
          this.active -= 1;
          this.pump();
        });
    }
  }
}

let sharedBreaker: CircuitBreaker | null = null;

export function getSharedCircuitBreaker(): CircuitBreaker {
  if (!sharedBreaker) {
    const env = getEnv();
    sharedBreaker = new CircuitBreaker(
      env.AI_CIRCUIT_BREAKER_THRESHOLD,
      env.AI_CIRCUIT_BREAKER_COOLDOWN_MS,
    );
  }
  return sharedBreaker;
}

// Fast pre-filter for obvious abuse, profanity, slurs, or spam links.
const ABUSIVE_PATTERNS: readonly RegExp[] = [
  /\b(fuck|fucking|fucker|motherfucker|shit|bullshit|bitch|asshole|bastard|cunt|dick|pussy)\b/i,
  /\b(nigger|faggot|retard|kys|kill yourself)\b/i,
  /\b(idiot|moron|scammer)\b/i,
  /(https?:\/\/\S+){2,}/i,
];

export function matchesAbuseFilter(text: string): boolean {
  const normalized = text.replace(/\s+/g, " ").trim();
  return ABUSIVE_PATTERNS.some((pattern) => pattern.test(normalized));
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

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  timer.unref();
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function callGeminiText(
  systemPrompt: string,
  userPrompt: string,
  apiKey: string,
  model: string,
  timeoutMs: number,
  maxOutputTokens: number,
): Promise<string> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const response = await fetchWithTimeout(
    url,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ parts: [{ text: userPrompt }] }],
        generationConfig: { temperature: 0, maxOutputTokens },
      }),
    },
    timeoutMs,
  );
  if (!response.ok) {
    throw new Error(`Gemini HTTP ${response.status}`);
  }
  const data = (await response.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  const output = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim() ?? "";
  if (!output) {
    throw new Error("Gemini returned empty output");
  }
  return output;
}

async function callGroqText(
  systemPrompt: string,
  userPrompt: string,
  apiKey: string,
  model: string,
  timeoutMs: number,
  maxTokens: number,
): Promise<string> {
  // Reasoning models (e.g. openai/gpt-oss-20b) consume part of max_tokens on internal reasoning.
  // Ensure enough headroom and low reasoning effort so message.content is never empty.
  const isGptOssReasoning = /gpt-oss/i.test(model);
  const bodyPayload: Record<string, unknown> = {
    model,
    messages: [
      { role: "system", content: systemPrompt },
      { role: "user", content: userPrompt },
    ],
    temperature: 0,
    max_tokens: isGptOssReasoning ? Math.max(maxTokens, 512) : Math.max(maxTokens, 256),
  };
  if (isGptOssReasoning) {
    bodyPayload.reasoning_effort = "low";
  }

  const response = await fetchWithTimeout(
    "https://api.groq.com/openai/v1/chat/completions",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(bodyPayload),
    },
    timeoutMs,
  );
  if (!response.ok) {
    throw new Error(`Groq HTTP ${response.status}`);
  }
  const data = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const output = data.choices?.[0]?.message?.content?.trim() ?? "";
  if (!output) {
    throw new Error("Groq returned empty output");
  }
  return output;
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
      const safeError =
        err instanceof Error
          ? err.message
              .replace(/([?&]key=)[^&\s]+/gi, "$1[REDACTED]")
              .replace(/(Bearer\s+)\S+/gi, "$1[REDACTED]")
          : "unknown provider error";
      getLogger().warn(
        { error: safeError, provider: candidate },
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

const MODERATION_SYSTEM_PROMPT =
  "You are a strict cricket fan chat moderator. Reply with exactly one word: ALLOW or BLOCK. " +
  "Reply BLOCK for hate speech, slurs, harassment, threats, explicit sexual content, or severe abuse. " +
  "Reply ALLOW for normal cricket banter, cheering, criticism of shots, or neutral chat.";

export interface ModerateChatOptions extends ProviderCallOptions {
  classifier?: (text: string) => Promise<ModerationDecision>;
}

/**
 * Synchronous chat moderation (2.5s hard timeout).
 * 1) Fast regex pre-filter -> immediate BLOCK.
 * 2) Gemini primary -> Groq optional binary classifier (ALLOW/BLOCK) with circuit breaker.
 * 3) Deterministic ALLOW fallback when no API key is set, circuit is open, or call fails.
 */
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

const COMMENTARY_SYSTEM_PROMPT =
  "You are a crisp, energetic cricket commentator. Write ONE short sentence (max 22 words) describing " +
  "ONLY the provided ball JSON payload. Never invent stats, players, or context not present in the JSON.";

export function buildFallbackCommentary(ball: SerializedBall): string {
  const deliveryLabel =
    ball.ballInOver !== null
      ? `${ball.over - 1}.${ball.ballInOver}`
      : `${ball.scoreSnapshot.oversDisplay}`;
  if (ball.isWicket) {
    const how = ball.wicketType ? ball.wicketType.replace("_", " ") : "out";
    return `WICKET at ${deliveryLabel}! ${ball.batter} is ${how} off ${ball.bowler}. Score: ${ball.scoreSnapshot.runs}/${ball.scoreSnapshot.wickets}.`;
  }
  if (ball.extras.type === "wide") {
    return `Wide ball from ${ball.bowler} (${ball.extras.runs} extra). Score moves to ${ball.scoreSnapshot.runs}/${ball.scoreSnapshot.wickets}.`;
  }
  if (ball.extras.type === "noball") {
    return `No-ball from ${ball.bowler}! ${ball.totalRuns} run${ball.totalRuns === 1 ? "" : "s"} added. Score: ${ball.scoreSnapshot.runs}/${ball.scoreSnapshot.wickets}.`;
  }
  if (ball.runsOffBat === 6) {
    return `SIX! ${ball.batter} launches ${ball.bowler} over the ropes! Score: ${ball.scoreSnapshot.runs}/${ball.scoreSnapshot.wickets}.`;
  }
  if (ball.runsOffBat === 4) {
    return `FOUR! ${ball.batter} finds the boundary off ${ball.bowler}. Score: ${ball.scoreSnapshot.runs}/${ball.scoreSnapshot.wickets}.`;
  }
  if (ball.totalRuns === 0) {
    return `Dot ball at ${deliveryLabel} — tight line from ${ball.bowler} to ${ball.batter}.`;
  }
  if (ball.extras.type === "bye" || ball.extras.type === "legbye") {
    return `${ball.extras.runs} ${ball.extras.type} taken off ${ball.bowler}. Score: ${ball.scoreSnapshot.runs}/${ball.scoreSnapshot.wickets}.`;
  }
  return `${ball.batter} takes ${ball.totalRuns} run${ball.totalRuns === 1 ? "" : "s"} off ${ball.bowler} (${ball.scoreSnapshot.runs}/${ball.scoreSnapshot.wickets}).`;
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

const ASK_SYSTEM_PROMPT =
  "You are Krikbuzz Live's grounded cricket analyst. Answer the user's question strictly using ONLY " +
  "the provided match statistics JSON. Never invent numbers, players, or facts. If the provided JSON " +
  `does not contain enough data to answer the question, reply with exactly: "${INSUFFICIENT_DATA_ANSWER}"`;

export function buildFallbackMatchAnswer(question: string, context: MatchStatsContext): string {
  const q = question.toLowerCase();
  const { match, topBatters, topBowlers, phaseBreakdown, lastSixBalls, fallOfWickets } = context;

  // Explicitly refuse out-of-record topics.
  if (
    /\b(weather|rain|forecast|pitch report|stadium capacity|ticket|salary|age|birthday|wife|umpire|referee|next match|world cup history|odds|betting)\b/.test(
      q,
    )
  ) {
    return INSUFFICIENT_DATA_ANSWER;
  }

  if (/\b(last 6|last six|recent balls|last over|recent deliveries)\b/.test(q)) {
    if (lastSixBalls.length === 0) {
      return INSUFFICIENT_DATA_ANSWER;
    }
    const items = lastSixBalls.map((b) =>
      b.isWicket
        ? `W(${b.batter})`
        : `${b.totalRuns}${b.extras.type !== "none" ? `(${b.extras.type})` : ""}`,
    );
    return `Last ${lastSixBalls.length} ball${lastSixBalls.length === 1 ? "" : "s"}: ${items.join(", ")}. Current score: ${match.score.runs}/${match.score.wickets} (${match.score.oversDisplay}).`;
  }

  if (/\b(fall of wickets|fow|wickets fell|dismissals|who got out)\b/.test(q)) {
    if (fallOfWickets.length === 0) {
      return `No wickets have fallen yet in cycle ${context.cycleId}. Score: ${match.score.runs}/${match.score.wickets} (${match.score.oversDisplay}).`;
    }
    const parts = fallOfWickets.map(
      (w) =>
        `${w.wicketNumber}. ${w.batter} (${w.wicketType ?? "out"} b ${w.bowler}) at ${w.scoreRuns} in over ${w.over}`,
    );
    return `Fall of wickets: ${parts.join("; ")}.`;
  }

  if (/\b(phase|powerplay|middle overs|death overs)\b/.test(q)) {
    const activePhases = phaseBreakdown.filter((p) => p.legalBalls > 0 || p.runs > 0);
    if (activePhases.length === 0) {
      return INSUFFICIENT_DATA_ANSWER;
    }
    const parts = activePhases.map(
      (p) => `${p.phase}: ${p.runs}/${p.wickets} in ${p.oversDisplay} ov`,
    );
    return `Phase breakdown (cycle ${context.cycleId}): ${parts.join(" | ")}.`;
  }

  if (
    /\b(top batter|top batsman|highest scorer|most runs|leading scorer|best batter|batters|batting)\b/.test(
      q,
    )
  ) {
    const top = topBatters[0];
    if (!top) {
      return INSUFFICIENT_DATA_ANSWER;
    }
    const summary = topBatters
      .slice(0, 3)
      .map((b) => `${b.batter} ${b.runs} (${b.balls})`)
      .join(", ");
    return `Top batters: ${summary}. Leader: ${top.batter} with ${top.runs} runs off ${top.balls} balls (SR ${top.strikeRate}).`;
  }

  if (/\b(top bowler|most wickets|leading wicket|best bowler|bowlers|bowling)\b/.test(q)) {
    const top = topBowlers[0];
    if (!top) {
      return INSUFFICIENT_DATA_ANSWER;
    }
    const summary = topBowlers
      .slice(0, 3)
      .map((b) => `${b.bowler} ${b.wickets}/${b.runsConceded} (${b.oversDisplay})`)
      .join(", ");
    return `Top bowlers: ${summary}. Leader: ${top.bowler} with ${top.wickets} wicket${top.wickets === 1 ? "" : "s"} for ${top.runsConceded} runs (econ ${top.economy}).`;
  }

  if (/\b(target|need to win|chase|chasing)\b/.test(q)) {
    if (match.target === null) {
      return `No target has been set yet (${match.battingTeam} are batting in innings ${match.innings} at ${match.score.runs}/${match.score.wickets} in ${match.score.oversDisplay}).`;
    }
    const remaining = Math.max(0, match.target - match.score.runs);
    return `Target is ${match.target}. ${match.battingTeam} are ${match.score.runs}/${match.score.wickets} (${match.score.oversDisplay}) and need ${remaining} more run${remaining === 1 ? "" : "s"}.`;
  }

  if (/\b(score|scorecard|run rate|overs|status|winning|who is batting|innings)\b/.test(q)) {
    const targetNote = match.target !== null ? ` chasing ${match.target}` : "";
    return `${match.battingTeam} are ${match.score.runs}/${match.score.wickets} in ${match.score.oversDisplay} overs (RR ${match.score.runRate}) in innings ${match.innings}${targetNote}.`;
  }

  return INSUFFICIENT_DATA_ANSWER;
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

const INNINGS_SUMMARY_SYSTEM_PROMPT =
  "You are a cricket analyst summarizing a completed innings using ONLY the provided JSON. " +
  "Return a JSON array of EXACTLY 3 concise highlight strings (max 22 words each). " +
  'Example: ["Highlight 1.", "Highlight 2.", "Highlight 3."]';

export function buildFallbackInningsHighlights(
  context: InningsSummaryContext,
): [string, string, string] {
  const h1 = `${context.battingTeam} posted ${context.totalRuns}/${context.wickets} in ${context.oversDisplay} overs (RR ${context.runRate}).`;
  const topBatter = context.topBatters[0];
  const h2 = topBatter
    ? `${topBatter.batter} led the batting with ${topBatter.runs} off ${topBatter.balls} balls (${topBatter.fours}x4, ${topBatter.sixes}x6).`
    : `No batter statistics were recorded for innings ${context.innings}.`;
  const topBowler = context.topBowlers[0];
  const h3 = topBowler
    ? `${topBowler.bowler} headed the attack with ${topBowler.wickets}/${topBowler.runsConceded} in ${topBowler.oversDisplay} overs (econ ${topBowler.economy}).`
    : `${context.fallOfWickets.length} wicket${context.fallOfWickets.length === 1 ? "" : "s"} fell across the innings.`;
  return [h1, h2, h3];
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
      (async (matchId, seq, text) => {
        await Ball.updateOne({ matchId, seq }, { $set: { commentary: text } });
      });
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
      (async (matchId, summary) => {
        await Match.updateOne({ matchId }, { $push: { inningsSummaries: summary } });
      });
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
