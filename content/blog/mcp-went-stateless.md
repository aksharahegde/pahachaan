---
title: "MCP went stateless: what the 2026-07-28 spec breaks in your server"
description: The new MCP revision drops the initialize handshake and session IDs, and puts version, identity and routing on every request. What that breaks in a small hand-written TypeScript server, and two ways to migrate it.
path: /blog/mcp-went-stateless
published: 2027-02-22T12:00:00.000Z
category: ai
cover: /blog/mcp-went-stateless.png
thumbnail: /blog/thumbnails/mcp-went-stateless.png
---

<img src="/blog/mcp-went-stateless.png" alt="MCP went stateless: the 2026-07-28 revision replaces the initialize handshake and session ID with per-request metadata and routing headers">

This site has an MCP endpoint at `/mcp`. It's under 200 lines of hand-written JSON-RPC across a Nitro route and a utility file: three read-only tools over Nuxt Content, a dispatcher, and a constant that says `MCP_PROTOCOL_VERSION = "2025-03-26"`. It never stored a session. It answers `initialize` with its capabilities and then forgets the client exists.

So when the [2026-07-28 revision](https://blog.modelcontextprotocol.io/posts/2026-07-28/) shipped with the headline "stateless", I assumed my server was already there. It isn't. Not keeping state is only half of it. The other half is that every request now has to carry what the handshake used to establish, and the server has to check it.

### What the revision removes

The changelog is long, but the parts that change a server's shape are these:

- **The `initialize` / `initialized` handshake is gone.** There's no negotiation step. Each request says which version it speaks, and the server accepts or rejects it on its own.
- **`Mcp-Session-Id` is gone.** No protocol-level sessions on Streamable HTTP, and no `DELETE` to end one.
- **The standalone GET stream is gone.** Change notifications move to a `subscriptions/listen` request whose response stays open.
- **Servers can't send requests to the client anymore.** Elicitation, sampling and roots come back as an `input_required` result, and the client retries the original call with the answers. The spec calls this Multi Round-Trip Requests (MRTR).
- **SSE streams aren't resumable.** `Last-Event-ID` is ignored.

Roots, Sampling, Logging and the old HTTP+SSE transport are deprecated, with at least twelve months before removal.

### What every request carries now

What used to live in the session now rides on each request, twice: once in the JSON-RPC body and once in HTTP headers.

<img src="/blog/mcp-went-stateless-request.svg" alt="Before and after: in 2025-era MCP the client sends initialize, gets a session ID, then sends tools/call with Mcp-Session-Id; in 2026-07-28 every tools/call carries protocolVersion, clientInfo and clientCapabilities in _meta, plus MCP-Protocol-Version, Mcp-Method and Mcp-Name headers that the server checks against the body">

*The handshake didn't disappear. It got copied onto every request.*

A `tools/call` against one of my tools would look like this under the new [Streamable HTTP rules](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http):

```http
POST /mcp HTTP/1.1
Content-Type: application/json
Accept: application/json, text/event-stream
MCP-Protocol-Version: 2026-07-28
Mcp-Method: tools/call
Mcp-Name: list_blog_posts

{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "tools/call",
  "params": {
    "name": "list_blog_posts",
    "arguments": { "limit": 5 },
    "_meta": {
      "io.modelcontextprotocol/protocolVersion": "2026-07-28",
      "io.modelcontextprotocol/clientInfo": { "name": "ExampleClient", "version": "1.0.0" },
      "io.modelcontextprotocol/clientCapabilities": {}
    }
  }
}
```

The headers exist so a gateway or load balancer can route and meter without parsing JSON. That only works if the server refuses requests where the headers and the body disagree, so the spec makes it a MUST: a missing `MCP-Protocol-Version`, `Mcp-Method` or `Mcp-Name`, or a value that doesn't match the body, gets `400 Bad Request` with JSON-RPC error `-32020` (`HeaderMismatch`). `Mcp-Name` is required for `tools/call`, `resources/read` and `prompts/get`.

There's also a new method every server must implement, [`server/discover`](https://modelcontextprotocol.io/specification/2026-07-28/server/discover), which returns supported versions, capabilities, and server identity in `_meta`. Clients don't have to call it, but stdio clients use it as a probe.

### Walking through my server

Going through my `server/utils/mcp.ts` against the new rules:

- **Legacy clients keep working.** A client that still opens with `initialize` gets the same answers as before. The spec allows a server to serve both eras.
- **A modern `tools/call` would work by accident.** My dispatcher never checks that `initialize` happened, so it would run the tool. The spec's compatibility table warns about exactly this: a legacy server "may... process an era-ambiguous method under legacy semantics". It works, but not because I meant it to.
- **`server/discover` falls through to "method not found".** That's a MUST I don't meet.
- **No header checks.** My route reads the body and ignores `Mcp-Method` and `Mcp-Name` completely.
- **No cache fields.** `tools/list` results now carry `ttlMs` and `cacheScope`. Mine don't.
- **GET returns a JSON description.** A modern-only server should answer GET with `405`. I'd keep the description for humans if I stay dual-era, but it's not part of the protocol.
- **No `Origin` check.** That was already a MUST in the old revision, and still is.

None of that is hard. But it's seven changes to a file whose whole appeal was being small, and some of them involve getting error codes and HTTP statuses exactly right.

<img src="/blog/mcp-went-stateless-checklist.svg" alt="Checklist for a small hand-written MCP server: initialize for legacy clients still works; modern tools/call works by accident; server/discover missing; header validation missing; ttlMs and cacheScope missing on list results; GET should be 405 for modern-only; Origin validation missing">

*My server against the new revision. Green is fine, orange is work.*

### Two ways to migrate

**Hand-roll the dual-era server.** Add `server/discover`, validate the three headers against the body, return `-32022` (`UnsupportedProtocolVersionError`) with a `supported` list for versions I don't speak, add `ttlMs` and `cacheScope` to list results, and keep the `initialize` branch for older clients. For three read-only tools with no elicitation, that's tractable.

**Move to the official SDK.** The [TypeScript SDK v2](https://github.com/modelcontextprotocol/typescript-sdk) (`@modelcontextprotocol/server`, released 2026-07-27) implements the new revision. Its `createMcpHandler` builds a fresh server per request and, by default, also serves 2025-era clients statelessly from the same endpoint. The SDK docs are clear that upgrading alone doesn't change the wire: a server still connected through `StdioServerTransport` or a `*StreamableHTTPServerTransport` keeps speaking 2025. You opt in by switching the entry point.

If you're on v1 (`@modelcontextprotocol/sdk`), the [upgrade guide](https://ts.sdk.modelcontextprotocol.io/v2/migration/upgrade-to-v2) starts with a codemod, run from the package root:

```bash
npx @modelcontextprotocol/codemod@latest v1-to-v2 .
grep -rn '@mcp-codemod-error' .
```

For my Nitro route, a sketch of the SDK version would look roughly like this. I haven't deployed it, and `callTool` is the existing switch from my route:

```ts
// server/routes/mcp.ts (sketch)
import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";

export default defineEventHandler((event) => {
  const handler = createMcpHandler(() => {
    const server = new McpServer({ name: "akshara-dev", version: "2.0.0" });
    server.registerTool(
      "list_blog_posts",
      {
        description: "List recent blog posts from akshara.dev, most recent first.",
        inputSchema: z.object({ limit: z.int().positive().optional() }),
      },
      async ({ limit }) => ({ content: await callTool(event, "list_blog_posts", { limit }) }),
    );
    // ...list_projects and search_resources the same way
    return server;
  });
  return handler.fetch(toWebRequest(event));
});
```

The handler is a web-standard `fetch`, so h3's `toWebRequest` is the only glue. Creating it inside the event handler is wasteful, but the SDK builds a fresh server per request anyway, and it keeps `event` in scope for `queryCollection`.

One detail from the migration notes: `createMcpHandler` checks no `Host` or `Origin` header. Switching to the SDK doesn't give you that MUST for free.

### If you did keep state per session

My server didn't, but plenty do: a cart, a login step, a multi-step wizard keyed on `Mcp-Session-Id`. The spec's advice is to "mint an explicit handle from a tool" and have the model pass it back as an argument. For flows that need user input in the middle, the SDK uses `requestState`, an opaque string the server returns with `input_required` and the client echoes back. The SDK docs call it untrusted input and ship a helper that signs it with HMAC. Signed, not encrypted, so don't put secrets in it.

MRTR itself deserves its own post. The short version for a server author: `await elicitInput(...)` becomes `return inputRequired(...)`, and your handler runs again with the answers.

One more quiet change: on a 2026 request, server log messages only flow if the request's `_meta` carries a log level. Absent means off, and the SDK client doesn't attach one by default. If your handler logs disappear after migrating, that's probably why.

### Trade-offs

The obvious cost is two protocols on one endpoint for a while. Legacy clients have no way to move forward on their own: per the spec, a legacy client talking to a modern-only server just fails. So anyone with clients they don't control keeps the `initialize` path alive.

Header validation also means new ways to get a `400`. Hand-rolled clients and proxies that strip or rewrite headers will start failing in ways they didn't before. That's the point of the check, but it'll surface as a support question first.

What you get back is real: any request can go to any instance, a gateway can route on `Mcp-Method` without opening the body, and list results can be cached by TTL instead of waiting for a notification.

### What I haven't done

I haven't migrated this site's server yet. Everything above is from reading the spec, the release post and the SDK's migration notes, not from running a modern client against my endpoint. The code sketch hasn't been deployed or tested. I also don't know which of the clients people point at `/mcp` already send 2026-07-28 requests, so I can't say how soon the legacy branch could go.

The server was stateless all along. It just never had to prove it on every request.
