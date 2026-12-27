const BACKENDS = [
  "https://live-match-centre.onrender.com",
  "https://live-match-centre-api-2.onrender.com",
];

async function forward(request, baseUrl) {
  const url = new URL(request.url);
  const targetUrl = new URL(url.pathname + url.search, baseUrl);

  const headers = new Headers(request.headers);
  headers.set("Host", targetUrl.host);

  return fetch(targetUrl.toString(), {
    method: request.method,
    headers,
    body: request.method !== "GET" && request.method !== "HEAD" ? request.body : undefined,
    redirect: "manual",
  });
}

export default {
  async fetch(request) {
    const firstIdx = Math.floor(Math.random() * BACKENDS.length);
    const secondIdx = (firstIdx + 1) % BACKENDS.length;
    const isWebSocket = request.headers.get("Upgrade")?.toLowerCase() === "websocket";

    try {
      const res = await forward(request, BACKENDS[firstIdx]);

      if (!isWebSocket && (res.status === 502 || res.status === 503 || res.status === 504)) {
        return await forward(request, BACKENDS[secondIdx]);
      }

      if (!isWebSocket) {
        const cloned = new Response(res.body, res);
        cloned.headers.set("X-Krikbuzz-Upstream", firstIdx === 0 ? "api-1" : "api-2");
        return cloned;
      }

      return res;
    } catch {
      return await forward(request, BACKENDS[secondIdx]);
    }
  },
};