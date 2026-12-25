import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import { loadEnv } from "../../src/config/env";
import { signAuthToken, verifyAuthToken, requireAuth } from "../../src/middleware/auth";
import { AppError, errorHandler } from "../../src/middleware/errorHandler";
import { requireAdmin } from "../../src/middleware/requireAdmin";
import { validate } from "../../src/middleware/validate";
import { Ball, ChatMessage, Match, Prediction, User } from "../../src/models";
import { metrics } from "../../src/services/metrics.service";

const TEST_ENV: NodeJS.ProcessEnv = {
  NODE_ENV: "test",
  PORT: "4099",
  INSTANCE_ID: "api-test",
  LOG_LEVEL: "silent",
  MONGODB_URI: "mongodb://127.0.0.1:27017/krikbuzz_test",
  REDIS_URL: "redis://127.0.0.1:6379",
  CORS_ORIGINS: "http://localhost:3000,https://krikbuzz.example",
  JWT_SECRET: "super-secret-test-key-that-is-at-least-32-chars",
  JWT_ISSUER: "krikbuzz-live-api",
  JWT_AUDIENCE: "krikbuzz-live-client",
  JWT_EXPIRES_IN: "1h",
  BCRYPT_ROUNDS: "10",
  ADMIN_NAME: "Test Admin",
  ADMIN_EMAIL: "Admin@Krikbuzz.Local",
  ADMIN_PASSWORD: "AdminPassword123!",
};

function createMockRes() {
  const res = {
    statusCode: 200,
    headers: {} as Record<string, string>,
    body: undefined as unknown,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      this.body = payload;
      return this;
    },
    setHeader(key: string, value: string) {
      this.headers[key.toLowerCase()] = value;
    },
    getHeader(key: string) {
      return this.headers[key.toLowerCase()];
    },
  };
  return res;
}

describe("Milestone 1 — env validation", () => {
  it("parses valid environment configuration and normalizes values", () => {
    const env = loadEnv(TEST_ENV);
    assert.equal(env.PORT, 4099);
    assert.equal(env.INSTANCE_ID, "api-test");
    assert.deepEqual(env.CORS_ORIGINS, ["http://localhost:3000", "https://krikbuzz.example"]);
    assert.equal(env.ADMIN_EMAIL, "admin@krikbuzz.local");
  });

  it("rejects missing required variables and wildcard CORS", () => {
    assert.throws(() => loadEnv({}), /Invalid environment configuration/);
    assert.throws(
      () => loadEnv({ ...TEST_ENV, CORS_ORIGINS: "*" }),
      /cannot contain '\*'/,
    );
    assert.throws(
      () => loadEnv({ ...TEST_ENV, JWT_SECRET: "too-short" }),
      /at least 32 characters/,
    );
  });
});

describe("Milestone 1 — JWT auth & RBAC middleware", () => {
  before(() => {
    Object.assign(process.env, TEST_ENV);
  });

  it("signs and verifies JWT with issuer and audience", () => {
    const token = signAuthToken({
      id: "user-123",
      email: "fan@example.com",
      name: "Fan One",
      role: "fan",
    });
    const decoded = verifyAuthToken(token);
    assert.deepEqual(decoded, {
      id: "user-123",
      email: "fan@example.com",
      name: "Fan One",
      role: "fan",
    });
  });

  it("enforces requireAuth and requireAdmin status codes", () => {
    const fanToken = signAuthToken({
      id: "fan-1",
      email: "fan@example.com",
      name: "Fan",
      role: "fan",
    });
    const adminToken = signAuthToken({
      id: "admin-1",
      email: "admin@krikbuzz.local",
      name: "Admin",
      role: "admin",
    });

    const runMiddleware = (
      fn: (req: Request, res: Response, next: NextFunction) => void,
      req: Partial<Request>,
    ): unknown => {
      let captured: unknown = null;
      fn(req as Request, createMockRes() as unknown as Response, (err?: unknown) => {
        captured = err ?? null;
      });
      return captured;
    };

    const unauthErr = runMiddleware(requireAuth, { headers: {} });
    assert.ok(unauthErr instanceof AppError);
    assert.equal(unauthErr.statusCode, 401);

    const fanReq: Partial<Request> = { headers: { authorization: `Bearer ${fanToken}` } };
    assert.equal(runMiddleware(requireAuth, fanReq), null);
    const forbiddenErr = runMiddleware(requireAdmin, fanReq);
    assert.ok(forbiddenErr instanceof AppError);
    assert.equal(forbiddenErr.statusCode, 403);

    const adminReq: Partial<Request> = { headers: { authorization: `Bearer ${adminToken}` } };
    assert.equal(runMiddleware(requireAuth, adminReq), null);
    assert.equal(runMiddleware(requireAdmin, adminReq), null);
  });
});

describe("Milestone 1 — validate & errorHandler middleware", () => {
  it("returns 400 AppError on Zod validation failure", () => {
    const mw = validate({ body: z.object({ email: z.string().email() }) });
    let captured: unknown = null;
    mw(
      { body: { email: "not-an-email" } } as Request,
      createMockRes() as unknown as Response,
      (err?: unknown) => {
        captured = err;
      },
    );
    assert.ok(captured instanceof AppError);
    assert.equal(captured.statusCode, 400);
    assert.equal(captured.code, "VALIDATION_ERROR");
  });

  it("maps MongoDB 11000 to 409 and sanitizes unexpected 500 errors", () => {
    const req = { id: "req-1" } as unknown as Request;
    const dupRes = createMockRes();
    errorHandler(
      { code: 11000, keyPattern: { email: 1 } },
      req,
      dupRes as unknown as Response,
      (() => undefined) as NextFunction,
    );
    assert.equal(dupRes.statusCode, 409);

    const errRes = createMockRes();
    errorHandler(
      new Error("sensitive internal detail"),
      req,
      errRes as unknown as Response,
      (() => undefined) as NextFunction,
    );
    assert.equal(errRes.statusCode, 500);
    assert.deepEqual(errRes.body, {
      error: "Internal server error",
      code: "INTERNAL_ERROR",
      requestId: "req-1",
    });
  });
});

describe("Milestone 1 — Mongoose schema indexes", () => {
  it("defines all required unique and query indexes", () => {
    const ballIndexes = Ball.schema.indexes();
    assert.ok(
      ballIndexes.some(
        ([fields, opts]) =>
          fields.matchId === 1 && fields.seq === 1 && opts?.unique === true,
      ),
    );

    const predIndexes = Prediction.schema.indexes();
    assert.ok(
      predIndexes.some(
        ([fields, opts]) =>
          fields.matchId === 1 &&
          fields.cycleId === 1 &&
          fields.userId === 1 &&
          fields.innings === 1 &&
          fields.over === 1 &&
          opts?.unique === true,
      ),
    );

    const chatIndexes = ChatMessage.schema.indexes();
    assert.ok(chatIndexes.some(([fields]) => fields.matchId === 1 && fields.createdAt === -1));

    assert.equal(User.schema.path("email").options.unique, true);
    assert.equal(Match.schema.path("matchId").options.unique, true);
  });
});

describe("Milestone 1 — metrics & HTTP endpoints", () => {
  let server: http.Server;
  let baseUrl: string;

  before(async () => {
    Object.assign(process.env, TEST_ENV);
    const { createApp } = await import("../../src/app");
    const app = createApp();
    server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
  });

  it("computes fan-out latency percentiles cleanly", () => {
    metrics.reset();
    for (const value of [10, 20, 30, 40, 50, 60, 70, 80, 90, 100]) {
      metrics.recordFanOutLatency(value);
    }
    const snap = metrics.snapshot();
    assert.equal(snap.fanOutLatencyMs.p50, 50);
    assert.equal(snap.fanOutLatencyMs.p95, 100);
    assert.equal(snap.fanOutLatencyMs.p99, 100);
    assert.equal(snap.fanOutLatencyMs.samples, 10);
  });

  it("serves /api/health, /api/ready (503 when disconnected), /api/metrics, CORS, and 404", async () => {
    const health = await fetch(`${baseUrl}/api/health`);
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), { status: "ok" });
    assert.ok(health.headers.get("x-request-id"));
    assert.ok(health.headers.get("x-content-type-options"));

    const ready = await fetch(`${baseUrl}/api/ready`);
    assert.equal(ready.status, 503);
    const readyBody = (await ready.json()) as { status: string };
    assert.equal(readyBody.status, "not_ready");

    const metricsRes = await fetch(`${baseUrl}/api/metrics`);
    assert.equal(metricsRes.status, 200);
    const metricsBody = (await metricsRes.json()) as {
      instanceId: string;
      ws: { activeConnections: number };
    };
    assert.equal(metricsBody.instanceId, "api-test");
    assert.equal(metricsBody.ws.activeConnections, 0);

    const badOrigin = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: "https://evil.example" },
    });
    assert.equal(badOrigin.status, 403);

    const notFound = await fetch(`${baseUrl}/api/does-not-exist`);
    assert.equal(notFound.status, 404);
  });
});
