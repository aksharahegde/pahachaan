---
title: "Tracing your coding agent with OpenTelemetry"
description: Claude Code can export OpenTelemetry spans for every turn, model call and tool run. How to turn them on and read them locally, and which parts of your session stay redacted unless you opt in.
path: /blog/tracing-a-coding-agent-with-opentelemetry
published: 2027-02-21T12:00:00.000Z
category: ai
cover: /blog/tracing-a-coding-agent-with-opentelemetry.png
thumbnail: /blog/thumbnails/tracing-a-coding-agent-with-opentelemetry.png
---

<img src="/blog/tracing-a-coding-agent-with-opentelemetry.png" alt="Tracing a coding agent: a Claude Code turn broken into model requests, tool calls and permission waits as OpenTelemetry spans">

A turn takes four minutes. When it finishes, the transcript tells you what happened, in order: a few model calls, a test run, a couple of file edits, a subagent. It doesn't tell you where the four minutes went. Was the model slow to start responding? Did the test suite take three of those minutes? Was the agent sitting on a permission prompt while I was in another window?

Claude Code can answer that with OpenTelemetry. It exports traces where each turn is a root span, and each model request, tool call and permission wait is a child with its own duration. Tracing is still marked beta, it's off by default, and most of the interesting content is redacted unless you opt in. This post covers how I'd turn it on locally, what to look at, and what ends up in the trace.

### Three signals, and why traces are the useful one here

The [monitoring docs](https://code.claude.com/docs/en/monitoring-usage) describe three kinds of telemetry, all off until you set `CLAUDE_CODE_ENABLE_TELEMETRY=1`:

- **Metrics**: counters for sessions, tokens, cost, lines changed, commits, PRs and active time. Good for dashboards across a team.
- **Events**: log records for prompts, tool results, API requests, errors, permission decisions and more. Good for audits.
- **Traces**: spans that tie one prompt to the model requests and tool runs it caused. Good for "why was this slow?"

Metrics and events tell you totals and what happened. Only traces show how a single turn was laid out in time. They need a second flag, `CLAUDE_CODE_ENHANCED_TELEMETRY_BETA=1`, and an exporter set with `OTEL_TRACES_EXPORTER`.

### The shape of a turn

Each prompt opens a `claude_code.interaction` span. Model calls, tool calls and hooks hang under it. A tool span has two children of its own: the time spent waiting for a permission decision, and the time spent running.

<img src="/blog/tracing-a-coding-agent-with-opentelemetry-spans.svg" alt="Span tree for one Claude Code turn: claude_code.interaction at the root, with claude_code.llm_request and claude_code.tool children; each tool span splits into tool.blocked_on_user and tool.execution, and a subagent's own llm_request and tool spans nest under the Agent tool span">

*One turn as a span tree. The split between waiting for approval and running is the part a transcript can't show you.*

When the Agent tool spawns a subagent, the subagent's model and tool spans nest under the parent's tool span, so a fan-out of background agents shows up as one tree instead of a pile of unrelated requests.

When tracing is on, Bash subprocesses also inherit a `TRACEPARENT` environment variable. If your test runner or build script is instrumented with OpenTelemetry, its spans can join the same trace under the tool call that started it.

### Turning it on locally

You need something that accepts OTLP and draws traces. Jaeger's all-in-one image is the simplest option I know of: one container with in-memory storage, OTLP on 4317 (gRPC) and 4318 (HTTP), and a UI on 16686. The command is from [Jaeger's getting started page](https://www.jaegertracing.io/docs/latest/getting-started/).

```bash
docker run --rm -d --name jaeger \
  -p 16686:16686 -p 4317:4317 -p 4318:4318 \
  cr.jaegertracing.io/jaegertracing/jaeger:2.23.0
```

Then point Claude Code at it:

```bash
export CLAUDE_CODE_ENABLE_TELEMETRY=1
export CLAUDE_CODE_ENHANCED_TELEMETRY_BETA=1
export OTEL_TRACES_EXPORTER=otlp
export OTEL_EXPORTER_OTLP_PROTOCOL=grpc
export OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4317
claude
```

Open `http://localhost:16686`, pick the `claude-code` service, and each turn is a trace. Spans are batched and exported every five seconds by default (`OTEL_TRACES_EXPORT_INTERVAL`), so give it a moment.

If you don't want a container, `OTEL_TRACES_EXPORTER=console` prints spans to stdout. In the interactive UI that collides with the terminal rendering, so I'd only use it with `claude -p` for a one-off prompt.

If nothing shows up, the docs suggest starting with `claude --debug-file <path>` and looking for `[3P telemetry]` errors in that file. Lines tagged `[Anthropic telemetry]` are Anthropic's own operational telemetry, not a problem with your exporter.

### What to look for

A few span attributes do most of the work:

- **`claude_code.tool.blocked_on_user`** has a `duration_ms` and a `decision` (`accept`, `reject`, `cancelled`) with a `source` such as `config`, `hook` or the user. Long blocked spans on a turn you thought was running unattended mean your permission rules are asking more often than you think.
- **`claude_code.llm_request`** carries `ttft_ms` (time to the first stream event), `duration_ms`, `input_tokens`, `output_tokens`, `cache_read_tokens` and `cache_creation_tokens`. A request with almost no cache reads in the middle of a long session is worth a second look. So is one with a high `attempt` count, which means retries.
- **`effort`** on each model request records the effort level that was actually sent. If you've set effort caps or locks, this is where you check they applied.
- **`claude_code.tool.execution`** has `success`, an `error_class` like `Error_ENOENT` or `ShellError`, and its own duration. For Bash, the parent tool span adds `bash_command_class` and `bash_argv0` from a fixed list, like `vcs` and `git`, without the full command.
- **`agent_id` and `parent_agent_id`** tell you which subagent made a request.

The December releases added more. Version 2.1.346 put `error.type`, request settings and the names of tools on spans, and failed turns now end with status error. The [changelog](https://code.claude.com/docs/en/changelog) warns that this changes dashboards and alerts that count error spans.

### What's captured by default, and what's opt-in

This is the part I'd read before turning anything on. A trace backend can become a full copy of your sessions if you flip every switch.

<img src="/blog/tracing-a-coding-agent-with-opentelemetry-gates.svg" alt="Two columns: captured by default includes timings, token counts, model, effort, tool names, error classes, prompt length and user email when signed in with OAuth; opt-in includes prompt text, full Bash commands and file paths, tool output, raw API bodies, custom system prompts and host name">

*What a trace carries with only the two enable flags set, and what each extra variable adds.*

By default, spans carry timings, token counts, model, tool names and error classes. Prompt text shows up as `<REDACTED>`, with only its length recorded. Each extra gate adds something:

- `OTEL_LOG_USER_PROMPTS=1` adds prompt text.
- `OTEL_LOG_TOOL_DETAILS=1` adds tool input: full Bash commands, file paths, skill and subagent names.
- `OTEL_LOG_TOOL_CONTENT=1` adds a `tool.output` span event with file contents and command output, truncated at 60 KB per attribute.
- `OTEL_LOG_SYSTEM_PROMPTS`, new in 2.1.346, puts custom and appended system prompts on spans.
- `OTEL_LOG_RAW_API_BODIES` emits whole Messages API requests and responses, which "can include the entire conversation history". It's ignored in project and local settings, so a cloned repo can't turn it on for you.

Two defaults are worth knowing. When you sign in with OAuth, `user.email` is included in telemetry attributes. It goes only to the endpoint you configure, never to Anthropic, but it's there unless your backend strips it. The machine's host name is the opposite: off unless you set `OTEL_RESOURCE_INCLUDE_HOST=1`.

There's also a "detailed beta tracing" mode, behind `ENABLE_BETA_TRACING_DETAILED`, that adds hook spans and more content attributes. The docs say to use it for debugging only, and for interactive sessions it needs your organization to be allowlisted.

### Trade-offs

Tracing is beta, and the docs say so. Attribute names have been added release by release, so anything you build on top of them, a dashboard or an alert, can break on an update. The 2.1.346 change to error status is one example.

The content gates are the bigger decision. Without them, a trace answers "where did the time go" and very little else. With them, your tracing backend holds prompts, commands and file contents, and it needs the same care as the transcripts. Locally, in a Jaeger container that disappears when you stop it, I'd turn on `OTEL_LOG_TOOL_DETAILS` without much thought. For a shared backend, I'd keep content off and add it per investigation.

### What I haven't measured

I don't have numbers for tracing overhead, and the docs don't give any. With the default five-second batch it should be small, but that's an expectation, not a measurement.

I also haven't checked how complete the trees are for every surface. The docs cover the terminal, the SDK and `-p`, and mention cloud sessions separately. If you trace desktop or cloud sessions, check the span tree against what you saw happen before you trust it for a team dashboard.

The transcript says what the agent did. The trace says what it was waiting on.
