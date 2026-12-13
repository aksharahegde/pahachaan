---
title: "Resuming a local LLM chat without a session API"
description: Ollama keeps no conversation between requests, so fxidian resumes saved chats from engine checkpoints, with a trimmed transcript as the fallback. Here's the restore order, the budgets, and one gap between the plan and the code.
path: /blog/resuming-local-llm-chat-without-sessions
published: 2026-12-27T12:00:00.000Z
category: ai
cover: /blog/resuming-local-llm-chat-without-sessions.png
thumbnail: /blog/thumbnails/resuming-local-llm-chat-without-sessions.png
---

<img src="/blog/resuming-local-llm-chat-without-sessions.png" alt="Resuming a local LLM chat: checkpoint sidecar first, trimmed transcript as fallback">

You close Obsidian with a half-finished chat in [fxidian](https://github.com/aksharahegde/fxidian), my local AI chat plugin. The next day you open it from history and type "ok, now do the same for the other note". For that to work, the model has to know what "the same" and "the other note" mean.

Nothing on the server side remembers. Ollama's chat endpoint takes the full list of messages on every request. Its [API docs](https://github.com/ollama/ollama/blob/main/docs/api.md) describe the `messages` field as something that "can be used to keep a chat memory". Memory is the client's job. In fxidian the client is [libfx](https://www.npmjs.com/package/libfx), an agent engine compiled to WebAssembly and running inside the plugin, and its state is gone when Obsidian closes.

So resume is something the plugin has to build. This post is about how it does that, based on the code in `src/history/` and `src/backend/`.

### What there is to resume from

There are two things on disk after a chat.

The first is the **history file**, the Markdown note in `fxidian-chats/` with every user and assistant message. It's readable, editable, and it's the source of truth for what the chat panel shows.

The second is a **checkpoint**. libfx 0.0.18 has `engine.checkpoint()`, which returns the engine's state as bytes, and `createFxEngine({ checkpoint })`, which builds a new engine from them. The phase-0 spike in `docs/spikes/2026-12-07-phase0.md` tried this first: after one tool-call turn, the checkpoint was 3,957 bytes, and "restored model remembered the note it read".

The same mechanism handles model switching. libfx has no `setModel`, so switching models means checkpoint, close, and create a new engine with the new model and the old checkpoint. Resume and model switch are the same code path.

### Two copies, written in order

When autosave is on, every save does two things in sequence. It writes the Markdown file, with `updated` in the frontmatter set to now. Then it asks the engine for a checkpoint and writes it to `<pluginDir>/checkpoints/<id>.bin`, where `<id>` is the chat's stable id. The id has to match `^[A-Za-z0-9_-]+$` before it's used in a path.

If the file save fails, you get a notice and no checkpoint is written. If the checkpoint fails, it's logged and the chat is still saved. With autosave off, neither happens.

Sidecars can outlive their chats, so on startup the plugin prunes any checkpoint whose id no longer matches a chat file. A comment in the store says why this has to wait until Obsidian's metadata cache is resolved: "an incomplete cache would delete live sidecars".

### The restore order

Opening a saved chat goes through `seedFor`, then `restore`:

1. **Pick a seed.** If a sidecar exists and its file mtime is at least the chat's `updated` time, use the checkpoint, with the messages kept as a fallback. Otherwise, use the transcript.
2. **Try the checkpoint.** Create an engine from the bytes. libfx emits a `checkpoint.mismatch` event when something changed since the checkpoint was taken. If the change includes `libfxVersion` or `toolSchemaHash`, the checkpoint is treated as stale, the engine is closed, and restore moves on.
3. **Fall back on anything.** Any error while restoring, not just a version error, drops to the transcript. That's a deliberate commit: "fall back on any checkpoint error".
4. **Seed from the transcript.** Render the saved messages into the engine's instructions and create a fresh engine.

<img src="/blog/resuming-local-llm-chat-without-sessions-restore.svg" alt="Restore flow: open chat; if the sidecar is at least as new as updated, create an engine from the checkpoint; if that throws or libfx reports a version or tool schema mismatch, fall back to rendering the transcript into instructions within 64 KiB and 40 percent of the context window; otherwise resume from the checkpoint">

*The checkpoint is the fast path. The transcript is the path that always works.*

The `toolSchemaHash` check matters more than it looks. If I change a tool's input schema in a release, a checkpoint from the old version describes a conversation with tools that no longer exist in that shape. Throwing that away is better than restoring it.

### The fallback: a transcript in the instructions

The transcript doesn't go back in as chat turns. It goes into `instructions`, the engine's system prompt, as a block that starts with "Previous conversation (most recent last):".

Two limits apply, and `renderTranscript` stops at whichever comes first:

- **Bytes.** libfx caps `instructions` at 64 KiB. The transcript gets 65,536 bytes minus the size of the base instructions minus a 256-byte safety margin.
- **Tokens.** 40% of the effective context window, estimated as characters divided by four.

The effective window is the `numCtx` setting if you've set one. Otherwise it's the model's reported context length, capped at 8,192. A test in `tests/backend/libfx-backend.test.ts` pins this down: with a model reporting 40,960 tokens and no setting, the transcript stays within `8192 * 0.4`, about 3,276 tokens. The cap is conservative on purpose. The README tells you to set `OLLAMA_CONTEXT_LENGTH` on the Ollama side, because its OpenAI-compatible endpoint ignores `num_ctx`, so the plugin can't assume a bigger window is actually in effect.

The other 40% belongs to the active note. `docs/PLAN.md` splits it so that note plus history stay under 80% of the window, leaving the rest for the reply.

Trimming walks backwards from the newest message, adding whole messages until the next one wouldn't fit. If anything was dropped, the header gets a second line: "(Earlier messages omitted.)" The first version went the other way: drop the oldest message, reassemble the whole string, re-measure, repeat. That's quadratic on a long chat. The perf commit replaced it with a single backwards walk, and in the same change cut the transcript's share from 50% to 40%, so note and history fit together. The wall-clock limits in the seed test were relaxed later, after GitHub runners blew a separate 500 ms budget in the diff tests.

<img src="/blog/resuming-local-llm-chat-without-sessions-budget.svg" alt="Budget diagram: an 8,192-token default window split into 40 percent for the active note, 40 percent for the resume transcript, and 20 percent left for the reply; separately, the transcript must also fit in 64 KiB of instructions minus base instructions and a 256-byte margin">

*Default budget with no context setting. The transcript is cut to whichever of the two limits is tighter.*

### What the transcript loses

The checkpoint and the transcript don't carry the same conversation:

- **Tool results are gone.** A tool call is rendered as one line, like `[tool read_note Projects/Plan: done]`. The model knows it read the note, not what was in it. If the follow-up depends on the content, it has to read the note again.
- **Reasoning is gone.** Thinking blocks are never written to the history file, so they can't come back.
- **It's instructions, not turns.** The model sees a summary-shaped block in its system prompt, not a real message history. Small local models may weigh that differently. I haven't measured how much.
- **Token counts are estimates.** Characters divided by four is fine for English and loose for anything else.

None of this is a bug. It's the price of a fallback that works with nothing but a Markdown file.

### A gap between the plan and the code

`docs/PLAN.md` describes the stale check as: "chat file `updated` newer than sidecar mtime, i.e. edited by hand". The intent is clear. If you edit a chat file yourself, the checkpoint no longer matches, so resume should rebuild from the file.

Reading the code, `updated` comes from the frontmatter, parsed in `parse.ts`. fxidian sets it on every save. Obsidian doesn't touch it when you edit the body. So if you open a chat file and delete a message, `updated` stays where it was, the sidecar is still newer, and resume uses the checkpoint. The model then remembers a message the file no longer shows.

What the check does catch is the case where a save succeeded and the checkpoint after it didn't. That's useful. It's just not the case the plan names.

### What I'd change

The fix is small. Compare the sidecar against the chat file's own mtime from the vault, or store a hash of the serialized chat next to the checkpoint and compare that on load. Either one makes a hand edit fall through to the transcript, which is what the plan intended.

I'd also consider keeping a truncated copy of tool results in the transcript seed, within the same budget. A few hundred bytes of the note the model read would make a lot of fallback resumes feel less like amnesia.

The checkpoint makes resume fast. The transcript makes it reliable. The stale check is the one piece that has to know which of the two is telling the truth.
