---
title: "When the client plan assumed a protocol the server never shipped"
description: I planned a macOS companion app around a WebSocket contract my browser agent never exposed. Probing /status rescued it, the event names drifted the same afternoon, and a later security fix quietly undid the rescue.
path: /blog/client-assumed-a-protocol-never-shipped
published: 2026-12-30T12:00:00.000Z
category: engineering
cover: /blog/client-assumed-a-protocol-never-shipped.png
thumbnail: /blog/thumbnails/client-assumed-a-protocol-never-shipped.png
---

<img src="/blog/client-assumed-a-protocol-never-shipped.png" alt="Assumed protocol: the client planned for a WebSocket RPC contract, the server shipped POST /run with SSE and GET /status">

The plan for my macOS companion app had one sentence that the rest of it depended on:

> The backend ... is assumed to expose a standard Agents SDK contract.

The backend was [stateful-browser-agent](https://github.com/aksharahegde/stateful-browser-agent), a Cloudflare Worker that drives a real browser with an LLM. The client was [browser-agent-companion](https://github.com/aksharahegde/browser-agent-companion), a Flutter menu-bar app that would send it goals, show a live trace, and handle local tools like clipboard and screenshots. I built both on the same day.

The server never exposed that contract. This post is about how the client found out, the fallback it got, and how a later change made the fallback unreachable again.

### What the plan assumed

`docs/plan.md` spelled the contract out, under the heading "Assumed backend contract":

- a WebSocket at `wss://{host}/agents/agent-session/{sessionId}`
- RPC messages shaped `{ type: "rpc", id, method, args }`, with responses carrying `success`, `result` and `done`
- state sync with `{ type: "cf_agent_state", state }`, both ways
- client tools defined on the server without an `execute`, so the companion runs them locally and sends the result back

That's a reasonable guess. The server's `AgentSession` does extend `Agent` from the Cloudflare Agents SDK, and the SDK can serve that kind of WebSocket. The plan was written from what the SDK offers, and from the scaffold, not from what the Worker actually routed.

### What the server had

The Worker's `fetch` handler in `src/index.ts` routes exactly four things: `OPTIONS`, `GET /` for a demo page, `POST /run` which streams Server-Sent Events, and `GET /status` which returns the session's state as JSON. Everything else gets a `404`.

There's no `/agents/...` route, no RPC and no state sync. There are no client tools either. The agent's seven tools all run on the server against Puppeteer, so there's nothing for the server to ever ask the Mac for.

<img src="/blog/client-assumed-a-protocol-never-shipped-contract.svg" alt="Plan versus reality: the plan assumed a WebSocket at /agents/agent-session/id with RPC, state sync and client tool calls; the Worker shipped POST /run streaming SSE events, GET /status returning JSON, and 404 for everything else">

*The left column is what the client was built for. The right column is what it talked to.*

### The first symptom

The WebSocket client did what it was written to do. It connected, failed, and reconnected with exponential backoff, starting at one second and capping at 30. Against a Worker that returns `404` for the upgrade, that never ends. The commit that fixed it says so in its body: "fixing reconnect loops against stateful-browser-agent deployments".

### Probing /status to pick a transport

The fix added a second client, `AgentHttpRunClient`, and a probe to choose between them:

```dart
final uri = agentHostUri(host, '/status');
final request = await client.getUrl(uri).timeout(const Duration(seconds: 8));
// ...
return response.statusCode == 200;
```

If `GET /status` answers `200` within eight seconds, the app treats the host as an HTTP `/run` backend. It posts `{ "goal": ... }` to `/run`, reads the response as lines, and parses each `data: ` line as a JSON event. If the probe fails, it falls back to the WebSocket path from the plan.

It's a feature probe, not a version check. It doesn't ask the server what it supports. It infers it from one endpoint existing.

### What HTTP mode gave up

Running over `/run` meant giving up most of what the plan was for.

- **No local tools.** The tool bridge, with its approval dialogs and the clipboard, screenshot and file handlers, only runs on the WebSocket path. Over HTTP it never fires.
- **No screenshots.** If a run includes one, the client doesn't send it. It appends a line to the goal instead: "screenshot attachment is not supported by the HTTP /run API yet."
- **Clipboard goes into the goal.** Clipboard text is pasted into the goal under a `Clipboard:` heading. The server rejects goals over 4,096 characters with a `400`, so a long clipboard fails the whole run.

That last one is a contract mismatch too. The client doesn't know about the server's limit, and the server doesn't know the goal is carrying an attachment.

### The event names drifted the same afternoon

The HTTP client maps server events to trace entries with a `switch`: `start`, `plan`, `launching`, `step`, `observe`, `think`, `done` and `error`. Those were the events the server's first design emitted, back when it only extracted page text and asked the model where to go next.

The companion commit that added the HTTP client landed at 16:51. The server commit that restructured the agent around one tool call per turn landed at 16:52. After that, the server emits `tool` and `step_result` where it used to emit `step` and `think`. The client's `switch` doesn't know them, so they fall through to the default branch and show up in the trace as raw JSON. `observe` also stopped carrying a `url`, so the trace says it observed some number of characters "from page".

Nothing breaks. The run completes and the summary arrives. But the trace, which was the point of the overlay, shows the least useful version of every step.

### Then the security pass flipped the order

Late that night, a security commit on the companion changed how it picks a transport. Its message: "prefer WebSocket when a session exists, require auth for HTTP /run mode". The new `configure()` checks for an active session ID first, and if there is one, goes straight to the WebSocket client without probing.

The problem is what happens before `configure()` runs. Earlier the same day I'd added multi-session conversations, and at startup `_bootstrap()` calls `sessionService.ensureInitialized()`, which creates a session and makes it active if there isn't one. Then it calls `configure()`. So by the time the transport is chosen, there is always an active session.

Reading the code as it stands, the HTTP path is never reached at startup. Against stateful-browser-agent, that brings back the reconnect loop the probe was added to fix.

<img src="/blog/client-assumed-a-protocol-never-shipped-decision.svg" alt="Transport decision before and after the security commit: before, probe GET /status and use HTTP /run on 200, else WebSocket; after, use WebSocket whenever an active session exists, and the session service always creates one at startup, so the probe is skipped">

*The probe still exists. Startup just never gets to it.*

### What I'd do instead

The root mistake was writing a client against a contract that existed only in a plan. A few things would have caught it earlier:

- **Write the contract next to the server.** A short file in the server repo listing endpoints and event types, with the server's tests checking the events against it. The client then copies that file, not a guess.
- **Ask, don't infer.** `/status` could return a small capabilities object, like `{ "transport": "sse", "events": [...], "maxGoalLength": 4096 }`. The client picks a transport from that, warns about unknown events, and checks the goal length before sending.
- **One test against the real Worker.** Not a mock. Start `wrangler dev`, run the client's connect logic, and assert that it ends up connected. That single test would have failed on the WebSocket assumption, on the event names, and on the session-first change.

### What I never verified

Everything about the current transport choice comes from reading the code. I haven't run the companion against a deployed stateful-browser-agent since the security commits, so the returning reconnect loop is a prediction, not an observation. The original loop is documented in the commit message. This one isn't documented anywhere yet.

I also don't know whether any backend exists that speaks the plan's WebSocket contract with client tools. The plan mentions a sibling backend under an old working name, and nothing like it is among my public repos.

The client was built for the server I planned. The server was built for the problem in front of it. Only one of them read the other's code.
