import fallback from "../error-pages/502.html";

const staticHeaders = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "no-store, max-age=0",
  "X-Robots-Tag": "noindex, nofollow",
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy":
    "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
};

function browserDocument(request) {
  const url = new URL(request.url);
  const headers = request.headers;
  const destination = headers.get("Sec-Fetch-Dest");
  return (
    ["GET", "HEAD"].includes(request.method) &&
    !/^\/(?:api|socket\.io)(?:\/|$)/i.test(url.pathname) &&
    !headers.has("Upgrade") &&
    (!destination || destination === "document") &&
    /(?:^|,)\s*text\/html(?:\s*;|\s*,|\s*$)/i.test(headers.get("Accept") || "")
  );
}

export default {
  async fetch(request) {
    if (!browserDocument(request)) return fetch(request);
    let origin;
    try {
      origin = await fetch(request, { redirect: "manual" });
    } catch {
      // A fetch failure has no upstream HTTP status to preserve.
    }
    if (origin && origin.status !== 502) return origin;
    if (origin?.headers.get("Content-Type")?.includes("application/json")) return origin;
    const headers = new Headers(staticHeaders);
    for (const name of ["retry-after", "x-request-id"]) {
      const value = origin?.headers.get(name);
      if (value) headers.set(name, value);
    }
    return new Response(request.method === "HEAD" ? null : fallback, { status: 502, headers });
  }
};
