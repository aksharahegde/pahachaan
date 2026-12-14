---
title: "From one-shot extraction to an observe-think-act loop"
description: The first version of my browser agent could read pages but not use them. Here's why it became structured snapshots plus one Puppeteer tool call per turn, and what that loop costs.
path: /blog/one-shot-extraction-to-tool-loop
published: 2026-06-15T12:00:00.000Z
category: ai
cover: /blog/one-shot-extraction-to-tool-loop.png
thumbnail: /blog/thumbnails/one-shot-extraction-to-tool-loop.png
---

<img src="/blog/one-shot-extraction-to-tool-loop.png" alt="From one-shot extraction to a tool loop: snapshot the page, let the model pick one tool call, run it in Puppeteer, repeat">

The first version of [stateful-browser-agent](https://github.com/aksharahegde/stateful-browser-agent) could read the web and nothing else. You gave it a goal, it opened a page, pulled out the text, and asked a model whether to go somewhere else or stop. It could summarize documentation. It couldn't type into a search box.

That version lasted a few hours. By the end of the same day, it had been replaced by a loop where the model sees the page's interactive elements and picks one action at a time. This post is about why the first design couldn't grow into the second, and what the second one costs.

### What the first version did

The core was one function, `navigateAndExtract(browser, url)`. For every step, it opened a new page, waited for `domcontentloaded`, read `document.body.innerText`, collapsed blank lines, truncated to 8,000 characters, and closed the page.

The agent loop around it was simple:

1. Start at a hardcoded URL: `https://developers.cloudflare.com/browser-rendering/`.
2. Extract the page text.
3. Ask Llama 3.3 70B on Workers AI for a JSON decision: `navigate` with a `next_url`, `extract`, or `done` with a `summary`.
4. Repeat, up to 10 steps.

The prompt got the first 3,000 characters of the current page and a list of previous steps, each trimmed to 200 characters of observation.

It had a bug that says a lot about the design. `extract` was meant to mean "note this and keep going". But the loop always navigated to `currentUrl` at the top of each step, and `extract` didn't change it, so the agent reloaded the same page until it ran out of steps. The fix commit describes it as re-navigating "the same URL up to MAX_STEPS times".

### Why it couldn't grow

The problem wasn't the prompt. It was that the only verb was "go to a URL".

A lot of what people want from a browser agent has no URL. Clicking a button that opens a modal. Choosing a country from a dropdown. Typing a query and pressing Enter. Filling in a form across three fields and submitting it. None of those can be expressed as `next_url`.

And the page didn't survive between steps. `navigateAndExtract` opened a fresh page and closed it every time. Even if the model could have said "type into `#email`", the page with that field would be gone by the next turn.

So the change had to cover three things: a page that lives for the whole task, a vocabulary of actions beyond navigation, and an observation format that tells the model what it can act on.

### The spec: one tool call per turn

I wrote the design down first, in `docs/superpowers/specs/2026-06-13-interactive-browser-agent-design.md`. The model answers with exactly one JSON tool call per turn, from seven:

```json
{ "tool": "fill",   "args": { "target": "#email", "label": "Email", "value": "user@example.com" } }
{ "tool": "click",  "args": { "target": "button[type=submit]", "label": "Sign In", "reobserve": true } }
```

The others are `select`, `hover`, `submit`, `navigate` and `done`. `label` is only for logging. `reobserve` lets the model ask for a fresh snapshot after a `click` or `hover`, when it expects the page to change. `navigate` and `submit` always re-snapshot. `fill` and `select` never do, because typing into a field rarely changes what's on the page, and every snapshot costs context.

The spec also split failures in two. Hard stops end the run: a blocked URL, repeated unparseable output, a crashed browser. Soft failures go back to the model as a tool result, like `{"result": "error", "message": "Element not found: #email"}`, so it can try another selector.

<img src="/blog/one-shot-extraction-to-tool-loop-loop.svg" alt="Before and after: before, each step opens a new page, extracts text and asks for navigate, extract or done; after, one page lives for the whole task, the model gets a snapshot of interactive elements, returns one tool call, Puppeteer runs it and the result is appended to the message history">

*Before, the page died every step. After, the page lives for the task and the history carries what happened.*

### What the model sees

`snapshotPage()` replaced `navigateAndExtract()`. It runs one `page.evaluate` that walks the DOM and returns two sections:

```
=== Interactive Elements ===
[input]   label="Email"   selector="#email"   type=email
[button]  label="Sign In"   selector="button:nth-of-type(1)"

=== Page Content ===
<innerText, truncated to 3000 chars>
```

It lists inputs (except `type=hidden`) and textareas, selects with their first 10 options, buttons, and the first 10 links. Labels come from a `<label for>`, then `aria-label`, then `placeholder`, then inner text. Selectors come from `#id`, then `[name]`, then `[placeholder]`, and finally `tag:nth-of-type(n)`.

That last fallback is weaker than it looks. `button:nth-of-type(1)` doesn't mean "this button". It means "any button that's the first button among its siblings", and `page.click` takes the first match in the document. On a page with several button groups, the model can be handed a selector that points somewhere else. A short parent path would fix most of it.

### The loop

`agentLoop` now opens one browser and one page per task and keeps both until the end. Each turn:

1. `decide()` builds the message history and calls the model with `response_format: { type: "json_object" }`.
2. The output is parsed and checked. A later commit added argument validation per tool, so `fill` without a `value` or `navigate` without a `url` is treated as unparseable instead of reaching Puppeteer.
3. Two failed attempts in a row and the agent stops with `done`.
4. `executeToolCall()` runs the action and returns `{ result, message?, observation? }`.
5. The tool call goes into history as an `assistant` message, and the result, plus any new snapshot, goes in as a `user` message.

`MAX_STEPS` went from 10 to 30, because a form takes several calls where reading a page took one.

Puppeteer needed a few fixes once real actions were in play. `page.select()` wants the option's `value` attribute, not the text the model saw, so `select` now looks up the matching option first. `fill` clears the field before typing, since `page.type` appends. And `submit` registers `waitForNavigation` before calling `form.submit()`, inside a `Promise.all`, so it doesn't miss a fast navigation.

### Where the state lives

Each session is a Durable Object, `AgentSession`, built on the Cloudflare Agents SDK. Its state holds the goal, the steps so far, a status (`idle`, `running`, `done` or `error`), the final summary and the time of the last run. `GET /status` returns it, so a client that drops the stream can still see where the run got to.

`POST /run` refuses with `409` if the status is already `running`, and with `429` and a `Retry-After` if the session ran within the cooldown (`AGENT_RUN_COOLDOWN_MS`, 10 seconds in `wrangler.jsonc`). Otherwise it starts the loop inside `ctx.waitUntil` and immediately returns a `text/event-stream`. The loop writes events into that stream as it goes: `start`, `plan`, `launching`, `observe`, `tool`, `step_result`, then `done` or `error`. The demo page at `/` just prints them.

### What it costs

The biggest cost is context. Every snapshot that comes back is appended to the history and stays there. A snapshot can carry 3,000 characters of page text plus the element list, and a run can take 30 turns. The model, `@cf/meta/llama-3.3-70b-instruct-fp8-fast`, has a [24,000-token context window](https://developers.cloudflare.com/workers-ai/models/llama-3.3-70b-instruct-fp8-fast/) on Workers AI. With the usual rough estimate of four characters per token, a dozen or so full snapshots is a large share of that. I haven't measured where real runs end up, but nothing in the loop trims old observations.

It's also slightly worse than it needs to be. `buildMessages()` puts `firstObservation` in the opening user message, and the loop reassigns that variable to the latest snapshot after each re-observe. So the newest snapshot is sent twice: once at the top, once at the end of the history.

The rest are smaller. `domcontentloaded` fires before most client-rendered apps have drawn anything, so a snapshot of a single-page app can come back nearly empty. And there's one browser per run with no persistence across runs, so a login doesn't survive to the next task. The spec lists that as out of scope, along with iframes, file uploads and CAPTCHAs.

### What I never verified

There are eight test files, and they're unit tests: prompt builders, `executeToolCall` against a mocked page, routing with mocked Durable Object bindings, URL safety, rate limiting. None of them drive a real browser, and the repo has no record of end-to-end runs on real sites. I can't tell you how often Llama picks the right selector on a real form.

One failure mode I can only see in the code. If the isolate dies mid-run, the `catch` that sets `status: "error"` never runs, and the persisted state stays `running`. As far as I can tell, every later `/run` for that session would then get a `409`. I haven't tested it, and a timestamp-based expiry on the running status would cover it either way.

Going from extraction to a loop took one afternoon. Making the loop fit in 24,000 tokens is the part that's still open.
