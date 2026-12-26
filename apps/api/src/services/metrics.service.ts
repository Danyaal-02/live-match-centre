import { collectDefaultMetrics, Counter, Gauge, Histogram, Registry } from "prom-client";
import { MAX_LATENCY_SAMPLES } from "../config/constants";
import { getEnv } from "../config/env";
import { computePercentile } from "../utils/time";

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

  private readonly promRegistry: Registry;
  private readonly wsActiveGauge: Gauge;
  private readonly fanOutHistogram: Histogram;
  private readonly moderationBlocksCounter: Counter;
  private readonly aiFallbacksCounter: Counter;

  constructor() {
    this.promRegistry = new Registry();
    collectDefaultMetrics({ register: this.promRegistry, prefix: "krikbuzz_" });

    this.wsActiveGauge = new Gauge({
      name: "krikbuzz_ws_active_connections",
      help: "Number of active WebSocket connections on this API instance",
      labelNames: ["instance"] as const,
      registers: [this.promRegistry],
    });

    this.fanOutHistogram = new Histogram({
      name: "krikbuzz_ws_fanout_latency_ms",
      help: "Redis pub/sub to local WebSocket fan-out latency in milliseconds",
      buckets: [5, 10, 25, 50, 100, 250, 500, 1000],
      registers: [this.promRegistry],
    });

    this.moderationBlocksCounter = new Counter({
      name: "krikbuzz_moderation_blocks_total",
      help: "Total chat messages blocked by moderation",
      registers: [this.promRegistry],
    });

    this.aiFallbacksCounter = new Counter({
      name: "krikbuzz_ai_fallbacks_total",
      help: "Total AI requests routed to deterministic fallback",
      registers: [this.promRegistry],
    });
  }

  get prometheusContentType(): string {
    return this.promRegistry.contentType;
  }

  setActiveWsConnections(count: number): void {
    const safeCount = Math.max(0, count);
    this.activeWsConnections = safeCount;
    this.wsActiveGauge.set({ instance: getEnv().INSTANCE_ID }, safeCount);
  }

  recordFanOutLatency(latencyMs: number): void {
    if (!Number.isFinite(latencyMs) || latencyMs < 0) {
      return;
    }
    this.fanOutLatencies.push(latencyMs);
    if (this.fanOutLatencies.length > MAX_LATENCY_SAMPLES) {
      this.fanOutLatencies.shift();
    }
    this.fanOutHistogram.observe(latencyMs);
  }

  incrementModerationBlocks(): void {
    this.moderationBlocks += 1;
    this.moderationBlocksCounter.inc();
  }

  incrementAiFallbacks(): void {
    this.aiFallbacks += 1;
    this.aiFallbacksCounter.inc();
  }

  reset(): void {
    this.activeWsConnections = 0;
    this.moderationBlocks = 0;
    this.aiFallbacks = 0;
    this.fanOutLatencies.length = 0;
    this.promRegistry.resetMetrics();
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

  async renderPrometheus(): Promise<string> {
    this.wsActiveGauge.set({ instance: getEnv().INSTANCE_ID }, this.activeWsConnections);
    return this.promRegistry.metrics();
  }
}

export const metrics = new MetricsRegistry();
