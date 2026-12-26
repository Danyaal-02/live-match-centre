import {
  OpenAPIRegistry,
  OpenApiGeneratorV3,
  extendZodWithOpenApi,
} from "@asteasolutions/zod-to-openapi";
import { z } from "zod";
import { askBodySchema } from "../schemas/ask.schema";
import { loginBodySchema, signupBodySchema } from "../schemas/auth.schema";
import { chatBodySchema } from "../schemas/chat.schema";
import { ballsQuerySchema, matchIdParamsSchema } from "../schemas/match.schema";
import {
  subscribePushBodySchema,
  unsubscribePushBodySchema,
} from "../schemas/notification.schema";
import {
  createPredictionBodySchema,
  leaderboardQuerySchema,
} from "../schemas/prediction.schema";
import { simulateBodySchema } from "../schemas/simulate.schema";

extendZodWithOpenApi(z);

let cachedDocument: ReturnType<OpenApiGeneratorV3["generateDocument"]> | null = null;

export function getOpenApiDocument() {
  if (cachedDocument) {
    return cachedDocument;
  }

  const registry = new OpenAPIRegistry();

  registry.registerComponent("securitySchemes", "bearerAuth", {
    type: "http",
    scheme: "bearer",
    bearerFormat: "JWT",
  });

  const errorSchema = z.object({
    error: z.string(),
    code: z.string(),
    requestId: z.string().optional(),
  });

  registry.registerPath({
    method: "get",
    path: "/api/health",
    tags: ["Observability"],
    summary: "Liveness probe",
    responses: {
      200: {
        description: "API process is alive",
        content: {
          "application/json": {
            schema: z.object({ status: z.literal("ok") }),
          },
        },
      },
    },
  });

  registry.registerPath({
    method: "get",
    path: "/api/ready",
    tags: ["Observability"],
    summary: "Readiness probe (MongoDB, Redis, Redis pub/sub)",
    responses: {
      200: { description: "All dependencies are ready" },
      503: { description: "One or more dependencies are unavailable" },
    },
  });

  registry.registerPath({
    method: "get",
    path: "/api/metrics",
    tags: ["Observability"],
    summary: "Instance JSON metrics snapshot",
    responses: {
      200: { description: "JSON metrics including WS counts, latency percentiles, and counters" },
    },
  });

  registry.registerPath({
    method: "get",
    path: "/api/metrics/prometheus",
    tags: ["Observability"],
    summary: "Prometheus exposition format metrics",
    responses: {
      200: {
        description: "Prometheus text format metrics",
        content: { "text/plain": { schema: z.string() } },
      },
    },
  });

  registry.registerPath({
    method: "post",
    path: "/api/auth/signup",
    tags: ["Auth"],
    summary: "Create a new fan account",
    request: {
      body: { content: { "application/json": { schema: signupBodySchema } } },
    },
    responses: {
      201: { description: "Created fan session with JWT token" },
      400: { description: "Validation failed", content: { "application/json": { schema: errorSchema } } },
      409: { description: "Email already taken", content: { "application/json": { schema: errorSchema } } },
    },
  });

  registry.registerPath({
    method: "post",
    path: "/api/auth/login",
    tags: ["Auth"],
    summary: "Authenticate an existing user",
    request: {
      body: { content: { "application/json": { schema: loginBodySchema } } },
    },
    responses: {
      200: { description: "Authenticated session with JWT token" },
      401: { description: "Invalid credentials", content: { "application/json": { schema: errorSchema } } },
    },
  });

  registry.registerPath({
    method: "get",
    path: "/api/matches",
    tags: ["Matches"],
    summary: "List active/seeded matches",
    responses: {
      200: { description: "List of matches" },
    },
  });

  registry.registerPath({
    method: "get",
    path: "/api/matches/{id}/balls",
    tags: ["Matches"],
    summary: "Replay balls with seq > since (ascending)",
    request: {
      params: matchIdParamsSchema,
      query: ballsQuerySchema,
    },
    responses: {
      200: { description: "Ordered list of ball records" },
      400: { description: "Invalid query or match ID" },
      404: { description: "Match not found" },
    },
  });

  registry.registerPath({
    method: "post",
    path: "/api/matches/{id}/predictions",
    tags: ["Predictions"],
    summary: "Submit an over prediction",
    security: [{ bearerAuth: [] }],
    request: {
      params: matchIdParamsSchema,
      body: { content: { "application/json": { schema: createPredictionBodySchema } } },
    },
    responses: {
      201: { description: "Prediction created" },
      401: { description: "Authentication required" },
      409: { description: "Over locked or duplicate prediction" },
    },
  });

  registry.registerPath({
    method: "get",
    path: "/api/matches/{id}/leaderboard",
    tags: ["Predictions"],
    summary: "Get match leaderboard across all cycles or current cycle",
    request: {
      params: matchIdParamsSchema,
      query: leaderboardQuerySchema,
    },
    responses: {
      200: { description: "Sorted leaderboard entries" },
      404: { description: "Match not found" },
    },
  });

  registry.registerPath({
    method: "post",
    path: "/api/matches/{id}/chat",
    tags: ["Chat"],
    summary: "Post a moderated fan chat message",
    security: [{ bearerAuth: [] }],
    request: {
      params: matchIdParamsSchema,
      body: { content: { "application/json": { schema: chatBodySchema } } },
    },
    responses: {
      201: { description: "Chat message persisted and broadcast" },
      401: { description: "Authentication required" },
      422: { description: "Blocked by moderation" },
      429: { description: "Rate limited (5 messages / 10 seconds)" },
    },
  });

  registry.registerPath({
    method: "post",
    path: "/api/matches/{id}/ask",
    tags: ["AI"],
    summary: "Ask a grounded question about the match",
    request: {
      params: matchIdParamsSchema,
      body: { content: { "application/json": { schema: askBodySchema } } },
    },
    responses: {
      200: {
        description: "Grounded answer from match statistics",
        content: { "application/json": { schema: z.object({ answer: z.string() }) } },
      },
      400: { description: "Invalid question" },
      404: { description: "Match not found" },
    },
  });

  registry.registerPath({
    method: "post",
    path: "/api/matches/{id}/simulate",
    tags: ["Admin"],
    summary: "Advance one ball or pause/resume demo simulator (admin only)",
    security: [{ bearerAuth: [] }],
    request: {
      params: matchIdParamsSchema,
      body: { content: { "application/json": { schema: simulateBodySchema } } },
    },
    responses: {
      200: { description: "Simulation action executed" },
      401: { description: "Authentication required" },
      403: { description: "Admin privileges required" },
    },
  });

  registry.registerPath({
    method: "get",
    path: "/api/notifications/vapid-public-key",
    tags: ["Notifications"],
    summary: "Return Web Push VAPID status and public key",
    responses: {
      200: {
        description: "Push notification configuration",
        content: {
          "application/json": {
            schema: z.object({ enabled: z.boolean(), publicKey: z.string().nullable() }),
          },
        },
      },
    },
  });

  registry.registerPath({
    method: "post",
    path: "/api/notifications/subscribe",
    tags: ["Notifications"],
    summary: "Subscribe a browser push endpoint for match wicket alerts",
    request: {
      body: { content: { "application/json": { schema: subscribePushBodySchema } } },
    },
    responses: {
      201: { description: "Push subscription saved" },
      400: { description: "Invalid subscription payload", content: { "application/json": { schema: errorSchema } } },
    },
  });

  registry.registerPath({
    method: "delete",
    path: "/api/notifications/unsubscribe",
    tags: ["Notifications"],
    summary: "Unsubscribe a browser push endpoint",
    request: {
      body: { content: { "application/json": { schema: unsubscribePushBodySchema } } },
    },
    responses: {
      200: { description: "Push subscription removed" },
      400: { description: "Invalid endpoint", content: { "application/json": { schema: errorSchema } } },
    },
  });

  const generator = new OpenApiGeneratorV3(registry.definitions);
  cachedDocument = generator.generateDocument({
    openapi: "3.0.3",
    info: {
      title: "Krikbuzz Live API",
      version: "0.1.0",
      description:
        "Real-time cricket match centre REST API. WebSocket stream available at ws://<host>/ws?matchId=<id>&since=<seq>.",
    },
    servers: [{ url: "/" }],
  });

  return cachedDocument;
}
