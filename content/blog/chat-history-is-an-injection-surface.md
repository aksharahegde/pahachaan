---
title: "Chat history saved as a note is an injection surface"
description: fxidian saves every chat as a Markdown note in your Obsidian vault. That makes the model's output something Obsidian will render later, with all your plugins. Here's how the plugin neutralizes it, and what it still doesn't cover.
path: /blog/chat-history-is-an-injection-surface
published: 2026-12-26T12:00:00.000Z
category: ai
cover: /blog/chat-history-is-an-injection-surface.png
thumbnail: /blog/thumbnails/chat-history-is-an-injection-surface.png
---

<img src="/blog/chat-history-is-an-injection-surface.png" alt="Chat history as an injection surface: model output saved as a note and rendered later by Obsidian">

[fxidian](https://github.com/aksharahegde/fxidian), my Obsidian chat plugin, saves every conversation as a Markdown file in your vault. I liked that decision from the start. The history is yours, it's searchable, and you can open it and edit it like any other note.

It also means a reply from the model doesn't stay a reply. It becomes a note. And Obsidian renders notes with every plugin you have installed. If the model writes a fenced block tagged `dataviewjs`, the history file now contains a block that Dataview runs as JavaScript when you open it, assuming you have its JavaScript queries enabled. The same goes for an inline `` `$= ...` `` query, or a Templater `<%* ... %>` tag.

A cluster of commits just after midnight on December 8, and two more that morning, deal with this. This post walks through them, including the first attempt that didn't hold.

### Where the text comes from

It's tempting to think of chat output as text I asked for. In fxidian it isn't only that. The model has five vault tools, and three of them read: the active note, a note by name, and search. Anything in your vault can end up in its context. A clipped web page, a pasted email, a note someone shared with you.

So the realistic threat isn't me typing something malicious into my own chat. It's a note I didn't write steering the model into producing a reply that, once saved, behaves differently from how it looked. Writes to notes are already gated by a diff modal. The history file isn't a tool write. The plugin writes it itself, every time.

There are two places that text gets rendered:

1. **The chat panel**, live, while the reply streams in.
2. **The history file**, later, by Obsidian itself, whenever you open it.

<img src="/blog/chat-history-is-an-injection-surface-paths.svg" alt="Diagram: a vault note feeds the model through read tools; the reply goes two ways, to the chat panel rendered by fxidian's own inert renderer, and to the history file, which is neutralized with word joiners before Obsidian and its plugins render it">

*Two renderers. The panel is fxidian's to control. The file is Obsidian's, so the text itself has to be made safe.*

### Attempt one: a regex sanitizer

The panel originally rendered replies with Obsidian's own `MarkdownRenderer`. That's the natural choice in a plugin, and it's exactly the problem: it runs other plugins' post-processors and loads remote images. A remote image is a request to a URL the model chose, which is a way to send data out of a "local-only" plugin.

The first fix, `safe-markdown.ts`, cleaned the Markdown before handing it to that renderer. It rewrote fence info strings to `text` unless the language was on an allowlist, put a zero-width space inside inline code that started with `=` or `$=`, turned remote images into plain links, and escaped tags like `<img>` and `<iframe>`.

Three minutes later there's a commit titled "close sanitizer bypasses". The tests it adds are labeled "reviewer bypass inputs", and they show how many ways Markdown has to say the same thing:

- A backtick inside a fence's info string (`` ```a`b ``) meant the line wasn't a valid fence, so the sanitizer's state machine got out of step and later lines escaped the inline rules.
- Reference-style images (`![i][r]` with `[r]: https://evil/?q=1` further down) slipped past a regex looking for `![...](...)`.
- Inline code split across lines (`` ` `` then `$= dv.x` on the next line) still formed an inline query.
- `<code>`, `<pre>`, `<style>`, `<svg>` and `<math>` all needed escaping too.

Each one got a fix and a test. Five minutes after that, the whole file was deleted.

### Attempt two: stop asking Obsidian to render

The replacement is an inert token renderer in `src/ui/markdown/`. It uses `marked` only as a lexer, then builds the DOM by hand from the tokens. Paragraphs, headings, lists, tables, blockquotes, code and checkboxes each get a small function. Anything it doesn't recognize, including raw HTML, is appended as text.

The details are what make it inert:

- **Code blocks** become `<pre><code>` with the text set as text. The language becomes a CSS class only if it matches `^[a-z0-9+#-]{1,20}$`. Nothing executes.
- **Images** never load. An image becomes a link to its URL, labeled with its alt text.
- **Links** go through `safeHref`, which parses the URL and allows only `http:`, `https:` and `mailto:`.
- **Wikilinks** become anchors with a `data-href`. A follow-up commit stopped falling back to the element's `href`, and another made `auxclick` open a note only on the middle button, so a right-click doesn't navigate.

This is less work than the sanitizer and much easier to reason about. The sanitizer had to predict every way Markdown could be dangerous. The renderer only has to know the handful of things it's willing to draw.

### The file is harder, because it has to round-trip

The history file can't use the same trick. Obsidian renders it, not fxidian. And it has to parse back into exactly the conversation that was saved, because that file is the chat history.

`src/history/escape.ts` handles this with an invisible character, U+2060 WORD JOINER. On save, `neutralize` inserts it:

- after any run of three or more backticks or tildes that has something after it on the line, so `` ```dataviewjs `` becomes a fence whose info string starts with a joiner and no longer reads as `dataviewjs`
- after backticks that open an inline query (`` `= `` or `` `$= ``)
- after every `<` that starts something tag-like, which covers HTML and Templater's `<%`

To keep it lossless, any joiners already in the text are doubled first. On load, `restore` halves every run. A single joiner disappears, a doubled one becomes the original. The test corpus checks round-trips for the nasty cases: non-breaking spaces, a byte order mark, a bare carriage return, an ideographic space and an en space between the fence and `dataviewjs`, uppercase `<CODE>`, `&#61;` instead of `=`, and CRLF line endings.

<img src="/blog/chat-history-is-an-injection-surface-roundtrip.svg" alt="Round-trip diagram: model text with a dataviewjs fence is neutralized on save by inserting U+2060 after the fence run and doubling existing joiners; the file renders as an inert code block; restore on load halves joiner runs and returns the exact original text">

*Neutralize on save, restore on load. The file is inert in between, and the conversation comes back byte for byte.*

### Over-neutralizing broke code blocks

The file side took four commits. The first, at 00:24, marked only fences followed by an info string. Three minutes later that became every fence run, with tests for the cases the first regex missed: a non-breaking space, a BOM or an ideographic space between the fence and `dataview`, and a CRLF before it. The same commit extended neutralizing to quoted selections and tool-call targets, which are written into the file too.

At 08:38 the next morning came the correction: closing fences, a backtick or tilde run followed only by whitespace, are left alone again, "so history files render code blocks normally". A marked closing fence isn't a closing fence, so every code block in a saved chat had been running to the end of the file. Five minutes later, a last fix narrowed "followed only by whitespace" to a real LF or CRLF line ending, so a bare carriage return can't pass a `dataviewjs` fence off as a closing one.

It's a good reminder that neutralizing is a trade. Every character you insert to stop something rendering changes how other things render too.

### What it doesn't cover

Reading the code as it stands, a few gaps are visible:

- **Remote image embeds in the history file.** `escape.ts` handles fences, inline queries and `<`. It doesn't touch `![](https://...)`. The panel won't load such an image, but Obsidian will when it renders the saved note.
- **Only Dataview's default inline prefixes.** A comment in the code says so: `=` and `$=`. If you've configured custom prefixes, they aren't covered.
- **Other plugins' syntaxes.** Fences and `<` cover a lot of ground, since most executable blocks are fenced or tag-like. But it's a list of known shapes, not a guarantee.
- **Hand edits.** The README says history files are safe to edit by hand. If you add a `dataviewjs` block to one yourself, it's your code, and the plugin doesn't second-guess it.

### What I'd take from it

Model output that gets saved is input to whatever renders it next. In a plain chat app that's just your UI. In a note-taking app with a plugin ecosystem, it's a lot more.

For the part you control, render inert yourself instead of sanitizing for someone else's renderer. For the part you don't, make the text itself inert, and test that it round-trips, because a history format that loses data is its own kind of bug.

The chat panel took two attempts. The file took four commits. Neither needed a smarter model.
