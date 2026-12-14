---
title: "Count tokens before you switch models"
description: Newer Claude models use a tokenizer that counts the same text as more tokens. Why that matters more than the price table suggests, and a small script to measure your own prompts before you migrate.
path: /blog/count-tokens-before-you-migrate
published: 2026-10-08T12:00:00.000Z
category: ai
cover: /blog/count-tokens-before-you-migrate.png
thumbnail: /blog/thumbnails/count-tokens-before-you-migrate.png
---

<img src="/blog/count-tokens-before-you-migrate.png" alt="Count tokens: the same prompt measured on the old and the new model before switching">

On the price table, Claude Haiku 5.5 looks like an easy win. Haiku 4.5 costs $1 per million input tokens and $5 per million output. Haiku 5.5 costs $0.10 and $0.50, a tenth of that, according to Anthropic's [pricing page](https://platform.claude.com/docs/en/about-claude/pricing).

There are two catches in the fine print. Haiku 5.5's price only holds "for prompts up to 100,000 tokens". Above that, it's $0.50 and $2.50. And Haiku 5.5 uses a newer tokenizer, so the same text counts as more tokens than it did on Haiku 4.5.

Put those together and a prompt you measured at 85,000 tokens on Haiku 4.5 could be over 100,000 on Haiku 5.5. That's my arithmetic, using Anthropic's own estimate. Your prompts might come out differently, which is the whole point of this post: count them before you switch.

### Why the same text is a different number of tokens

A tokenizer splits text into the units a model reads and bills. Change the tokenizer and the same paragraph becomes a different number of units.

Anthropic changed it with Claude Opus 4.7. The pricing page says Claude 4.7 and later models use "a newer tokenizer", which "produces approximately 30% more tokens for the same text. The exact increase depends on the content and workload shape." Sonnet 4.6 and earlier use the old one. The Fable and Mythos models share the new one.

The [Haiku 5.5 migration guide](https://platform.claude.com/docs/en/models/haiku-5-5/migration-guide) applies this directly: "the same input text produces approximately 30 percent more tokens on Claude Haiku 5.5 than on Claude Haiku 4.5."

I'd treat that 30% as a vendor's rough average, not a constant. "Depends on the content" is doing a lot of work there. Code, prose, JSON and non-English text don't tokenize the same way, and your mix is unlikely to match whatever Anthropic measured.

### What moves besides the bill

The guide is clear that request and response shapes don't change. "What changes is anything you measure or budget in tokens." In practice:

- **`max_tokens` limits.** A limit tuned on Haiku 4.5 "might cut off equivalent output". Haiku 5.5 also has adaptive thinking on by default, and thinking tokens count toward `max_tokens`.
- **Context fit.** "A given number of tokens holds less text." Truncation logic that keeps the last N tokens of a document now keeps less of it.
- **Multi-turn conversations.** Haiku 5.5 keeps thinking blocks from earlier turns in context as input tokens, where Haiku 4.5 kept only the latest. The guide says these conversations carry "more input tokens than the tokenizer change alone explains".
- **Images.** Haiku 5.5 uses a higher-resolution tier. The guide's example: a 2,000 by 1,500 image costs about 2.5 times as many visual tokens.
- **Price tiers.** Haiku 5.5's 100K threshold counts all input tokens, including cache reads, and "each request is priced on its own".

Not everything goes up. The hidden system prompt that tool use adds is 286 tokens on Haiku 5.5 and 496 on Haiku 4.5, per the pricing page. That won't offset a 30% increase on a big prompt, but it's a reminder that the only reliable number is the one you measure.

<img src="/blog/count-tokens-before-you-migrate-threshold.svg" alt="Illustration: a prompt of 85,000 tokens on Haiku 4.5 grows to about 110,500 tokens on Haiku 5.5 at Anthropic's approximate 30 percent, crossing the 100,000-token line where Haiku 5.5's input price rises from $0.10 to $0.50 per million tokens">

*An illustration, not a measurement. At Anthropic's approximate 30%, an 85K prompt crosses Haiku 5.5's 100K pricing line.*

### The count-tokens endpoint

You don't have to guess. The [token counting endpoint](https://platform.claude.com/docs/en/build-with-claude/token-counting), `POST /v1/messages/count_tokens`, takes the same input as a Messages request (system prompt, messages, tools, base64 images and PDFs) and returns `input_tokens`. The useful details:

- **It counts under the model you pass.** The docs suggest exactly this migration check: "count the same request once with your current model and once with the model you plan to move to."
- **It's free**, with its own requests-per-minute limit that doesn't touch your message limits.
- **It's an estimate.** The actual count "might differ by a small amount".
- **Some inputs aren't supported.** Server tools like web search, the MCP connector, and image or document blocks with a `url` or `file` source return an error. Send files as base64 instead.
- **It doesn't use prompt caching.** You get the raw input size, not what a cached request would bill.

### A script to compare your own prompts

The cheapest useful version: take a sample of real requests from your logs, strip anything you can't send, and count each one on both models.

```python
import json
import anthropic

client = anthropic.Anthropic()
OLD, NEW = "claude-haiku-4-5", "claude-haiku-5-5"
TIER = 100_000  # Haiku 5.5 prices prompts above this higher

def count(model, req):
    # same body you'd send to messages.create, minus model and max_tokens
    extra = {k: req[k] for k in ("system", "tools") if k in req}
    return client.messages.count_tokens(
        model=model, messages=req["messages"], **extra
    ).input_tokens

rows = []
with open("sample_requests.jsonl") as f:
    for line in f:
        req = json.loads(line)
        old, new = count(OLD, req), count(NEW, req)
        rows.append((old, new, new / old))
        flag = "  over tier" if new > TIER >= old else ""
        print(f"{old:>8} -> {new:>8}  x{new / old:.2f}{flag}")

ratios = sorted(r for _, _, r in rows)
print("median ratio", round(ratios[len(ratios) // 2], 2))
print("max ratio   ", round(ratios[-1], 2))
```

Each line of `sample_requests.jsonl` is the body you'd send to the Messages API, minus `model` and `max_tokens`. Fifty to a hundred real requests is enough to see the shape. Pick them from different features of your product, not just the biggest ones.

<img src="/blog/count-tokens-before-you-migrate-flow.svg" alt="Flow: a sample of real requests is counted twice with count_tokens, once on claude-haiku-4-5 and once on claude-haiku-5-5, giving old, new and ratio per request, which feed three checks: the spread of ratios, whether a request crossed 100K, and re-deriving max_tokens">

*Two counts per request, then three questions. None of it costs anything but rate limit.*

### Reading the numbers

**Look at the spread, not the average.** If your median ratio is 1.25 but your largest requests come in at 1.4, the large ones decide your bill and your truncation behavior.

**Find the requests that cross a line.** The script flags any request that was under 100K on the old model and is over it on the new one. Those are the requests the sticker price doesn't describe. For the same reason, check anything near your context limit or your own truncation budget.

**Re-derive `max_tokens`.** If you used to cap output at 1,000 tokens because that fit your longest expected answer, the same answer is now more tokens, and on Haiku 5.5 thinking shares that budget. Raise it, or lower effort.

**Then do the cost math with the new counts**, using each request's own tier. On Haiku 5.5, a request just over the threshold pays the higher rate for every input token in it, not just the overflow. The pricing page is explicit that the whole request moves.

### What counting doesn't tell you

The endpoint counts input. It can't tell you how many output or thinking tokens the new model will spend, and with adaptive thinking on by default, that's a real share of the bill. For output you need a small trial run and the `usage` field on real responses.

It also says nothing about quality. A model that's cheaper per request but needs a retry twice as often isn't cheaper.

And it's an estimate. The docs say the difference is small, and I haven't measured it myself. It's close enough for planning, not for invoicing.

The tokenizer changed and the price table didn't say so on the same line. Count first, then switch.
