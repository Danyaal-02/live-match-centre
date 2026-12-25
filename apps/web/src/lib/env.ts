const DEFAULT_API_URL = "http://localhost:4001";
const DEFAULT_WS_URL = "ws://localhost:4001/ws";

export function getApiBaseUrl(): string {
  const raw = process.env.NEXT_PUBLIC_API_URL?.trim();
  const base = raw && raw.length > 0 ? raw : DEFAULT_API_URL;
  return base.replace(/\/+$/, "");
}

export function getWsBaseUrl(): string {
  const raw = process.env.NEXT_PUBLIC_WS_URL?.trim();
  if (raw && raw.length > 0) {
    return raw.replace(/\/+$/, "");
  }
  return DEFAULT_WS_URL;
}
