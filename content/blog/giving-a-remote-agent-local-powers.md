---
title: "Giving a remote agent local powers, carefully"
description: My Flutter menu-bar app lets a cloud browser agent ask for my clipboard, my screen and my files. The first version said yes to all of it. Here's what changed, and where the gates still don't reach.
path: /blog/giving-a-remote-agent-local-powers
published: 2026-06-15T12:00:00.000Z
category: ai
cover: /blog/giving-a-remote-agent-local-powers.png
thumbnail: /blog/thumbnails/giving-a-remote-agent-local-powers.png
---

<img src="/blog/giving-a-remote-agent-local-powers.png" alt="Local powers: a remote agent asks for clipboard, screenshot or a file, and an approval dialog on the Mac decides">

A browser agent running in the cloud can read web pages. It can't see what's on your screen, what you just copied, or the PDF sitting in your Downloads folder. [browser-agent-companion](https://github.com/aksharahegde/browser-agent-companion) is a Flutter menu-bar app for macOS that was meant to bridge that gap: the agent asks for something local, and the Mac provides it.

That's a remote process asking to read your clipboard. The first version of the app handed it over without asking. This post is about what the app does now, and the places where its gates still don't apply.

### What the agent can ask for

The bridge is `LocalToolExecutor`. When the server sends a tool call over the WebSocket, it's dispatched by name:

| Tool | What it does | Returns |
|---|---|---|
| `getClipboardText` | reads clipboard text | `{ text }` |
| `getClipboardImage` | reads a clipboard image | `{ base64, mime }` |
| `captureScreenshot` | captures the full screen | `{ base64, width, height }` |
| `pickFile` | opens the macOS file picker | `{ path, name, mime, base64? }` |
| `readFile` | disabled | an error |

The result goes back with an `addToolOutput` RPC call. Screenshots need the Screen Recording permission, so macOS adds its own prompt the first time.

### What the first version did

The initial commit was a working bridge with almost no friction:

- **No approval.** A tool call came in, the executor ran it, and the result went back.
- **`readFile` took any path.** The agent sent `{ "path": ... }` and got the file's contents as a string.
- **The auth token went in the URL**, as a `?token=` query parameter on the WebSocket.
- **The token was stored in SQLite**, in the app's settings table, next to the overlay position.
- **Clipboard attachment was on by default** for runs started from the overlay.

None of these were hidden. They were what you get when you build the happy path first. Three security commits that night, labelled P0, P1 and "remaining", worked through them.

### Ask every time

The P0 commit put `ToolApprovalService` in front of the executor. Every tool call from the server now goes through it:

1. Bring the overlay window to the front, so the dialog isn't hidden behind another app.
2. Show "Allow local tool?" with a plain description, like "Read text from your clipboard" or "Capture a screenshot of your screen".
3. Wait for Allow or Deny. Clicking outside the dialog doesn't dismiss it.

If you deny, the agent gets `{ "error": "User denied tool access" }` as the tool result, so it can carry on without the data instead of hanging. If the app can't find a window to show the dialog in, `requestApproval` returns `false`. It fails closed.

There's no "always allow". Every call asks, every time. That's tiring if an agent wants your clipboard five times in a row, and I left it that way on purpose. A remembered permission is a permission you stop thinking about.

<img src="/blog/giving-a-remote-agent-local-powers-gates.svg" alt="Trust boundary: tool calls from the remote agent cross a WebSocket, go through an approval dialog, then the local tool executor reads clipboard, screen or a user-picked file; separately, user-started workflows read clipboard and screenshot without a dialog">

*Server-initiated calls go through the dialog. Runs you start yourself don't.*

### The agent can't name a path

The same commit disabled `readFile`. It now returns:

> readFile is disabled; the agent must use pickFile so you choose the file

The difference matters. With `readFile`, the agent chooses the file, and a prompt-injected agent could ask for `~/.ssh/id_ed25519`. With `pickFile`, the agent can only ask for the macOS file picker to open. You choose the file, in a system dialog the agent can't fill in.

If the agent asks for the contents too (`includeContent: true`), the approval dialog adds a line: "The selected file contents may be sent to the agent." Files over 5 MB are refused.

### Tokens: header, Keychain, https

Three changes, one per commit:

- **Header, not query string.** P0 moved the token into an `Authorization: Bearer` header on the WebSocket handshake. Query strings end up in logs. Headers usually don't.
- **https for remote hosts.** P1 added `parseAgentHost()`. A remote agent host must use `https`. Only `localhost`, `127.0.0.1` and `::1` may use plain `http`, for local development.
- **Keychain, not SQLite.** The last commit moved the token into the macOS Keychain with `flutter_secure_storage`. On first launch, it copies any token it finds in the old settings row into the Keychain, then deletes the row. The same commit removed the `network.server` entitlement from the debug build, which a client that only makes outgoing connections doesn't need.

### What gets remembered

The app keeps a run history in SQLite: workflow name, status, start and end times, and the prompt. If a run included clipboard text or a screenshot, or its template used `{{clipboard}}`, the stored prompt is replaced with:

```
[Prompt redacted: run included sensitive attachments]
```

Otherwise it's stored truncated to 280 characters. The summary column holds "Completed" or the error message, not the agent's answer.

That redaction only covers what goes to disk. The live trace in the overlay shows the full goal, clipboard included, for as long as the app is open.

### Where the gates don't apply

The approval dialog guards one direction: the server asking for something. It doesn't guard runs you start yourself.

Workflows are saved prompts you can bind to a global hotkey. Each one can attach clipboard text and a screenshot, and when you run it, the app reads both before sending the goal. No dialog. The reasoning is that pressing the hotkey is the consent, and I think that's right. But it means the gate depends on you remembering what each workflow attaches.

The defaults make that harder than it should be:

- The last security commit set the overlay's attachment toggles to off and shows a warning banner when you turn one on.
- But two of the three seeded workflows attach something. "Research this topic" pastes your clipboard into the prompt with `{{clipboard}}`. "Summarize latest PRs" takes a full-screen screenshot.
- And in the database schema, the `attachClipboard` column on workflows still defaults to `true`.

So the overlay is opt-in, and the workflows are opt-out. I'd flip the seeded screenshot off and change the column default to match the overlay.

### What I never verified

The approval path has never handled a real tool call from a real server, as far as I can tell. The backend this app was built for, [stateful-browser-agent](https://github.com/aksharahegde/stateful-browser-agent), has no client tools at all. Its tools all run server-side against Puppeteer. And it speaks `POST /run` with Server-Sent Events, not the WebSocket protocol the bridge listens on. I wrote about that mismatch separately.

So the dialog, the deny path and the `pickFile` flow are covered by unit tests on the executor and by reading the code, not by an agent actually asking. The test folder has small suites for the executor, host validation, connection URIs and redaction, and no test that drives the dialog.

The gates are in the right places. Nothing has knocked on them yet.
