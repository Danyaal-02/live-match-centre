import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { askMatchQuestion } from "../../src/lib/api/ask.api";
import { loginUser, signupUser } from "../../src/lib/api/auth.api";
import { sendChatMessage } from "../../src/lib/api/chat.api";
import { ApiError } from "../../src/lib/api/client";
import {
  fetchBallsSince,
  fetchMatches,
  simulateMatchAction,
} from "../../src/lib/api/matches.api";
import { fetchLeaderboard, submitPrediction } from "../../src/lib/api/predictions.api";
import { getApiBaseUrl, getWsBaseUrl } from "../../src/lib/env";
import { clearStoredSession, getStoredSession, setStoredSession } from "../../src/lib/storage";

const origFetch = globalThis.fetch;
const origWindow = (globalThis as { window?: unknown }).window;
const origApiUrl = process.env.NEXT_PUBLIC_API_URL;
const origWsUrl = process.env.NEXT_PUBLIC_WS_URL;

afterEach(() => {
  globalThis.fetch = origFetch;
  if (origWindow === undefined) {
    delete (globalThis as { window?: unknown }).window;
  } else {
    (globalThis as { window?: unknown }).window = origWindow;
  }
  if (origApiUrl === undefined) delete process.env.NEXT_PUBLIC_API_URL;
  else process.env.NEXT_PUBLIC_API_URL = origApiUrl;
  if (origWsUrl === undefined) delete process.env.NEXT_PUBLIC_WS_URL;
  else process.env.NEXT_PUBLIC_WS_URL = origWsUrl;
});

function installMockWindow() {
  const store = new Map<string, string>();
  (globalThis as { window?: unknown }).window = {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
    },
  };
  return store;
}

describe("Milestone 6 — web config & auth session helpers", () => {
  it("resolves default and overridden API/WS base URLs without trailing slashes", () => {
    delete process.env.NEXT_PUBLIC_API_URL;
    delete process.env.NEXT_PUBLIC_WS_URL;
    assert.equal(getApiBaseUrl(), "http://localhost:4001");
    assert.equal(getWsBaseUrl(), "ws://localhost:4001/ws");

    process.env.NEXT_PUBLIC_API_URL = "https://api.krikbuzz.example///";
    process.env.NEXT_PUBLIC_WS_URL = "wss://api.krikbuzz.example/ws/";
    assert.equal(getApiBaseUrl(), "https://api.krikbuzz.example");
    assert.equal(getWsBaseUrl(), "wss://api.krikbuzz.example/ws");
  });

  it("handles SSR safely and round-trips auth sessions cleanly", () => {
    delete (globalThis as { window?: unknown }).window;
    assert.equal(getStoredSession(), null);
    setStoredSession({
      token: "t",
      user: { id: "1", name: "A", email: "a@example.com", role: "fan" },
    });
    clearStoredSession();

    const store = installMockWindow();
    const session = {
      token: "jwt-123",
      user: { id: "u-1", name: "Asha", email: "asha@example.com", role: "fan" as const },
    };
    setStoredSession(session);
    assert.deepEqual(getStoredSession(), session);

    store.set("krikbuzz:auth", "{not-json");
    assert.equal(getStoredSession(), null);

    store.set("krikbuzz:auth", JSON.stringify({ token: "", user: session.user }));
    assert.equal(getStoredSession(), null);

    setStoredSession(session);
    clearStoredSession();
    assert.equal(getStoredSession(), null);
  });
});

describe("Milestone 6 — web API client contracts", () => {
  it("calls expected REST endpoints, methods, auth headers, and query params", async () => {
    process.env.NEXT_PUBLIC_API_URL = "http://localhost:4001";
    const calls: Array<{ url: string; method: string; auth?: string; body?: string }> = [];

    globalThis.fetch = async (input, init) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      calls.push({
        url: String(input),
        method: init?.method ?? "GET",
        auth: headers.Authorization,
        body: init?.body ? String(init.body) : undefined,
      });

      const url = String(input);
      if (url.endsWith("/api/matches")) {
        return new Response(JSON.stringify({ matches: [] }), { status: 200 });
      }
      if (url.includes("/balls?")) {
        return new Response(JSON.stringify({ balls: [] }), { status: 200 });
      }
      if (url.endsWith("/auth/signup") || url.endsWith("/auth/login")) {
        return new Response(
          JSON.stringify({
            token: "tok",
            user: { id: "u1", name: "Fan", email: "fan@example.com", role: "fan" },
          }),
          { status: 200 },
        );
      }
      if (url.endsWith("/predictions")) {
        return new Response(
          JSON.stringify({
            prediction: {
              id: "p1",
              matchId: "demo",
              cycleId: 1,
              userId: "u1",
              innings: 1,
              over: 3,
              bucket: "6-10",
              status: "pending",
              points: 0,
            },
          }),
          { status: 201 },
        );
      }
      if (url.includes("/leaderboard")) {
        return new Response(JSON.stringify({ leaderboard: [] }), { status: 200 });
      }
      if (url.endsWith("/chat")) {
        return new Response(
          JSON.stringify({
            message: {
              id: "m1",
              matchId: "demo",
              userId: "u1",
              userName: "Fan",
              text: "Go!",
              createdAt: "2026-12-25T03:00:00.000Z",
            },
          }),
          { status: 201 },
        );
      }
      if (url.endsWith("/ask")) {
        return new Response(JSON.stringify({ answer: "IND are 10/0." }), { status: 200 });
      }
      return new Response(JSON.stringify({ action: "next" }), { status: 200 });
    };

    assert.deepEqual(await fetchMatches(), []);
    assert.deepEqual(await fetchBallsSince("demo", 15), []);
    await signupUser({ name: "Fan", email: "fan@example.com", password: "Password123!" });
    await loginUser({ email: "fan@example.com", password: "Password123!" });
    await submitPrediction("demo", "tok-1", { innings: 1, over: 3, bucket: "6-10" });
    await fetchLeaderboard("demo", "current");
    await sendChatMessage("demo", "tok-1", "Go!");
    assert.equal(await askMatchQuestion("demo", "Score?"), "IND are 10/0.");
    await simulateMatchAction("demo", "adm-tok", "next");

    assert.equal(calls[0]?.url, "http://localhost:4001/api/matches");
    assert.equal(calls[1]?.url, "http://localhost:4001/api/matches/demo/balls?since=15");
    assert.equal(calls[2]?.method, "POST");
    assert.equal(calls[4]?.auth, "Bearer tok-1");
    assert.equal(calls[5]?.url, "http://localhost:4001/api/matches/demo/leaderboard?cycle=current");
    assert.equal(calls[6]?.auth, "Bearer tok-1");
    assert.equal(calls[7]?.url, "http://localhost:4001/api/matches/demo/ask");
    assert.equal(calls[8]?.auth, "Bearer adm-tok");
  });

  it("surfaces ApiError with status, code, and Retry-After on 429 and 422", async () => {
    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({ error: "Rate limit exceeded", code: "CHAT_RATE_LIMITED" }),
        { status: 429, headers: { "Retry-After": "7" } },
      );

    await assert.rejects(
      () => sendChatMessage("demo", "tok", "spam"),
      (err: unknown) =>
        err instanceof ApiError &&
        err.status === 429 &&
        err.code === "CHAT_RATE_LIMITED" &&
        err.retryAfterSeconds === 7,
    );

    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({ error: "Blocked", code: "CHAT_MODERATION_BLOCKED" }),
        { status: 422 },
      );

    await assert.rejects(
      () => sendChatMessage("demo", "tok", "bad"),
      (err: unknown) =>
        err instanceof ApiError &&
        err.status === 422 &&
        err.code === "CHAT_MODERATION_BLOCKED" &&
        err.retryAfterSeconds === undefined,
    );
  });
});

describe("Milestone 6 — PWA manifest & service worker assets", () => {
  it("exposes valid manifest.json metadata and sw.js", () => {
    const publicDir = path.resolve(import.meta.dirname, "../../public");
    const manifest = JSON.parse(fs.readFileSync(path.join(publicDir, "manifest.json"), "utf8")) as {
      name: string;
      short_name: string;
      start_url: string;
      display: string;
      icons: Array<{ src: string }>;
    };
    assert.equal(manifest.name, "Krikbuzz Live");
    assert.equal(manifest.start_url, "/");
    assert.equal(manifest.display, "standalone");
    assert.ok(manifest.icons.length >= 2);
    for (const icon of manifest.icons) {
      assert.ok(fs.existsSync(path.join(publicDir, icon.src.replace(/^\//, ""))));
    }
    assert.ok(fs.existsSync(path.join(publicDir, "sw.js")));
  });
});
