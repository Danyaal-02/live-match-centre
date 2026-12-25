/**
 * 50-client cross-instance WebSocket latency & completeness load test (Milestone 6).
 *
 * Requires api-1 (:4001) and api-2 (:4002) running against MongoDB + Redis.
 * Usage: npm run test:ws-load --workspace=@krikbuzz/api
 */
import assert from "node:assert/strict";
import path from "node:path";
import dotenv from "dotenv";
import WebSocket from "ws";

dotenv.config({ path: path.resolve(process.cwd(), ".env") });
dotenv.config({ path: path.resolve(__dirname, "../../../../.env") });
dotenv.config({ path: path.resolve(process.cwd(), "../../.env") });

const API1_HTTP = process.env.LOAD_API1_HTTP || "http://localhost:4001";
const API2_HTTP = process.env.LOAD_API2_HTTP || "http://localhost:4002";
const API1_WS = process.env.LOAD_API1_WS || "ws://localhost:4001/ws";
const API2_WS = process.env.LOAD_API2_WS || "ws://localhost:4002/ws";
const MATCH_ID = "demo";
const CLIENTS_PER_INSTANCE = 25;
const TOTAL_CLIENTS = CLIENTS_PER_INSTANCE * 2;
const BALLS_TO_TRIGGER = 10;
const LATENCY_SLO_MS = 1000;

interface BallMsg {
  type: string;
  seq: number;
  matchId: string;
  [key: string]: unknown;
}

interface ClientState {
  id: number;
  instance: "api-1" | "api-2";
  ws: WebSocket;
  seqs: number[];
  arrivalBySeq: Map<number, number>;
  flatValid: boolean;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number((sorted[idx] ?? 0).toFixed(2));
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchJson<T>(url: string, init?: RequestInit): Promise<{ status: number; body: T }> {
  const res = await fetch(url, init);
  const body = (await res.json()) as T;
  return { status: res.status, body };
}

function openClient(id: number, instance: "api-1" | "api-2", url: string): Promise<ClientState> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const state: ClientState = {
      id,
      instance,
      ws,
      seqs: [],
      arrivalBySeq: new Map(),
      flatValid: true,
    };

    const timeout = setTimeout(() => {
      ws.terminate();
      reject(new Error(`Client ${id} (${instance}) open timeout`));
    }, 8000);

    ws.on("message", (raw) => {
      let msg: BallMsg;
      try {
        msg = JSON.parse(raw.toString()) as BallMsg;
      } catch {
        return;
      }
      if (msg.type === "ball") {
        const now = performance.now();
        if (typeof msg.seq !== "number" || msg.matchId !== MATCH_ID || "payload" in msg) {
          state.flatValid = false;
        }
        state.seqs.push(msg.seq);
        if (!state.arrivalBySeq.has(msg.seq)) {
          state.arrivalBySeq.set(msg.seq, now);
        }
      }
    });

    ws.once("open", () => {
      clearTimeout(timeout);
      resolve(state);
    });
    ws.once("error", (err) => {
      clearTimeout(timeout);
      reject(err);
    });
  });
}

async function main(): Promise<void> {
  const adminEmail = process.env.ADMIN_EMAIL;
  const adminPassword = process.env.ADMIN_PASSWORD;
  assert.ok(adminEmail && adminPassword, "ADMIN_EMAIL and ADMIN_PASSWORD must be configured in .env");

  const login = await fetchJson<{ token: string }>(`${API1_HTTP}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: adminEmail, password: adminPassword }),
  });
  assert.equal(login.status, 200, "Admin login failed");
  const token = login.body.token;
  const authHeaders = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${token}`,
  };

  let clients: ClientState[] = [];
  let pausedByTest = false;

  try {
    // Pause cluster simulator so only our triggered balls flow during measurement.
    const stopRes = await fetchJson<{ paused: boolean }>(`${API1_HTTP}/api/matches/${MATCH_ID}/simulate`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ action: "stop" }),
    });
    assert.equal(stopRes.status, 200);
    pausedByTest = true;
    await sleep(4200); // Allow any remote leader tick to observe paused flag and release lock.

    const matchesRes = await fetchJson<{ matches: Array<{ matchId: string; lastSeq: number }> }>(
      `${API1_HTTP}/api/matches`,
    );
    const demo = matchesRes.body.matches.find((m) => m.matchId === MATCH_ID);
    assert.ok(demo, "demo match not found");
    const baselineSeq = demo.lastSeq;

    // Connect 50 clients (25 on api-1, 25 on api-2) subscribed strictly after baselineSeq.
    clients = await Promise.all([
      ...Array.from({ length: CLIENTS_PER_INSTANCE }, (_, i) =>
        openClient(i + 1, "api-1", `${API1_WS}?matchId=${MATCH_ID}&since=${baselineSeq}`),
      ),
      ...Array.from({ length: CLIENTS_PER_INSTANCE }, (_, i) =>
        openClient(
          CLIENTS_PER_INSTANCE + i + 1,
          "api-2",
          `${API2_WS}?matchId=${MATCH_ID}&since=${baselineSeq}`,
        ),
      ),
    ]);
    await sleep(300);

    // Check activeConnections metrics on both instances.
    const m1Before = (await fetchJson<{ ws: { activeConnections: number } }>(`${API1_HTTP}/api/metrics`)).body;
    const m2Before = (await fetchJson<{ ws: { activeConnections: number } }>(`${API2_HTTP}/api/metrics`)).body;
    assert.ok(
      m1Before.ws.activeConnections >= CLIENTS_PER_INSTANCE,
      `Expected >=${CLIENTS_PER_INSTANCE} WS on api-1, got ${m1Before.ws.activeConnections}`,
    );
    assert.ok(
      m2Before.ws.activeConnections >= CLIENTS_PER_INSTANCE,
      `Expected >=${CLIENTS_PER_INSTANCE} WS on api-2, got ${m2Before.ws.activeConnections}`,
    );

    // Trigger 10 sequential balls, alternating between api-1 and api-2 as origin publisher.
    const triggeredSeqs: number[] = [];
    const dispatchStartBySeq = new Map<number, number>();
    const allLatenciesMs: number[] = [];
    const crossInstanceLatenciesMs: number[] = [];

    for (let i = 0; i < BALLS_TO_TRIGGER; i += 1) {
      const origin: "api-1" | "api-2" = i % 2 === 0 ? "api-1" : "api-2";
      const base = origin === "api-1" ? API1_HTTP : API2_HTTP;
      const tStart = performance.now();
      const res = await fetchJson<{ ball: { seq: number } }>(`${base}/api/matches/${MATCH_ID}/simulate`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ action: "next" }),
      });
      assert.equal(res.status, 200, `simulate next failed on ${origin}`);
      const seq = res.body.ball.seq;
      triggeredSeqs.push(seq);
      dispatchStartBySeq.set(seq, tStart);

      // Wait until all 50 clients receive this seq (up to 5s).
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline) {
        const count = clients.filter((c) => c.arrivalBySeq.has(seq)).length;
        if (count === TOTAL_CLIENTS) break;
        await sleep(15);
      }

      for (const c of clients) {
        const arrivedAt = c.arrivalBySeq.get(seq);
        if (arrivedAt !== undefined) {
          const latency = Math.max(0, arrivedAt - tStart);
          allLatenciesMs.push(latency);
          if (c.instance !== origin) {
            crossInstanceLatenciesMs.push(latency);
          }
        }
      }
    }

    // Verify completeness, ordering, monotonicity, and flat payload shape.
    const expectedDeliveries = TOTAL_CLIENTS * BALLS_TO_TRIGGER;
    let totalReceived = 0;
    let api1Received = 0;
    let api2Received = 0;
    let orderingFailures = 0;
    let flatFailures = 0;

    for (const c of clients) {
      if (!c.flatValid) flatFailures += 1;
      totalReceived += c.seqs.length;
      if (c.instance === "api-1") api1Received += c.seqs.length;
      else api2Received += c.seqs.length;
      const exactMatch =
        c.seqs.length === triggeredSeqs.length &&
        c.seqs.every((seq, idx) => seq === triggeredSeqs[idx]);
      if (!exactMatch) orderingFailures += 1;
    }

    const sortedAll = [...allLatenciesMs].sort((a, b) => a - b);
    const sortedCross = [...crossInstanceLatenciesMs].sort((a, b) => a - b);
    const allP50 = percentile(sortedAll, 50);
    const allP95 = percentile(sortedAll, 95);
    const allP99 = percentile(sortedAll, 99);
    const crossP50 = percentile(sortedCross, 50);
    const crossP95 = percentile(sortedCross, 95);
    const crossP99 = percentile(sortedCross, 99);

    const m1After = (
      await fetchJson<{ ws: { activeConnections: number }; fanOutLatencyMs: { p50: number; p95: number; p99: number; samples: number } }>(
        `${API1_HTTP}/api/metrics`,
      )
    ).body;
    const m2After = (
      await fetchJson<{ ws: { activeConnections: number }; fanOutLatencyMs: { p50: number; p95: number; p99: number; samples: number } }>(
        `${API2_HTTP}/api/metrics`,
      )
    ).body;

    console.log(
      JSON.stringify(
        {
          clients: TOTAL_CLIENTS,
          split: { api1: CLIENTS_PER_INSTANCE, api2: CLIENTS_PER_INSTANCE },
          ballsTriggered: BALLS_TO_TRIGGER,
          deliveries: `${totalReceived}/${expectedDeliveries}`,
          deliveriesByInstance: {
            api1: `${api1Received}/${CLIENTS_PER_INSTANCE * BALLS_TO_TRIGGER}`,
            api2: `${api2Received}/${CLIENTS_PER_INSTANCE * BALLS_TO_TRIGGER}`,
          },
          orderingFailures,
          flatFailures,
          e2eLatencyMs: { p50: allP50, p95: allP95, p99: allP99 },
          crossInstanceLatencyMs: { p50: crossP50, p95: crossP95, p99: crossP99 },
          serverFanOutMetrics: {
            api1: m1After.fanOutLatencyMs,
            api2: m2After.fanOutLatencyMs,
          },
          activeConnections: {
            api1: m1After.ws.activeConnections,
            api2: m2After.ws.activeConnections,
          },
        },
        null,
        2,
      ),
    );

    assert.equal(totalReceived, expectedDeliveries, "Missing WS deliveries");
    assert.equal(orderingFailures, 0, "Client ordering/gap/duplicate failure");
    assert.equal(flatFailures, 0, "Flat payload contract failure");
    assert.ok(allP99 < LATENCY_SLO_MS, `p99 latency ${allP99}ms exceeded ${LATENCY_SLO_MS}ms SLO`);
  } finally {
    for (const c of clients) {
      if (c.ws.readyState === WebSocket.OPEN || c.ws.readyState === WebSocket.CONNECTING) {
        c.ws.close(1000, "Load test complete");
      }
    }
    if (pausedByTest) {
      await fetch(`${API2_HTTP}/api/matches/${MATCH_ID}/simulate`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ action: "start" }),
      }).catch(() => undefined);
    }
  }
}

main().catch((err) => {
  console.error("WS load test failed:", err);
  process.exit(1);
});
