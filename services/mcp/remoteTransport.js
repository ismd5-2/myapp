"use strict";
// Every request is constructed here. No URL, raw method, provider tool
// definition, authorization header or server instruction can be supplied by
// the caller or forwarded to another server.
const transport = require("../adminAssistantTransport");
const review = require("./githubReview");
const definitions = Object.freeze({
  docs: { url: "https://developers.openai.com/mcp", tool: "search_openai_docs" },
  github_review: { url: "https://api.githubcopilot.com/mcp/readonly", tool: review.tools.join(",") },
  github: { url: "https://api.githubcopilot.com/mcp/readonly", tool: "list_pull_requests" }
});
const topics = Object.freeze({
  mcp: "Model Context Protocol",
  oauth: "OAuth Apps SDK",
  tools: "Function calling",
  resources: "MCP resources",
  safety: "Agent safety"
});
const methods = new Set(["initialize", "notifications/initialized", "tools/list", "tools/call"]);
function fetchFor(profile, token, signal, check) {
  let remaining = 9;
  return async (raw, init = {}) => {
    if (String(raw) !== profile.url || --remaining < 0) throw Error("endpoint");
    if (init.method === "GET") return new Response(null, { status: 405 });
    if (init.method !== "POST" || typeof init.body !== "string" || init.body.length > 8192) throw Error("request");
    const rpc = JSON.parse(init.body);
    if (
      !methods.has(rpc.method) ||
      (rpc.method === "tools/call" && !profile.tool.split(",").includes(rpc.params?.name))
    )
      throw Error("method");
    const incoming = new Headers(init.headers);
    const headers = {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      "User-Agent": "ismd5-mcp-client"
    };
    for (const key of ["mcp-session-id", "mcp-protocol-version"]) {
      const value = incoming.get(key);
      if (value && /^[\x21-\x7e]{1,256}$/.test(value)) headers[key] = value;
    }
    if (profile !== definitions.docs) {
      if (!token) throw Error("credential");
      headers.Authorization = "Bearer " + token;
      headers["X-MCP-Readonly"] = "true";
      headers["X-MCP-Tools"] = profile.tool;
    }
    await check();
    const response = await transport.request(profile.url, {
      headers,
      body: init.body,
      method: "POST",
      signal: init.signal ? AbortSignal.any([signal, init.signal]) : signal,
      timeoutMs: 12000
    });
    if (!response.ok) {
      response.cancel?.();
      throw Error("remote");
    }
    const status = response.status;
    if (status === 202 || status === 204) {
      response.cancel?.();
      return new Response(null, { status });
    }
    const content = response.headers.get("content-type");
    if (!/^(application\/json|text\/event-stream)(?:;|$)/i.test(content)) {
      response.cancel?.();
      throw Error("content");
    }
    const safe = { "content-type": content };
    const session = response.headers.get("mcp-session-id");
    if (session && /^[\x21-\x7e]{1,256}$/.test(session)) safe["mcp-session-id"] = session;
    return new Response(response.body, { status, headers: safe });
  };
}
function project(provider, result) {
  if (result?.isError) throw Error("tool");
  const data = result.structuredContent ?? JSON.parse(result.content?.find(v => v.type === "text")?.text);
  if (provider === "github") {
    const rows = Array.isArray(data) ? data : data?.pull_requests || data?.items || data?.result;
    if (!Array.isArray(rows)) throw Error("format");
    return rows
      .filter(x => Number.isSafeInteger(x?.number) && x.number > 0 && x.state === "open")
      .slice(0, 5)
      .map(x => ({ number: x.number, state: "open", draft: x.draft === true }));
  }
  const results = data?.hits || data?.results;
  if (!Array.isArray(results)) throw Error("format");
  const paths = new Set();
  for (const entry of results.slice(0, 10)) {
    if (typeof entry?.url !== "string" || entry.url.length > 512 || !URL.canParse(entry.url)) continue;
    const url = new URL(entry.url);
    if (
      ["https://developers.openai.com", "https://platform.openai.com", "https://learn.chatgpt.com"].includes(
        url.origin
      ) &&
      !url.username &&
      !url.password &&
      /^\/[\w./-]*$/.test(url.pathname)
    )
      paths.add(url.origin + url.pathname);
  }
  return [...paths].slice(0, 5).map(url => ({ url }));
}
async function run({ provider, token, topic, repository, check, input }) {
  const { Client, StreamableHTTPClientTransport } = require("@modelcontextprotocol/client");
  const profile = definitions[provider];
  const deadline = AbortSignal.timeout(14000);
  const sdk = new Client(
    { name: "ismd5-mcp-client", version: require("../../package.json").version },
    { versionNegotiation: { mode: "legacy" }, logger: {} }
  );
  const conn = new StreamableHTTPClientTransport(new URL(profile.url), {
    fetch: fetchFor(profile, token, deadline, check)
  });
  const options = { signal: deadline, timeout: 12000 };
  try {
    await sdk.connect(conn, options);
    // Use raw SDK request to avoid compiling a remote server's JSON schemas.
    let cursor,
      needed = new Set(profile.tool.split(","));
    for (let i = 0; i < 4; i++) {
      const page = await sdk.request({ method: "tools/list", params: cursor ? { cursor } : {} }, options);
      for (const tool of page.tools) if (tool.annotations?.readOnlyHint !== false) needed.delete(tool.name);
      if (!needed.size) break;
      cursor = page.nextCursor;
      if (!cursor || cursor.length > 512) break;
    }
    if (needed.size) throw Error("tool");
    if (!topic) return { tool: profile.tool, available: true };
    if (provider === "github_review") {
      const analysis = await review.analyze(input, (name, args) =>
        sdk.request(
          {
            method: "tools/call",
            params: { name, arguments: { ...args, owner: repository.owner, repo: repository.name } }
          },
          options
        )
      );
      return { tool: profile.tool, analysis };
    }
    const args =
      provider === "docs"
        ? { query: topics[topic], limit: 5 }
        : { owner: repository.owner, repo: repository.name, state: "open", perPage: 5 };
    const response = await sdk.request(
      { method: "tools/call", params: { name: profile.tool, arguments: args } },
      options
    );
    return { tool: profile.tool, items: project(provider, response) };
  } finally {
    await sdk.close();
  }
}
module.exports = { run, definitions, topics };
