import { getEnv } from "../../config/env";
import { ballRepository } from "../../repositories/ball.repo";
import type { MatchEventEnvelope, SerializedBall } from "../../types";
import { publishMatchEvent } from "../pubsub.service";
import { COMMENTARY_SYSTEM_PROMPT } from "./prompts";
import {
  runWithProviderFallback,
  type AiProvider,
  type ProviderCallOptions,
} from "./providerRunner";
import { buildFallbackCommentary } from "./providers/fallback.provider";
import { BoundedAsyncQueue } from "./queue";

export interface CommentaryResult {
  text: string;
  source: AiProvider;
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
