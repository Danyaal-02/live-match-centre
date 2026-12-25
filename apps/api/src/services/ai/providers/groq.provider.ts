import { fetchWithTimeout } from "../../../utils/http";

export async function callGroqText(
  systemPrompt: string,
  userPrompt: string,
  apiKey: string,
  model: string,
  timeoutMs: number,
  maxTokens: number,
): Promise<string> {
  const isGptOssReasoning = /gpt-oss/i.test(model);
  const bodyPayload: Record<string, unknown> = {
    model,
    messages: [
      { role: "system", content: systemPrompt },
      { role: "user", content: userPrompt },
    ],
    temperature: 0,
    max_tokens: isGptOssReasoning ? Math.max(maxTokens, 512) : Math.max(maxTokens, 256),
  };
  if (isGptOssReasoning) {
    bodyPayload.reasoning_effort = "low";
  }

  const response = await fetchWithTimeout(
    "https://api.groq.com/openai/v1/chat/completions",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(bodyPayload),
    },
    timeoutMs,
  );
  if (!response.ok) {
    throw new Error(`Groq HTTP ${response.status}`);
  }
  const data = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const output = data.choices?.[0]?.message?.content?.trim() ?? "";
  if (!output) {
    throw new Error("Groq returned empty output");
  }
  return output;
}
