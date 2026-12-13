---
title: "fxidian: A Local, fx-Powered AI Chat for Obsidian"
description: A minimal, desktop-only Obsidian chat plugin built on Vercel's fx harness that talks to a local Ollama model and shows a diff before it touches a single line.
path: /blog/fxidian-local-ai-chat-for-obsidian
published: 2026-12-08T12:00:00.000Z
category: ai
cover: /blog/fxidian-local-ai-chat-for-obsidian.png
thumbnail: /blog/thumbnails/fxidian-local-ai-chat-for-obsidian.png
---

<img src="/blog/fxidian-local-ai-chat-for-obsidian.png" alt="fxidian: A Local, fx-Powered AI Chat for Obsidian">

I'd never paid much attention to [fx](https://github.com/vercel-labs/fx), Vercel's agent harness, until yesterday. I tried it once and fell for it instantly: it's lightweight, it's fast, and it stays out of your way.

Then the obvious next thought: what if Obsidian had something like this? A small chat plugin I could use to brainstorm, summarize notes, and tidy up drafts without leaving the editor. I'd tried the Copilot plugin, but it felt heavy to me, crowded with features I didn't need.

So I built **fxidian**: a minimal, desktop-only Obsidian chat plugin that talks to a local Ollama model and shows you a diff before it touches a single line.

## What it does

fxidian adds a chat sidebar that picks up your Obsidian theme and fonts, so it feels like part of the app, not a bolted-on web view.

<img src="/blog/fxidian-local-ai-chat-for-obsidian-new-chat.png" alt="fxidian empty chat sidebar with the active-note context chip">

- **Note-aware by default.** A context chip shows the note you have open. Toggle it to include or exclude that note from the conversation, or click it to jump to the file.
- **Streaming replies.** Responses stream in, reasoning shows up in collapsible blocks, and every tool call appears as a small pill so you can see what the model actually did.
- **Ask about a selection.** Highlight text, run *Ask about selection*, and it's attached to your next message.
- **Brainstorm into notes.** *Brainstorm new note* primes the composer so the model creates a note in a dedicated folder (`Brainstorm` by default).
- **History you own.** Past chats are searchable, and you can reopen them, open the underlying file, or delete them.

<img src="/blog/fxidian-local-ai-chat-for-obsidian-chat-with-thinking.png" alt="fxidian streamed reply with collapsible reasoning block and tool-call pills">

## How it works

The model gets five vault tools, and nothing more:

1. Read the active note
2. Read a note by name
3. Search notes
4. Edit via find-and-replace
5. Create a note

That list is deliberately short. Find-and-replace edits instead of whole-file rewrites keep changes small and reviewable.

**Every write goes through a diff review.** When the model wants to edit or create a note, a diff modal opens. Enter applies, Esc rejects. If you trust the current session, there's a checkbox to auto-apply the rest of the edits in that chat, but auto-apply is off by default, globally and per chat.

**The tools have hard boundaries.** They can't touch `.obsidian`, the chat folder itself, anything outside the vault, or non-Markdown files.

**Chats are just Markdown.** Each conversation is saved as one Markdown file in your vault (`fxidian-chats` by default), with frontmatter marking it as a chat and giving it a stable ID. You can open and edit these files by hand. Tool calls are stored as collapsed callouts; reasoning isn't saved at all. A checkpoint cache lives in the plugin folder and is safe to delete.

<img src="/blog/fxidian-local-ai-chat-for-obsidian-chat-history.png" alt="fxidian searchable chat history backed by Markdown files">

**Nothing leaves your machine.** Requests go only to the Ollama URL you configure. No telemetry.

Under the hood, fxidian embeds fx's core as WebAssembly (`fx-core.wasm`, bundled into the plugin's `main.js`). That's why it needs a desktop Obsidian build that supports WebAssembly JSPI. On older builds it shows a notice and stays disabled rather than half-working.

## Getting it running

You need three things:

- **Desktop Obsidian** with JSPI support.
- **Ollama** running locally.
- **A tool-capable model**, such as `qwen3:8b`. Models without tool support can still chat, but can't read, search, or edit notes. The model picker warns you when that's the case.

Two Ollama settings trip people up, so I'll call them out:

- **`OLLAMA_ORIGINS`** must allow `app://obsidian.md`, then restart Ollama. Without it you'll get a CORS banner. On macOS set it with `launchctl`; on Linux with systemd use a `systemctl edit` override and restart the service; on Windows add a user environment variable; or prefix it on `ollama serve` if you run the server by hand.
- **`OLLAMA_CONTEXT_LENGTH`** should be set on the Ollama side. Ollama's OpenAI-compatible endpoint ignores `num_ctx`, so a context length set in the plugin alone won't do what you expect.

Install with **BRAT** by adding the beta plugin `aksharahegde/fxidian`, or manually by copying the three release files into your vault's plugin folder and reloading Obsidian.

Commands: *Open chat*, *New chat*, *Ask about selection*, *Brainstorm new note*, *Open chat history*, *Open chat file*. None ship with hotkeys, so bind the ones you use.

Settings cover the Ollama base URL (with a connection test), default model, temperature, thinking mode (show, hide, or off), an optional context length, an instructions override, the chat and brainstorm folders, and autosave.

<img src="/blog/fxidian-local-ai-chat-for-obsidian-settings.png" alt="fxidian settings for connection, model, behavior, and files">

## What I left out, on purpose

fxidian is minimal by design. Out of scope:

- Multiple providers (it's Ollama only)
- Mobile
- RAG or embeddings
- History sync or encryption
- A terminal or long-running agents

The no-RAG choice is the one people will ask about. Right now the model finds context through the search and read tools, the way you would, instead of an embedding index that has to be built and kept fresh. That keeps the plugin small and its behavior easy to follow, at the cost of weaker recall on large vaults.

The other trade-off is setup friction. Requiring a tool-capable local model and two Ollama environment variables is more work than pasting an API key. I'd rather document that clearly than quietly send your notes somewhere else.

## What's next

fxidian is open source under the MIT license, on GitHub at [aksharahegde/fxidian](https://github.com/aksharahegde/fxidian). Feel free to fork it and build your own version: swap the tools, rewrite the prompts, bend it to your workflow. If you run Obsidian with Ollama, try it with your own models and tell me what breaks, especially which local models handle the tools well. Issues and PRs are welcome.
