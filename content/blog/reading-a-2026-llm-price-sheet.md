---
title: "How to read an LLM price sheet in 2026"
description: The headline input and output rates are the least useful numbers on a model's rate card. Cache-hit ratios, fast-mode multipliers and long-context cliffs decide the bill. Worked arithmetic from Anthropic's and OpenAI's published prices.
path: /blog/reading-a-2026-llm-price-sheet
published: 2027-02-09T12:00:00.000Z
category: ai
cover: /blog/reading-a-2026-llm-price-sheet.png
thumbnail: /blog/thumbnails/reading-a-2026-llm-price-sheet.png
---

<img src="/blog/reading-a-2026-llm-price-sheet.png" alt="Reading a price sheet: cache hits, fast mode and long-context tiers matter more than the headline per-token rate">

When Anthropic announced [Claude Opus 5.5](https://anthropic.com/news/claude-opus-5-5) in September, the pricing line was "$4 and $20 per million, 20% less than Opus 5". That's true for the two numbers it compares. Run the same rate cards over an agent loop that reuses a cached prompt, and Opus 5.5 comes out about 29% cheaper than Opus 5, not 20%. The extra nine points come from a column most comparisons skip.

That's the pattern with price sheets now. The headline input and output rates are the numbers everyone quotes, and for most real workloads they aren't the numbers that decide the bill. This is how I read one, with arithmetic you can redo from the published pages.

All prices below come from Anthropic's [pricing page](https://platform.claude.com/docs/en/about-claude/pricing) and OpenAI's [API pricing page](https://developers.openai.com/api/docs/pricing) as they read in December 2026, in USD per million tokens (MTok). They will change. The method won't.

### The columns

A modern rate card has more columns than "input" and "output". Anthropic's model table has five:

- **Base input**: tokens you send that aren't cached.
- **5-minute cache write** and **1-hour cache write**: the first time a prompt prefix is stored. 1.25x and 2x base input.
- **Cache hits and refreshes**: reading that prefix back on later requests.
- **Output**: everything the model generates, including thinking.

Then come the modifiers that sit on top: batch, fast mode, data residency, and on some models a long-context tier. OpenAI's page has the same shape with different names: input, cached input, output, a short and a long context tier, and Standard, Fast, Batch and Flex processing.

If you only compare the first and last columns, you're comparing the price of a workload you probably don't run.

### Cache hits don't share one ratio

For years the rule of thumb was that a cache hit costs a tenth of base input. Anthropic's page still calls 0.1x "the standard multiplier". But the current models don't all use it:

| Model | Base input | Cache hit | Ratio |
| :---- | :---- | :---- | :---- |
| Claude Opus 5 | $5 | $0.50 | 0.1x |
| Claude Opus 5.5 | $4 | $0.20 | 0.05x |
| Claude Fable 5.2 | $8 | $0.20 | 0.025x |
| GPT-5.6 Sol | $5 | $0.50 | 0.1x |
| GPT-6.3 Astra | $8 | $0.40 | 0.05x |

That's where the missing nine points went. Opus 5.5 cut the headline by 20%, but it cut the cache-hit price by 60%, from $0.50 to $0.20.

Caching also has a break-even. Anthropic's page states it plainly: a 5-minute write pays for itself after one cache read, a 1-hour write after two. If your requests are more than five minutes apart and you use the short cache, you pay the write premium and never collect.

### A worked example

Here's a shape I'd expect from a coding agent: 30 requests in one session, each with a 70K-token prefix that stays the same (system prompt, tools, files already read), 10K tokens of new input, and 2K tokens of output. Requests arrive close enough together that the cache stays warm. I invented these numbers to make the arithmetic concrete. They aren't measurements of anything.

The first request writes the prefix to cache at the write price. On OpenAI the page lists no separate write price, so I've billed the first prefix as normal input. Every later request reads it back.

| Model | First request | Each later request | 30 requests | 30 requests, no caching |
| :---- | ----: | ----: | ----: | ----: |
| Claude Opus 5.5 | $0.430 | $0.094 | $3.16 | $10.80 |
| Claude Opus 5 | $0.537 | $0.135 | $4.45 | $13.50 |
| GPT-5.6 Sol | $0.460 | $0.145 | $4.67 | $13.80 |
| GPT-6.3 Astra | $0.720 | $0.188 | $6.17 | $21.60 |
| Claude Opus 5.5, fast | $0.860 | $0.188 | $6.31 | $21.60 |

Two things stand out.

First, caching is the biggest lever in the table. It cuts every model's bill to roughly a third. Whatever you pick, a prompt that changes its prefix on every request costs more than switching models would save.

Second, once the prefix is cached, it almost stops mattering. On Opus 5.5, each later request costs $0.014 for the 70K cached tokens, $0.04 for the 10K fresh tokens and $0.04 for the 2K output tokens. The cached part is 85% of the tokens and 15% of the cost. The bill is now new input and output.

<img src="/blog/reading-a-2026-llm-price-sheet-share.svg" alt="One steady-state Opus 5.5 request in the example: cached prefix is 85 percent of tokens but 15 percent of cost; fresh input and output are 15 percent of tokens and 85 percent of cost">

*Where the money goes in one cached request. Token share and cost share barely overlap.*

### Output is where thinking lands

That 2K output figure is the shakiest number in my example, because on current models output includes thinking. The Opus 5.5 [migration guide](https://platform.claude.com/docs/en/models/opus-5-5/migration-guide) is explicit: "Thinking tokens are billed as output tokens even when the thinking text is not returned to you."

On Opus 5.5 thinking can't be turned off at all. A request with `thinking: {"type": "disabled"}` returns a 400. The control is the `effort` parameter, which defaults to `medium`, and Anthropic's prompting guide notes that at the same level Opus 5.5 "tends to think more per turn than Claude Opus 5". So a workload that ran with thinking off on an older model can produce noticeably more output per request after a migration, at the most expensive per-token rate on the card. I'd measure output tokens per request before trusting any estimate, mine included.

### Fast mode multiplies everything

Fast mode on Opus 5.5 is listed at $8 input and $40 output, twice the standard rate, for "up to 2.5x higher output tokens per second". The detail that's easy to miss is the line underneath: cache multipliers "apply on top of fast mode pricing". A fast cache hit is 0.05 × $8 = $0.40, so the whole bill doubles, as the last row of the table shows. Fast mode also isn't available with the Batch API.

OpenAI's page says Priority processing "was renamed Fast mode on July 30, 2026", and Fast prices are 2x Standard for every model listed. Same shape, same doubling.

Speed is worth paying for in an interactive loop where someone is waiting. In a background job it's a 2x cost for nothing.

### Long-context tiers are cliffs

Most of Anthropic's current models bill the full 1M context window at one rate. The page puts it simply: "A 900k-token request is billed at the same per-token rate as a 9k-token request." Haiku 5.5 is the exception, and it doesn't work like a tax bracket.

A Haiku 5.5 request whose prompt is over 100,000 tokens pays the higher prices on all of it: $0.50 input instead of $0.10, $0.05 cache hits instead of $0.01, $2.50 output instead of $0.50. The prompt length "counts all of its input tokens, including cache reads and cache writes". So:

- 99K fresh input tokens cost $0.0099.
- 101K fresh input tokens cost $0.0505.

Two percent more prompt, five times the input cost. With caching it's the same story: 90K cached plus 9K fresh costs $0.0018, while 90K cached plus 11K fresh crosses the line and costs $0.0100.

OpenAI draws its line at 272K input tokens. On GPT-5.6 Sol, 270K input tokens cost $1.35 and 280K cost $2.80, because input goes from $5 to $10 and output from $30 to $45.

<img src="/blog/reading-a-2026-llm-price-sheet-cliff.svg" alt="Input cost against prompt length for Claude Haiku 5.5: a straight line at 0.10 dollars per million up to 100,000 tokens, then a jump to 0.50 dollars per million applied to the whole prompt">

*A tier that reprices the whole request is a step, not a slope. Know which side of it your prompts sit on.*

If your prompts sit near a threshold, the cheapest optimisation is trimming them below it.

### The small multipliers

- **Data residency.** Setting `inference_geo: "us"` adds 1.1x to every token category on Claude 4.6 and later, including cache reads.
- **Batch.** Half price on input and output, on both vendors. On Anthropic it stacks with cache multipliers. It doesn't combine with fast mode.
- **The tokenizer.** Anthropic says Claude 4.7 and later models use a tokenizer that "produces approximately 30% more tokens for the same text" than 4.6 and earlier. A per-MTok comparison across that line compares different units. Count your own prompts on both models before trusting it.

### How I'd compare two models

Not from the rate card. Every response already tells you what it cost: Anthropic's `usage` object reports `input_tokens`, `cache_creation_input_tokens`, `cache_read_input_tokens` and `output_tokens`. Log those for a representative sample of real requests, then replay them through each model's price function:

```ts
type Usage = { input: number; cacheWrite: number; cacheRead: number; output: number };
type Price = { input: number; cacheWrite: number; cacheRead: number; output: number }; // $ per MTok

const cost = (u: Usage, p: Price) =>
  (u.input * p.input +
    u.cacheWrite * p.cacheWrite +
    u.cacheRead * p.cacheRead +
    u.output * p.output) / 1_000_000;

const opus55: Price = { input: 4, cacheWrite: 5, cacheRead: 0.2, output: 20 };
```

Add a branch for any long-context tier and multiply by fast or residency factors where they apply. The token counts themselves will shift on a different model, especially output, so this tells you the price of your current traffic shape. It doesn't replace running the candidate model on that traffic.

Anthropic's own cost advice on the same page lands in the same place: compare "cost per completed task". A model that's cheaper per token but needs two attempts isn't cheaper.

### What this doesn't tell you

- **My workload is made up.** The 70K/10K/2K session is a plausible shape, not a measurement. Real agent loops grow their context each turn, and new turns get cached too.
- **OpenAI's caching rules.** The pricing page lists a cached-input price but no write price, so I treated the first prefix as normal input. I didn't check how and when OpenAI decides to cache a prefix.
- **Quality.** Nothing here says which model does your task well. Price per completed task needs the "completed" part measured first.
- **Next month's prices.** Sonnet 5's footnote on Anthropic's page records a planned increase that was cancelled. Rate cards move. Re-read them before you decide anything.

The headline rate is what the model costs. The other columns are what your workload costs.
