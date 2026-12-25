import type http from "node:http";
import { WebSocket, WebSocketServer } from "ws";
import { z } from "zod";
import { getEnv } from "../config/env";
import { getLogger } from "../config/logger";
import { Ball, type IBall } from "../models/Ball";
import { Match, type IMatch } from "../models/Match";
import { metrics } from "../services/metrics";
import type { MatchEventEnvelope } from "../services/pubsub";
import {
  flattenBallEvent,
  serializeBall,
  serializeMatch,
  type FlatBallWsMessage,
} from "../services/scoring";

const wsHandshakeQuerySchema = z.object({
  matchId: z
    .string()
    .trim()
    .min(1, "matchId is required")
    .max(64, "matchId is too long")
    .regex(/^[a-zA-Z0-9_-]+$/, "matchId contains invalid characters"),
  since: z.preprocess(
    (value) => {
      if (value === undefined || value === null || value === "") {
        return undefined;
      }
      return value;
    },
    z.coerce.number().int().min(0).optional(),
  ),
});

export interface WsHubStore {
  findMatch(matchId: string): Promise<IMatch | null>;
  findBallsSince(matchId: string, since: number): Promise<IBall[]>;
  findLastBallsForCycle(matchId: string, cycleId: number, limit: number): Promise<IBall[]>;
}

export class MongooseWsHubStore implements WsHubStore {
  async findMatch(matchId: string): Promise<IMatch | null> {
    return Match.findOne({ matchId }).lean<IMatch>();
  }

  async findBallsSince(matchId: string, since: number): Promise<IBall[]> {
    return Ball.find({ matchId, seq: { $gt: since } })
      .sort({ seq: 1 })
      .lean<IBall[]>();
  }

  async findLastBallsForCycle(matchId: string, cycleId: number, limit: number): Promise<IBall[]> {
    const recentDesc = await Ball.find({ matchId, cycleId })
      .sort({ seq: -1 })
      .limit(limit)
      .lean<IBall[]>();
    return recentDesc.reverse();
  }
}

type ClientPhase = "syncing" | "live";

interface ClientState {
  ws: WebSocket;
  matchId: string;
  phase: ClientPhase;
  buffer: MatchEventEnvelope[];
  lastSentBallSeq: number;
  isAlive: boolean;
}

export interface MatchWsHubOptions {
  store?: WsHubStore;
  heartbeatIntervalMs?: number;
  maxBufferSize?: number;
  path?: string;
}

export function formatWsEvent(envelope: MatchEventEnvelope): FlatBallWsMessage | Record<string, unknown> {
  if (envelope.type === "ball") {
    return flattenBallEvent(envelope.matchId, envelope.seq, envelope.payload);
  }
  const {
    type: _ignoredType,
    seq: _ignoredSeq,
    matchId: _ignoredMatchId,
    ...rest
  } = envelope.payload;
  return {
    type: envelope.type,
    seq: envelope.seq,
    matchId: envelope.matchId,
    ...rest,
  };
}

export class MatchWsHub {
  private readonly store: WsHubStore;
  private readonly heartbeatIntervalMs: number;
  private readonly maxBufferSize: number;
  private readonly path: string;

  private wss: WebSocketServer | null = null;
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private readonly rooms = new Map<string, Set<ClientState>>();
  private readonly clients = new Set<ClientState>();

  constructor(options: MatchWsHubOptions = {}) {
    const env = getEnv();
    this.store = options.store ?? new MongooseWsHubStore();
    this.heartbeatIntervalMs = options.heartbeatIntervalMs ?? env.WS_HEARTBEAT_INTERVAL_MS;
    this.maxBufferSize = options.maxBufferSize ?? env.WS_MAX_BUFFER_SIZE;
    this.path = options.path ?? "/ws";
  }

  attach(server: http.Server): WebSocketServer {
    if (this.wss) {
      return this.wss;
    }

    const wss = new WebSocketServer({ server, path: this.path });
    this.wss = wss;

    wss.on("connection", (ws, req) => {
      void this.handleConnection(ws, req);
    });

    wss.on("error", (err) => {
      getLogger().error({ err }, "WebSocket server error");
    });

    this.heartbeatTimer = setInterval(() => {
      this.runHeartbeat();
    }, this.heartbeatIntervalMs);
    this.heartbeatTimer.unref();

    getLogger().info(
      { path: this.path, heartbeatIntervalMs: this.heartbeatIntervalMs },
      "WebSocket hub attached",
    );
    return wss;
  }

  getActiveConnectionCount(): number {
    return this.clients.size;
  }

  broadcastEvent(envelope: MatchEventEnvelope): number {
    const room = this.rooms.get(envelope.matchId);
    if (!room || room.size === 0) {
      return 0;
    }

    const wirePayload = formatWsEvent(envelope);
    const serialized = JSON.stringify(wirePayload);
    const startedAt = Date.now();
    let delivered = 0;

    for (const client of room) {
      if (client.ws.readyState !== WebSocket.OPEN) {
        continue;
      }

      if (client.phase === "syncing") {
        this.enqueueBuffer(client, envelope);
        continue;
      }

      if (envelope.type === "ball") {
        if (envelope.seq <= client.lastSentBallSeq) {
          continue;
        }
        client.lastSentBallSeq = envelope.seq;
      }

      if (this.safeSendRaw(client.ws, serialized)) {
        delivered += 1;
      }
    }

    if (delivered > 0) {
      const latencyMs =
        typeof envelope.publishedAt === "number"
          ? Math.max(0, Date.now() - envelope.publishedAt)
          : Math.max(0, Date.now() - startedAt);
      metrics.recordFanOutLatency(latencyMs);
    }

    return delivered;
  }

  async close(): Promise<void> {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }

    for (const client of [...this.clients]) {
      try {
        if (
          client.ws.readyState === WebSocket.OPEN ||
          client.ws.readyState === WebSocket.CONNECTING
        ) {
          client.ws.close(1001, "Server shutting down");
        }
      } catch {
        client.ws.terminate();
      }
    }

    this.rooms.clear();
    this.clients.clear();
    metrics.setActiveWsConnections(0);

    if (!this.wss) {
      return;
    }

    const wss = this.wss;
    this.wss = null;
    await new Promise<void>((resolve) => {
      wss.close(() => resolve());
    });
    getLogger().info("WebSocket hub closed cleanly");
  }

  private async handleConnection(ws: WebSocket, req: http.IncomingMessage): Promise<void> {
    const logger = getLogger();

    let url: URL;
    try {
      url = new URL(req.url ?? this.path, "http://localhost");
    } catch {
      ws.close(1008, "Invalid WebSocket URL");
      return;
    }

    const parsed = wsHandshakeQuerySchema.safeParse({
      matchId: url.searchParams.get("matchId") ?? undefined,
      since: url.searchParams.get("since") ?? undefined,
    });

    if (!parsed.success) {
      logger.warn({ issues: parsed.error.issues }, "Rejected WebSocket handshake");
      ws.close(1008, "Invalid handshake query parameters");
      return;
    }

    const { matchId, since } = parsed.data;
    const state: ClientState = {
      ws,
      matchId,
      phase: "syncing",
      buffer: [],
      lastSentBallSeq: -1,
      isAlive: true,
    };

    this.registerClient(state);

    ws.on("pong", () => {
      state.isAlive = true;
    });

    ws.on("close", () => {
      this.unregisterClient(state);
    });

    ws.on("error", (err) => {
      logger.warn({ err, matchId }, "WebSocket client error");
      this.unregisterClient(state);
    });

    try {
      const match = await this.store.findMatch(matchId);
      if (!match) {
        this.unregisterClient(state);
        if (ws.readyState === WebSocket.OPEN) {
          ws.close(1008, "Match not found");
        }
        return;
      }

      if (ws.readyState !== WebSocket.OPEN) {
        this.unregisterClient(state);
        return;
      }

      let lastReplayedSeq: number;

      if (since !== undefined) {
        lastReplayedSeq = since;
        if (since < match.lastSeq) {
          const replayBalls = await this.store.findBallsSince(matchId, since);
          for (const ball of replayBalls) {
            const msg = flattenBallEvent(
              matchId,
              ball.seq,
              serializeBall(ball) as unknown as Record<string, unknown>,
            );
            this.safeSendJson(ws, msg);
            if (ball.seq > lastReplayedSeq) {
              lastReplayedSeq = ball.seq;
            }
          }
        }
      } else {
        const snapshotMatch = serializeMatch(match);
        this.safeSendJson(ws, {
          type: "snapshot",
          match: snapshotMatch,
        });

        const recentBalls = await this.store.findLastBallsForCycle(
          matchId,
          match.currentCycleId,
          20,
        );
        let highestBallSeq = match.lastSeq;
        for (const ball of recentBalls) {
          const msg = flattenBallEvent(
            matchId,
            ball.seq,
            serializeBall(ball) as unknown as Record<string, unknown>,
          );
          this.safeSendJson(ws, msg);
          if (ball.seq > highestBallSeq) {
            highestBallSeq = ball.seq;
          }
        }
        lastReplayedSeq = highestBallSeq;
      }

      state.lastSentBallSeq = lastReplayedSeq;

      // Flush buffered live events arrived during replay, deduplicated strictly by seq.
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
        this.safeSendJson(ws, formatWsEvent(envelope));
      }

      state.phase = "live";
    } catch (err) {
      logger.error({ err, matchId }, "WebSocket replay failed");
      this.unregisterClient(state);
      if (ws.readyState === WebSocket.OPEN) {
        ws.close(1011, "Failed to synchronize match stream");
      }
    }
  }

  private enqueueBuffer(client: ClientState, envelope: MatchEventEnvelope): void {
    if (client.buffer.length >= this.maxBufferSize) {
      getLogger().warn(
        { matchId: client.matchId, maxBufferSize: this.maxBufferSize },
        "WebSocket sync buffer full; closing slow client",
      );
      this.unregisterClient(client);
      if (client.ws.readyState === WebSocket.OPEN) {
        client.ws.close(1013, "Client buffer overflow");
      }
      return;
    }
    client.buffer.push(envelope);
  }

  private runHeartbeat(): void {
    for (const client of [...this.clients]) {
      if (client.ws.readyState !== WebSocket.OPEN) {
        this.unregisterClient(client);
        continue;
      }
      if (!client.isAlive) {
        getLogger().debug({ matchId: client.matchId }, "Reaping unresponsive WebSocket client");
        this.unregisterClient(client);
        client.ws.terminate();
        continue;
      }
      client.isAlive = false;
      try {
        client.ws.ping();
      } catch {
        this.unregisterClient(client);
        client.ws.terminate();
      }
    }
  }

  private registerClient(state: ClientState): void {
    this.clients.add(state);
    let room = this.rooms.get(state.matchId);
    if (!room) {
      room = new Set<ClientState>();
      this.rooms.set(state.matchId, room);
    }
    room.add(state);
    metrics.setActiveWsConnections(this.clients.size);
  }

  private unregisterClient(state: ClientState): void {
    if (!this.clients.delete(state)) {
      return;
    }
    const room = this.rooms.get(state.matchId);
    if (room) {
      room.delete(state);
      if (room.size === 0) {
        this.rooms.delete(state.matchId);
      }
    }
    metrics.setActiveWsConnections(this.clients.size);
  }

  private safeSendJson(ws: WebSocket, payload: unknown): boolean {
    return this.safeSendRaw(ws, JSON.stringify(payload));
  }

  private safeSendRaw(ws: WebSocket, serialized: string): boolean {
    if (ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    try {
      ws.send(serialized);
      return true;
    } catch {
      return false;
    }
  }
}
