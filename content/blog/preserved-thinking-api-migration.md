---
title: "Thinking you can't turn off: migrating an API integration"
description: Claude Opus 5.5 always thinks, and its thinking blocks are bound to everything that came before them. A walk through the migration docs, and the prompt and integration habits that stop working.
path: /blog/preserved-thinking-api-migration
published: 2026-09-23T12:00:00.000Z
category: ai
cover: /blog/preserved-thinking-api-migration.png
thumbnail: /blog/thumbnails/preserved-thinking-api-migration.png
---

<img src="/blog/preserved-thinking-api-migration.png" alt="Preserved thinking: on Claude Opus 5.5 thinking is always on, and each thinking block is bound to the system prompt, tools and messages before it">

Plenty of chat integrations put the date in the system prompt:

```ts
const system = `You are a support assistant for Acme. Today is ${today()}.`;
```

It's a reasonable habit. The model doesn't know what day it is, so you tell it on every request. On Claude Opus 5.5, Anthropic's docs use this exact pattern as the example of what breaks. At midnight the date changes, the system prompt changes with it, and in the docs' words, the thinking already in the conversation "becomes invalid, and the next request can fail".

I went through the Opus 5.5 [migration guide](https://platform.claude.com/docs/en/models/opus-5-5/migration-guide) and the [preserved thinking](https://platform.claude.com/docs/en/build-with-claude/preserved-thinking) pages to work out what an existing integration needs to change. Most of it isn't about new parameters. It's about habits that used to be harmless.

### Two changes, not one

The first change is that thinking can't be turned off. On Opus 5, `thinking: {"type": "disabled"}` was accepted at effort `high` or below. On Opus 5.5, it returns a 400:

```text
"thinking.type.disabled" is not supported for this model. Use "thinking.type.adaptive" and "output_config.effort" to control thinking behavior.
```

A manual `budget_tokens` gets the same treatment. You omit `thinking` or send `{"type": "adaptive"}`, and `effort` becomes the only request parameter that controls how much the model thinks.

The second change is preserved thinking, which the [announcement](https://anthropic.com/news/claude-opus-5-5) calls "the anti-distillation safeguard we introduced with Fable 5.1". Each thinking block's `signature` records a fingerprint of everything before it: `system`, `tools` and every earlier message. When you send that block back, the API checks the prefix still matches. Blocks are also tied to the model that produced them, and on some models to your account.

The two changes compound. Because thinking is always on, every response can carry thinking blocks. Because those blocks are bound to their prefix, every response now constrains what you're allowed to change afterwards.

<img src="/blog/preserved-thinking-api-migration-prefix.svg" alt="A conversation of system, tools and four turns, each with a thinking block. Appending a new message keeps all thinking valid. Editing turn two invalidates the thinking in turns two and three. Editing system or tools invalidates all earlier thinking">

*Each thinking block is bound to everything before it. Appending is free. Editing invalidates whatever came after the edit.*

### Habit: rebuilding the system prompt

The date is one case. Others are a "mode" flag spliced into the system prompt, instruction files re-read on every turn, and retrieved context appended to `system`. They all rebuild something that sits before every thinking block in the conversation.

The docs' rule is to build `system` and `tools` once per conversation and send that exact copy every time. New information goes at the end, either as a text block in the user message you're about to send or as a `role: "system"` message in `messages`:

```json
{
  "role": "user",
  "content": [
    { "type": "text", "text": "Environment update: the date is now 2026-09-24." },
    { "type": "text", "text": "Did my refund go through?" }
  ]
}
```

Once it's there, it stays. Deleting or rewording an appended message later is itself an edit to the prefix.

Tools follow the same rule. One reworded sentence in a tool description invalidates every earlier thinking block. Adding a tool when an MCP server connects is a change too. The docs route those through `tool_addition` and `tool_removal` blocks in a system message, behind beta headers.

### Habit: editing history

A lot of integrations manage context by hand: a sliding window that drops the oldest turns, a summary written by your own code, a filter that strips blocks it doesn't recognise. On Opus 5.5 each of those can fail the check.

The details are specific:

- **Send assistant turns back exactly.** That includes thinking blocks whose `thinking` field is empty. At the default `display: "omitted"` they're all empty. A block with empty text is complete, because "its `signature` holds the reasoning, encrypted". Code that skips empty-looking blocks breaks the chain.
- **Leave out the oldest or newest thinking, never the middle.** Each block records the block before it, so a gap invalidates everything after.
- **Let the API summarise.** On-demand compaction can keep recent turns' thinking valid. If your own code cuts or summarises, the docs say to remove the kept turns' thinking or send `"drop_block"`, and to "cut rarely, in large steps".
- **Watch your serialisers.** A layer that drops unknown block types, or reorders and merges blocks, changes the prefix for everything after it.

Privacy wins over all of this. If a message holds a secret you must delete, delete it, then delete every thinking block after it, because those blocks may repeat it and you can't read or edit them.

### Habit: asking for reasoning in the answer

"Think step by step and show your work before the final answer" was standard advice for years, and a real improvement on models that didn't think on their own. On Opus 5.5 it's worse than useless. The [prompting guide](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/prompting-claude-opus-5-5) says a prompt that "pushes the model to reproduce its reasoning in the response text might be declined with the `reasoning_extraction` refusal category". That decline arrives as a 200 with `stop_reason: "refusal"`, and server-side fallback with `fallbacks: "default"` doesn't retry it.

If you want to see the reasoning, set `thinking.display` to `"summarized"` and read it from the thinking blocks. You can still ask for "a short explanation of the answer or a summary of the actions taken".

The softer version of this habit is a "think carefully before answering" line in a chat system prompt. The guide suggests removing it, because the model decides how much to think and effort is the control. In Anthropic's testing, removing it "made replies start sooner, with no clear decline in the quality of the reply". That's their result, not mine.

### Habit: turning thinking off to save time or money

If you disabled thinking on Opus 5 for latency or cost, the guide's replacement is to start at `effort: "low"` and measure. If time to first token still matters, a system prompt line like "Answer directly without deliberating." can reduce thinking further, with the caveat that less thinking can lower quality.

Two numbers change with it. `max_tokens` covers thinking plus text, so a limit sized for no-thinking responses can now cut answers off. And "thinking tokens are billed as output tokens even when the thinking text is not returned to you".

### Habit: forcing structure

Three older ways of forcing output shape are gone or discouraged on Opus 5.5:

- **Forced tool calls.** `tool_choice` of `any` or `tool` returns a 400. The replacement is `auto` plus `strict: true` on the tool, or structured outputs.
- **Prefill.** Ending `messages` with a partial assistant turn is rejected. That was already true on Opus 4.6.
- **Sampling parameters.** The guide says to omit `temperature`, `top_p` and `top_k` and "use prompting to guide the model's behavior".

### The response shape changed too

Two quieter changes break clients without any error:

- **Position-based parsing.** A response can start with one or more thinking blocks, so `content[0].text` reads the wrong block. Select blocks by `type`.
- **Text between tool calls.** The short notes the model writes between tool calls now arrive as thinking blocks, not text blocks, and they're empty at the default display. An agent UI that streamed those notes goes silent mid-turn. The fix is `display: "updates"` (beta) or `"summarized"`.

### Failures aren't always loud

This is the part I'd plan around. On Opus 5.5, a request that fails the prefix check is a "possible 400 error". Sometimes you get `The block is bound to a different conversation`. Sometimes you get no error, and then "the failing blocks reach the model", you're billed for them, and the model "works from reasoning about content that has since changed".

So I wouldn't rely on errors to find these bugs. The `thinking-binding-controls-2026-08-01` beta header adds a `prefix_mismatch_behavior` setting. With `"error"`, every failure becomes a 400, which is what I'd want in tests. With the setting left unset, the response's `input_transformations` array lists each block that failed and got through anyway. That's worth logging in production.

<img src="/blog/preserved-thinking-api-migration-outcomes.svg" alt="A request whose thinking block fails the prefix check. With prefix_mismatch_behavior set to error, it returns a 400. With drop_block, the block is dropped and the request succeeds. Unset on Opus 5.5, it either returns a 400 or silently passes the stale block to the model">

*Three outcomes for the same mistake. Only one of them is guaranteed to tell you.*

A rough grep for the habits above is a decent first pass:

```bash
grep -rnE 'content\[0\]|budget_tokens|"disabled"|tool_choice|temperature|top_p|step by step' src/
```

It won't find a serialiser that drops blocks or a system prompt built from a template, but it finds the obvious ones.

### What I haven't verified

- **None of this is from running it.** It's a reading of Anthropic's docs as of late September 2026, not a migration I've done on live traffic.
- **Which accounts it applies to.** The announcement says preserved thinking "applies to Fable 5.1 and Opus 5.5 for API accounts created on or after August 31, 2026". The preserved thinking page lists it as always on for the Messages API, and the prefix checks page says the 400 on Bedrock and Google-managed Vertex depends on when the account first used Claude there. I'd write code as if it applies to me either way.
- **The betas.** `prefix_mismatch_behavior`, `display: "updates"` and the tool-change blocks all sit behind dated beta headers, and those tend to move.

The model was always going to think. Now it remembers what it was thinking about, and notices when you change the subject behind its back.
