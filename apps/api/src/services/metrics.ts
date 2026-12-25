import { getEnv } from "../config/env";

const MAX_LATENCY_SAMPLES = 500;

export interface MetricsSnapshot {
  instanceId: string;
  ws: {
    activeConnections: number;
  };
  fanOutLatencyMs: {
    p50: number;
    p95: number;
    p99: number;
    samples: number;
  };
  moderationBlocks: number;
  aiFallbacks: number;
  uptimeSeconds: number;
}

class MetricsRegistry {
  private activeWsConnections = 0;
  private moderationBlocks = 0;
  private aiFallbacks = 0;
  private readonly fanOutLatencies: number[] = [];

  setActiveWsConnections(count: number): void {
    this.activeWsConnections = Math.max(0, count);
  }

  incrementActiveWsConnections(): void {
    this.activeWsConnections += 1;
  }

  decrementActiveWsConnections(): void {
    this.activeWsConnections = Math.max(0, this.activeWsConnections - 1);
  }

  recordFanOutLatency(latencyMs: number): void {
    if (!Number.isFinite(latencyMs) || latencyMs < 0) {
      return;
    }
    this.fanOutLatencies.push(latencyMs);
    if (this.fanOutLatencies.length > MAX_LATENCY_SAMPLES) {
      this.fanOutLatencies.shift();
    }
  }

  incrementModerationBlocks(): void {
    this.moderationBlocks += 1;
  }

  incrementAiFallbacks(): void {
    this.aiFallbacks += 1;
  }

  reset(): void {
    this.activeWsConnections = 0;
    this.moderationBlocks = 0;
    this.aiFallbacks = 0;
    this.fanOutLatencies.length = 0;
  }

  snapshot(): MetricsSnapshot {
    const sorted = [...this.fanOutLatencies].sort((a, b) => a - b);
    return {
      instanceId: getEnv().INSTANCE_ID,
      ws: {
        activeConnections: this.activeWsConnections,
      },
      fanOutLatencyMs: {
        p50: computePercentile(sorted, 50),
        p95: computePercentile(sorted, 95),
        p99: computePercentile(sorted, 99),
        samples: sorted.length,
      },
      moderationBlocks: this.moderationBlocks,
      aiFallbacks: this.aiFallbacks,
      uptimeSeconds: Math.floor(process.uptime()),
    };
  }
}

function computePercentile(sorted: number[], percentile: number): number {
  if (sorted.length === 0) {
    return 0;
  }
  const index = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil((percentile / 100) * sorted.length) - 1),
  );
  return Number((sorted[index] ?? 0).toFixed(2));
}

export const metrics = new MetricsRegistry();
