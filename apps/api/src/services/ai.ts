import { getEnv } from "../config/env";
import { getLogger } from "../config/logger";
import { metrics } from "./metrics";

export type ModerationDecision = "ALLOW" | "BLOCK";

export interface ModerationResult {
  decision: ModerationDecision;
  source: "regex" | "gemini" | "groq" | "fallback";
  reason?: string;
}

// Fast pre-filter for obvious abuse, profanity, slurs, or spam links.
const ABUSIVE_PATTERNS: readonly RegExp[] = [
  /\b(fuck|fucking|fucker|motherfucker|shit|bullshit|bitch|asshole|bastard|cunt|dick|pussy)\b/i,
  /\b(nigger|faggot|retard|kys|kill yourself)\b/i,
  /\b(idiot|moron|scammer)\b/i,
  /(https?:\/\/\S+){2,}/i,
];

export function matchesAbuseFilter(text: string): boolean {
  const normalized = text.replace(/\s+/g, " ").trim();
  return ABUSIVE_PATTERNS.some((pattern) => pattern.test(normalized));
}

function parseBinaryDecision(raw: string): ModerationDecision | null {
  const upper = raw.trim().toUpperCase();
  if (upper === "BLOCK" || upper.startsWith("BLOCK")) {
    return "BLOCK";
  }
  if (upper === "ALLOW" || upper.startsWith("ALLOW")) {
    return "ALLOW";
  }
  return null;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  timer.unref();
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

const MODERATION_SYSTEM_PROMPT =
  "You are a strict cricket fan chat moderator. Reply with exactly one word: ALLOW or BLOCK. " +
  "Reply BLOCK for hate speech, slurs, harassment, threats, explicit sexual content, or severe abuse. " +
  "Reply ALLOW for normal cricket banter, cheering, criticism of shots, or neutral chat.";

async function classifyWithGemini(
  text: string,
  apiKey: string,
  timeoutMs: number,
): Promise<ModerationDecision> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(apiKey)}`;
  const response = await fetchWithTimeout(
    url,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: MODERATION_SYSTEM_PROMPT }] },
        contents: [{ parts: [{ text }] }],
        generationConfig: { temperature: 0, maxOutputTokens: 5 },
      }),
    },
    timeoutMs,
  );
  if (!response.ok) {
    throw new Error(`Gemini moderation HTTP ${response.status}`);
  }
  const data = (await response.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  const output = data.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
  const decision = parseBinaryDecision(output);
  if (!decision) {
    throw new Error("Gemini moderation returned non-binary output");
  }
  return decision;
}

async function classifyWithGroq(
  text: string,
  apiKey: string,
  timeoutMs: number,
): Promise<ModerationDecision> {
  const response = await fetchWithTimeout(
    "https://api.groq.com/openai/v1/chat/completions",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: "llama-3.1-8b-instant",
        messages: [
          { role: "system", content: MODERATION_SYSTEM_PROMPT },
          { role: "user", content: text },
        ],
        temperature: 0,
        max_tokens: 5,
      }),
    },
    timeoutMs,
  );
  if (!response.ok) {
    throw new Error(`Groq moderation HTTP ${response.status}`);
  }
  const data = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const output = data.choices?.[0]?.message?.content ?? "";
  const decision = parseBinaryDecision(output);
  if (!decision) {
    throw new Error("Groq moderation returned non-binary output");
  }
  return decision;
}

export interface ModerateChatOptions {
  provider?: "gemini" | "groq" | "fallback";
  geminiApiKey?: string;
  groqApiKey?: string;
  timeoutMs?: number;
  classifier?: (text: string) => Promise<ModerationDecision>;
}

/**
 * Synchronous chat moderation (Milestone 3 scope).
 * 1) Fast regex pre-filter -> immediate BLOCK.
 * 2) Optional LLM binary classifier (ALLOW/BLOCK) with 2.5s hard timeout.
 * 3) Deterministic ALLOW fallback when no API key is configured or on failure/timeout.
 */
export async function moderateChatMessage(
  text: string,
  options: ModerateChatOptions = {},
): Promise<ModerationResult> {
  if (matchesAbuseFilter(text)) {
    return { decision: "BLOCK", source: "regex", reason: "Abusive or disallowed content detected" };
  }

  const env = getEnv();
  const provider = options.provider ?? env.AI_PROVIDER;
  const geminiKey = options.geminiApiKey ?? env.GEMINI_API_KEY;
  const groqKey = options.groqApiKey ?? env.GROQ_API_KEY;
  const timeoutMs = options.timeoutMs ?? env.AI_MODERATION_TIMEOUT_MS;

  if (options.classifier) {
    try {
      const decision = await options.classifier(text);
      return {
        decision,
        source: provider === "fallback" ? "fallback" : provider,
        ...(decision === "BLOCK" ? { reason: "Message blocked by moderation" } : {}),
      };
    } catch (err) {
      getLogger().warn({ err }, "Custom chat moderator failed; falling back to regex result");
      metrics.incrementAiFallbacks();
      return { decision: "ALLOW", source: "fallback" };
    }
  }

  if (provider === "fallback") {
    metrics.incrementAiFallbacks();
    return { decision: "ALLOW", source: "fallback" };
  }

  if (provider === "gemini") {
    if (!geminiKey) {
      metrics.incrementAiFallbacks();
      return { decision: "ALLOW", source: "fallback" };
    }
    try {
      const decision = await classifyWithGemini(text, geminiKey, timeoutMs);
      return {
        decision,
        source: "gemini",
        ...(decision === "BLOCK" ? { reason: "Message blocked by moderation" } : {}),
      };
    } catch (err) {
      getLogger().warn({ err }, "Gemini chat moderation failed; falling back");
      metrics.incrementAiFallbacks();
      return { decision: "ALLOW", source: "fallback" };
    }
  }

  if (!groqKey) {
    metrics.incrementAiFallbacks();
    return { decision: "ALLOW", source: "fallback" };
  }
  try {
    const decision = await classifyWithGroq(text, groqKey, timeoutMs);
    return {
      decision,
      source: "groq",
      ...(decision === "BLOCK" ? { reason: "Message blocked by moderation" } : {}),
    };
  } catch (err) {
    getLogger().warn({ err }, "Groq chat moderation failed; falling back");
    metrics.incrementAiFallbacks();
    return { decision: "ALLOW", source: "fallback" };
  }
}
