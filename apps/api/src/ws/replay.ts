import { WebSocket } from "ws";
import { DEFAULT_SNAPSHOT_BALL_LIMIT, WS_CLOSE_CODES } from "../config/constants";
import { getLogger } from "../config/logger";
import type { IBall } from "../models/Ball";
import type { IMatch } from "../models/Match";
import type { MatchEventEnvelope } from "../types";
import { flattenBallEvent, formatWsEvent, serializeBall, serializeMatch } from "./serializer";

export type ClientPhase = "syncing" | "live";

export interface ReplayClientState {
  ws: WebSocket;
  matchId: string;
  phase: ClientPhase;
  buffer: MatchEventEnvelope[];
  lastSentBallSeq: number;
  isAlive: boolean;
}

export interface WsHubStore {
  findMatch(matchId: string): Promise<IMatch | null>;
  findBallsSince(matchId: string, since: number): Promise<IBall[]>;
  findLastBallsForCycle(matchId: string, cycleId: number, limit: number): Promise<IBall[]>;
}

export function enqueueClientBuffer(
  client: ReplayClientState,
  envelope: MatchEventEnvelope,
  maxBufferSize: number,
  onOverflow: (client: ReplayClientState) => void,
): void {
  if (client.buffer.length >= maxBufferSize) {
    getLogger().warn(
      { matchId: client.matchId, maxBufferSize },
      "WebSocket sync buffer full; closing slow client",
    );
    onOverflow(client);
    if (client.ws.readyState === WebSocket.OPEN) {
      client.ws.close(WS_CLOSE_CODES.TRY_AGAIN_LATER, "Client buffer overflow");
    }
    return;
  }
  client.buffer.push(envelope);
}

export async function synchronizeClient(
  state: ReplayClientState,
  match: IMatch,
  since: number | undefined,
  store: WsHubStore,
  safeSendJson: (ws: WebSocket, payload: unknown) => boolean,
): Promise<void> {
  const { ws, matchId } = state;
  let lastReplayedSeq: number;

  if (since !== undefined) {
    lastReplayedSeq = since;
    if (since < match.lastSeq) {
      const replayBalls = await store.findBallsSince(matchId, since);
      for (const ball of replayBalls) {
        const msg = flattenBallEvent(
          matchId,
          ball.seq,
          serializeBall(ball) as unknown as Record<string, unknown>,
        );
        safeSendJson(ws, msg);
        if (ball.seq > lastReplayedSeq) {
          lastReplayedSeq = ball.seq;
        }
      }
    }
  } else {
    safeSendJson(ws, {
      type: "snapshot",
      match: serializeMatch(match),
    });

    const recentBalls = await store.findLastBallsForCycle(
      matchId,
      match.currentCycleId,
      DEFAULT_SNAPSHOT_BALL_LIMIT,
    );
    let highestBallSeq = match.lastSeq;
    for (const ball of recentBalls) {
      const msg = flattenBallEvent(
        matchId,
        ball.seq,
        serializeBall(ball) as unknown as Record<string, unknown>,
      );
      safeSendJson(ws, msg);
      if (ball.seq > highestBallSeq) {
        highestBallSeq = ball.seq;
      }
    }
    lastReplayedSeq = highestBallSeq;
  }

  state.lastSentBallSeq = lastReplayedSeq;

  const pending = state.buffer.splice(0, state.buffer.length);
  for (const envelope of pending) {
    if (ws.readyState !== WebSocket.OPEN) {
      break;
    }
    if (envelope.type === "ball") {
      if (envelope.seq <= state.lastSentBallSeq) {
        continue;
      }
      state.lastSentBallSeq = envelope.seq;
    } else if (envelope.seq < lastReplayedSeq) {
      continue;
    }
    safeSendJson(ws, formatWsEvent(envelope));
  }

  state.phase = "live";
}
