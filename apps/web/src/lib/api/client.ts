import { getApiBaseUrl } from "../env";

export class ApiError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly retryAfterSeconds?: number;

  constructor(status: number, message: string, code = "API_ERROR", retryAfterSeconds?: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export async function requestJson<T>(
  path: string,
  options: {
    method?: "GET" | "POST" | "DELETE";
    body?: unknown;
    token?: string | null;
  } = {},
): Promise<T> {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }

  const response = await fetch(`${getApiBaseUrl()}${path}`, {
    method: options.method ?? "GET",
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    cache: "no-store",
  });

  let payload: Record<string, unknown> = {};
  try {
    payload = (await response.json()) as Record<string, unknown>;
  } catch {
    payload = {};
  }

  if (!response.ok) {
    const retryHeader = response.headers.get("retry-after");
    const retryNum = retryHeader ? Number(retryHeader) : undefined;
    const message =
      typeof payload.error === "string"
        ? payload.error
        : `Request failed with status ${response.status}`;
    const code = typeof payload.code === "string" ? payload.code : "API_ERROR";
    throw new ApiError(
      response.status,
      message,
      code,
      retryNum && Number.isFinite(retryNum) ? retryNum : undefined,
    );
  }

  return payload as T;
}
