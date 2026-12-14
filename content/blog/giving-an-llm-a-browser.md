---
title: "Giving an LLM a browser on Cloudflare: Durable Objects, Puppeteer and a 7-tool loop"
description: A 3-hour Cloudflare hackathon build. An LLM agent that fills forms and clicks through real pages on Browser Rendering, and the SSRF fence around it.
path: /blog/giving-an-llm-a-browser
published: 2026-12-16T12:00:00.000Z
category: engineering
cover: /blog/giving-an-llm-a-browser.png
thumbnail: /blog/thumbnails/giving-an-llm-a-browser.png
---

<img src="/blog/giving-an-llm-a-browser.png" alt="Giving an LLM a browser: a browser window with a form being filled by an agent, inside a dashed fence with a shield badge">

Most "AI agent browses the web" demos fetch a page and summarize it. That's useful, but it isn't how the web works for people. The things you actually need are behind a login form, a dropdown, a menu that only opens on hover, a submit button that takes you somewhere else.

In June, the Cloudflare team ran a hackathon in Bengaluru. My friend and ex-colleague [Fayaz Ahmed](https://github.com/fayazara) was there from the Cloudflare side. The brief was simple: every participant builds and submits an app or tool on the Cloudflare stack. Anything, as long as it runs on Cloudflare. We had three hours.

I built an agent that *interacts* with pages. You give it a goal in plain English, and it navigates, fills inputs, picks dropdown options, clicks and submits until it's done. It runs entirely on Cloudflare: no VM, no local Chrome, no Playwright server to babysit.

The repo's first commit is at 14:01. The tool loop that makes it interesting landed at 16:52. This post is about what got built in that window, what I fixed later that night, and what's still rough. It's not complete, but it's done. It was a hackathon project, and it stays one.

### The stack in one picture

Three Cloudflare products do almost all the work:

- **Browser Rendering** gives you a real headless Chrome through `@cloudflare/puppeteer`.
- **Workers AI** runs the model: `@cf/meta/llama-3.3-70b-instruct-fp8-fast`, in JSON mode.
- **A Durable Object** (a small stateful object Cloudflare runs for you, one instance per ID) holds each session's run.

A Worker sits in front, handles auth and CORS, and routes each request to that caller's `AgentSession` Durable Object. The object runs the loop and streams progress back as Server-Sent Events (SSE): `start`, `plan`, `launching`, `observe`, `tool`, `step_result`, `done` or `error`.

<img src="/blog/giving-an-llm-a-browser-architecture.png" alt="Architecture: the CUA Companion Mac app and any HTTP client send POST /run to a Worker, which routes over RPC to the AgentSession Durable Object. The Durable Object runs a 7-tool loop, calls Workers AI for decisions and Browser Rendering for page actions, validates URLs, and streams SSE events back to the client">

*Everything on the right runs on Cloudflare. The Mac app on the left is optional.*

The whole config is short. `wrangler.jsonc` has one `browser` binding, one `ai` binding and one SQLite-backed Durable Object class. Both bindings are marked `remote: true`, so even `wrangler dev` on my laptop was driving real Cloudflare browsers. That mattered with a three-hour clock. There was no local setup to get wrong.

### Version one could only read

The first working version was an Observe → Think → Act loop around a single action, `navigateAndExtract`. It could go to a page and tell you what was on it. That's the fetch-and-summarize demo I didn't want to build.

So, with about forty minutes left, I rewrote it. I wrote a short design spec and an implementation plan (both are in the repo under `docs/`), then replaced the "decide what to do next" prompt with a strict tool-call protocol. The commits land five minutes apart: `ToolCall` replaces the old `Decision` type, then `snapshotPage`, then `executeToolCall`, then the new loop.

The rewrite didn't make the model smarter. It gave the model a smaller, stricter vocabulary, and that turned out to matter more.

### The 7-tool loop

The model can do exactly seven things:

```ts
export type ToolCall =
  | { tool: "navigate"; args: { url: string } }
  | { tool: "fill";     args: { target: string; label?: string; value: string } }
  | { tool: "click";    args: { target: string; label?: string; reobserve?: boolean } }
  | { tool: "select";   args: { target: string; label?: string; value: string } }
  | { tool: "hover";    args: { target: string; label?: string; reobserve?: boolean } }
  | { tool: "submit";   args: { target?: string } }
  | { tool: "done";     args: { summary: string } };
```

That union is the entire protocol. Each turn, the model returns one JSON tool call. The Durable Object runs it against the page, appends the result to the message history, and asks again. The run stops when the model calls `done`, or after 30 steps.

A few decisions in there are worth explaining.

**`done` is a tool.** Finishing is an action the model takes on purpose, with a summary attached. I don't try to guess from prose whether it thinks it's finished.

**Re-observing the page is selective.** `navigate` and `submit` always take a fresh snapshot, because the page has almost certainly changed. `fill` and `select` never do. `click` and `hover` only re-snapshot when the model sets `reobserve: true`, so the model decides when it expects a dropdown or a modal to appear. Snapshots are the expensive, token-heavy part of each turn, and most actions don't need one.

**Nothing half-formed gets executed.** Before anything touches the page, `decide()` checks the tool name and the required arguments for that tool. A `fill` without a `value` is rejected. If the model returns something invalid twice in a row, the loop stops with a `done` and whatever it last saw, instead of guessing.

**Failures come in two kinds.** "Element not found" or a timeout goes back to the model as a tool result, so it can try a different selector. The system prompt tells it to give up after two consecutive errors. An unsafe URL is different: it ends the run immediately. More on that below.

### What the model actually sees

The model never gets raw HTML, and it never gets screenshots. `snapshotPage` runs inside the page and turns it into two plain-text sections:

```text
=== Interactive Elements ===
[input]   label="custname"    selector="[name="custname"]"    type=text
[input]   label="custtel"     selector="[name="custtel"]"     type=tel
[input]   label="custemail"   selector="[name="custemail"]"   type=email
[input]   label="size"        selector="[name="size"]"        type=radio      value="small"
[input]   label="size"        selector="[name="size"]"        type=radio      value="medium"
[input]   label="size"        selector="[name="size"]"        type=radio      value="large"
[input]   label="topping"     selector="[name="topping"]"     type=checkbox   value="bacon"
[input]   label="topping"     selector="[name="topping"]"     type=checkbox   value="cheese"
[input]   label="topping"     selector="[name="topping"]"     type=checkbox   value="onion"
[input]   label="topping"     selector="[name="topping"]"     type=checkbox   value="mushroom"
[input]   label="delivery"    selector="[name="delivery"]"    type=time
[textarea]   label="comments"   selector="[name="comments"]"  type=textarea
[button]  label="Submit order"   selector="button:nth-of-type(1)"

=== Page Content ===
Customer name:
Telephone:
E-mail address:
Pizza Size
 Small
 Medium
 Large
...
```

*What `snapshotPage` produces for httpbin's [pizza order form](https://httpbin.org/forms/post). Columns aligned and page text trimmed for reading.*

Every interactive element gets a label and a selector, and the model is told to use only selectors from this list. Selectors prefer `#id`, then `[name]`, then `[placeholder]`, and fall back to `tag:nth-of-type(n)`. Labels come from the associated `<label for>`, then `aria-label`, then the placeholder, then the element's text. To keep the prompt small, it lists only the first 10 links and the first 10 options of each dropdown.

That snapshot already shows two weak spots. This form wraps its inputs in `<label>` tags without `for` attributes, so every label falls back to the raw field name. And all three size radios get the *same* selector, `[name="size"]`, as do all four topping checkboxes. The list promises the model a way to click "medium", and then gives it a selector that can't tell medium from large.

Three bugs from that evening taught me something about Puppeteer:

- **`fill` appended text.** Typing into a field that already had a value added to it. The fix clears the value before typing.
- **`select` wanted the wrong thing.** `page.select()` takes an option's `value` attribute, but the model naturally asks for the visible text ("United States"). The fix looks up the option by text first, then by value.
- **`submit` raced the navigation.** Submitting the form and waiting for the next page have to start together, in a `Promise.all`, or the wait misses the navigation it's waiting for.

### Where Durable Objects fit, and where they don't

Each caller gets their own `AgentSession` Durable Object. The session ID is the first 32 hex characters of a SHA-256 hash of the bearer token. Without a token, it falls back to a validated `X-Session-Id` header, and then to a shared `demo-session`.

The object stores the goal, the steps so far, the status, the final summary and the time of the last run. `GET /status` returns all of it, so a client that disconnects can come back and see what happened.

Its more useful job is being the lock. If a run is already going, a new `POST /run` gets a `409`. If the last run started less than 10 seconds ago (configurable with `AGENT_RUN_COOLDOWN_MS`), it gets a `429` with a `Retry-After` header. Because there's exactly one object per session, "one run at a time" is correct without any extra coordination.

Now the honest part, because the repo is called *stateful*-browser-agent: **the browser isn't stateful.** Each task opens one page and closes it, and the browser, in a `finally` block. Cookies and logins don't carry over from one run to the next. That's explicitly out of scope. "Stateful" here means the run record and the guardrails, not a browser that stays logged in between tasks.

### The fence

Once a model can choose URLs, a headless browser running in your infrastructure is a server-side request forgery (SSRF) tool waiting to happen. The model picks where to go, and the pages it reads can try to steer it. "Go to `http://169.254.169.254`" is an easy instruction to hide in a page.

So every URL the model picks goes through a series of checks before the browser loads it:

<img src="/blog/giving-an-llm-a-browser-url-checks.png" alt="URL checks in order: 1. hostname check (HTTPS only, private ranges, localhost, internal and cloud metadata hosts blocked), 2. optional domain allowlist, 3. DNS over HTTPS resolution where every IP must be public, then the browser loads it, and 4. the final URL is checked again after every navigation, click, hover and submit">

1. **Hostname check.** HTTPS only. Blocks `localhost`, the private IPv4 ranges, link-local `169.254.*`, IPv6 loopback and unique-local addresses, IPv4-mapped IPv6 (`::ffff:`), `*.internal`, bare-integer hosts and the cloud metadata hostnames.
2. **Allowlist.** If `AGENT_ALLOWED_HOST_SUFFIXES` is set, only those domains and their subdomains pass.
3. **DNS.** The hostname is resolved through Cloudflare's DNS-over-HTTPS endpoint, for both A and AAAA records. *Every* returned IP has to be public. No answer means blocked.
4. **Check again after it loads.** The URL the page actually ends up on is validated again after the first load and after every `navigate`, `click`, `hover` and `submit`. A public page that redirects to a private address still gets stopped.

Auth is optional but there: set `AGENT_API_KEY` and `/run` and `/status` require a bearer token. `ALLOWED_ORIGINS` replaces wildcard CORS with an allowlist.

The commit log shows the order things actually happened in. During the three hours, there was a basic hostname check, and then a patch for the gaps I'd missed (`0.0.0.0`, `::` and IPv4-mapped IPv6). The redirect check came at 21:21 that night. The DNS checks, session isolation, rate limits and auth came in two security passes just after midnight. Three hours was enough to give a model a browser. Making it reasonably safe took the rest of the night.

Two risks are still open:

- **Prompt injection.** Page content goes straight into the model's context. A page can tell the model to do something else, and nothing here stops that. The README says so, and I'd rather say it again here.
- **Two separate DNS lookups.** The Worker resolves the hostname to check it, and then the browser resolves it again on its own to load it. A DNS rebinding attack could, in principle, answer the two lookups differently. The post-navigation check catches a changed URL, not a changed IP.

### Why there's a Mac menu-bar app

A cloud browser can't see your machine. If you want the agent to use what's on your clipboard, or look at a screenshot, something local has to hand it over.

That's what [CUA Companion](https://github.com/aksharahegde/browser-agent-companion) is for. It's a Flutter app for macOS that lives in the menu bar. It has a floating overlay with a live trace of each run, a session switcher, saved workflows stored in SQLite with global hotkeys, and local tools for clipboard, screenshots and files, each behind user approval. Its first commit is at 15:18, so I built it in the same three hours, alongside the backend.

It also has the most interesting mismatch in the project. I designed the companion around the Agents SDK WebSocket contract, where the agent can call tools on the client and the client sends results back. The backend I actually shipped doesn't speak that. It has `POST /run` and an SSE stream.

The fix, at 16:51, was a probe: the app calls `GET /status`, and if the worker answers, it switches to a plain HTTP client for `/run`. Over HTTP, clipboard text gets pasted into the goal, and screenshots aren't supported at all. So the local tool bridge, the main reason the app exists, only fully works against a backend that doesn't exist yet.

The same late-night security passes reached the app too: the token lives in the macOS Keychain, remote hosts must use HTTPS (localhost is allowed for development), run history is redacted, and clipboard and screenshot attachments are opt-in and off by default.

### What it doesn't do

- **Choosing a start URL is a heuristic.** `inferStartUrl` turns "go to X" into `https://www.X.com/`, knows a couple of hard-coded sites, and otherwise starts from a DuckDuckGo search. It's fine for a demo and wrong for plenty of real goals.
- **No file uploads, iframes, multiple tabs or CAPTCHAs.**
- **No persistent cookies.** Every run starts logged out.
- **JSON mode, not native function calling.** Llama 3.3 70B returns JSON that I parse and validate myself, which is exactly the part that broke six months later.
- **Fragile fallback selectors.** `nth-of-type` breaks as soon as a dynamic page reorders its elements.
- **The companion's local tools** need a WebSocket backend that doesn't exist.

There are Vitest tests for URL safety, auth, CORS, rate limiting, session IDs, prompts and tools, running in Cloudflare's Workers test pool. I didn't measure anything like steps per task or success rate during the event, so I won't put numbers here.

### Running it again, six months later

To get screenshots for this post, I ran the June code again in December, through `wrangler dev` against the real Browser Rendering and Workers AI services. It didn't work, and the reasons are more interesting than a clean demo would have been.

**Every run gave up after one step.** The first two runs both ended with `Could not parse LLM response` right after the first snapshot. Logging the raw output showed why: in JSON mode, the Workers AI binding now returns an OpenAI-style `chat.completion` object, with the text in `choices[0].message.content`. My code reads `output.response`, which no longer exists, so every decision came back as an empty string. The validation did its job, though. Two empty answers, so the loop stopped with a `done` instead of guessing.

**Fixing that wasn't enough.** Once I read the right field, the model's JSON itself was broken: `{"tool":"navigate','args':{'url':...`, with mixed quotes and stray text after it. Switching `response_format` from plain `json_object` to a `json_schema` with the seven tool names as an enum fixed it straight away. Both changes are a few lines in `decide()`. I made them in a local copy to get the run below. They aren't in the repo.

**The default start page stopped cooperating.** Goals without "go to X" start from a DuckDuckGo search, and DuckDuckGo started resetting connections from Browser Rendering. I started from `example.com` instead and let the model navigate from there.

**Losing the client locks the session.** My first screenshot script crashed mid-run. With nobody reading the SSE stream, the loop's next `writer.write` never resolved, and the session stayed `running`. Every new run on it got a `409`. The lock that makes "one run at a time" correct also has no timeout.

With those worked around, the agent filled and submitted the httpbin pizza form, using test details:

<img src="/blog/giving-an-llm-a-browser-demo-run.png" alt="The Stateful Browser Agent demo UI after a finished run: the agent navigates to httpbin's pizza form, fills name, phone and email, fails a select on the size radios, recovers by clicking the medium and mushroom options, fills the delivery time, submits, and reports the form data the server echoed back">

*The demo UI at `/`, showing the event stream from a real run in December. I captured the stream with `curl` and replayed it into the page for the screenshot.*

Ten tool calls, one error. The error is the radio problem from the snapshot section, happening for real. The model tried `select` on `[name="size"]`, Puppeteer failed because a radio button isn't a `<select>`, and the error went back to the model as a tool result. On the next turn it clicked `[name="size"][value="medium"]`, a selector that isn't in the snapshot at all, and then did the same for the mushroom checkbox. It broke the "only use listed selectors" rule, and that's the only reason it finished. The soft-failure path worked exactly as designed. The snapshot is what needs fixing.

The final `done` summary was the form httpbin echoed back, field for field: name, phone, email, `"size": "medium"`, `"topping": "mushroom"`, `"delivery": "19:30"`.

### Where it stands

Both repos are public: the backend at [aksharahegde/stateful-browser-agent](https://github.com/aksharahegde/stateful-browser-agent) and the Mac app at [aksharahegde/browser-agent-companion](https://github.com/aksharahegde/browser-agent-companion). There's no hosted demo. `npm run dev` runs it against your own Cloudflare account.

I'm not taking it further. If I were, the work is clear: move the backend onto the Agents SDK WebSocket contract so the companion's local tools work end to end, add opt-in browser session reuse, and find a real answer to prompt injection. If you want to pick any of that up, the contract between the two repos is the obvious place to start.

The tool loop was the easy part: seven verbs and a JSON schema, written in the last twenty minutes. Most of the engineering went into deciding where the agent isn't allowed to go.

Thanks to [Fayaz Ahmed](https://github.com/fayazara) and the Cloudflare team for running the hackathon in Bengaluru and giving us three hours to play with the stack. Fayaz is a genuinely nice person and a very talented builder who keeps shipping inventive tools and apps. He's worth a [follow on X](https://x.com/fayazara).
