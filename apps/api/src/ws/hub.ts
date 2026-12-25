import type http from "node:http";
import { WebSocket, WebSocketServer } from "ws";
import { WS_CLOSE_CODES } from "../config/constants";
import { getEnv } from "../config/env";
import { getLogger } from "../config/logger";
import type { IBall } from "../models/Ball";
import type { IMatch } from "../models/Match";
import { ballRepository } from "../repositories/ball.repo";
import { matchRepository } from "../repositories/match.repo";
import { wsHandshakeQuerySchema } from "../schemas/ws.schema";
import { metrics } from "../services/metrics.service";
import type { MatchEventEnvelope } from "../types";
import { WsHeartbeat } from "./heartbeat";
import {
  enqueueClientBuffer,
  synchronizeClient,
  type ReplayClientState,
  type WsHubStore,
} from "./replay";
import { formatWsEvent } from "./serializer";

export { formatWsEvent };
export type { WsHubStore };

export class MongooseWsHubStore implements WsHubStore {
  findMatch(matchId: string): Promise<IMatch | null> {
    return matchRepository.findByMatchId(matchId);
  }

  findBallsSince(matchId: string, since: number): Promise<IBall[]> {
    return ballRepository.findSince(matchId, since);
  }

  findLastBallsForCycle(matchId: string, cycleId: number, limit: number): Promise<IBall[]> {
    return ballRepository.findLastForCycle(matchId, cycleId, limit);
  }
}

export interface MatchWsHubOptions {
  store?: WsHubStore;
  heartbeatIntervalMs?: number;
  maxBufferSize?: number;
  path?: string;
}

export class MatchWsHub {
  private readonly store: WsHubStore;
  private readonly heartbeatIntervalMs: number;
  private readonly maxBufferSize: number;
  private readonly path: string;

  private wss: WebSocketServer | null = null;
  private readonly heartbeat: WsHeartbeat;
  private readonly rooms = new Map<string, Set<ReplayClientState>>();
  private readonly clients = new Set<ReplayClientState>();

  constructor(options: MatchWsHubOptions = {}) {
    const env = getEnv();
    this.store = options.store ?? new MongooseWsHubStore();
    this.heartbeatIntervalMs = options.heartbeatIntervalMs ?? env.WS_HEARTBEAT_INTERVAL_MS;
    this.maxBufferSize = options.maxBufferSize ?? env.WS_MAX_BUFFER_SIZE;
    this.path = options.path ?? "/ws";
    this.heartbeat = new WsHeartbeat(
      this.heartbeatIntervalMs,
      () => this.clients,
      (client) => this.unregisterClient(client as ReplayClientState),
    );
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

    this.heartbeat.start();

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
        enqueueClientBuffer(client, envelope, this.maxBufferSize, (c) => this.unregisterClient(c));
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
    this.heartbeat.stop();

    for (const client of [...this.clients]) {
      try {
        if (
          client.ws.readyState === WebSocket.OPEN ||
          client.ws.readyState === WebSocket.CONNECTING
        ) {
          client.ws.close(WS_CLOSE_CODES.GOING_AWAY, "Server shutting down");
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
      ws.close(WS_CLOSE_CODES.POLICY_VIOLATION, "Invalid WebSocket URL");
      return;
    }

    const parsed = wsHandshakeQuerySchema.safeParse({
      matchId: url.searchParams.get("matchId") ?? undefined,
      since: url.searchParams.get("since") ?? undefined,
    });

    if (!parsed.success) {
      logger.warn({ issues: parsed.error.issues }, "Rejected WebSocket handshake");
      ws.close(WS_CLOSE_CODES.POLICY_VIOLATION, "Invalid handshake query parameters");
      return;
    }

    const { matchId, since } = parsed.data;
    const state: ReplayClientState = {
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
          ws.close(WS_CLOSE_CODES.POLICY_VIOLATION, "Match not found");
        }
        return;
      }

      if (ws.readyState !== WebSocket.OPEN) {
        this.unregisterClient(state);
        return;
      }

      await synchronizeClient(state, match, since, this.store, (socket, payload) =>
        this.safeSendJson(socket, payload),
      );
    } catch (err) {
      logger.error({ err, matchId }, "WebSocket replay failed");
      this.unregisterClient(state);
      if (ws.readyState === WebSocket.OPEN) {
        ws.close(WS_CLOSE_CODES.INTERNAL_ERROR, "Failed to synchronize match stream");
      }
    }
  }

  private registerClient(state: ReplayClientState): void {
    this.clients.add(state);
    let room = this.rooms.get(state.matchId);
    if (!room) {
      room = new Set<ReplayClientState>();
      this.rooms.set(state.matchId, room);
    }
    room.add(state);
    metrics.setActiveWsConnections(this.clients.size);
  }

  private unregisterClient(state: ReplayClientState): void {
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
