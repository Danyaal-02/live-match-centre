import { WebSocket } from "ws";
import { getLogger } from "../config/logger";

export interface HeartbeatClient {
  ws: WebSocket;
  matchId: string;
  isAlive: boolean;
}

export class WsHeartbeat {
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly intervalMs: number,
    private readonly getClients: () => Iterable<HeartbeatClient>,
    private readonly onDisconnect: (client: HeartbeatClient) => void,
  ) {}

  start(): void {
    if (this.timer) {
      return;
    }
    this.timer = setInterval(() => {
      this.tick();
    }, this.intervalMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private tick(): void {
    for (const client of [...this.getClients()]) {
      if (client.ws.readyState !== WebSocket.OPEN) {
        this.onDisconnect(client);
        continue;
      }
      if (!client.isAlive) {
        getLogger().debug({ matchId: client.matchId }, "Reaping unresponsive WebSocket client");
        this.onDisconnect(client);
        client.ws.terminate();
        continue;
      }
      client.isAlive = false;
      try {
        client.ws.ping();
      } catch {
        this.onDisconnect(client);
        client.ws.terminate();
      }
    }
  }
}
