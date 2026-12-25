import { getEnv } from "../../config/env";
import { getLogger } from "../../config/logger";
import type { InningsNumber } from "../../models/Match";
import { matchRepository } from "../../repositories/match.repo";
import type { MatchEventEnvelope } from "../../types";
import { publishMatchEvent } from "../pubsub.service";
import { MatchStatsService, type InningsSummaryContext } from "../stats.service";
import { INNINGS_SUMMARY_SYSTEM_PROMPT } from "./prompts";
import {
  runWithProviderFallback,
  type AiProvider,
  type ProviderCallOptions,
} from "./providerRunner";
import { buildFallbackInningsHighlights } from "./providers/fallback.provider";

export interface InningsSummaryResult {
  highlights: [string, string, string];
  source: AiProvider;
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
