---
title: "Effort is the new model picker"
description: With Opus 5.5, the setting that changes cost and behavior day to day is effort, not the model name. What each level is documented to do, how Claude Code resolves and caps it, and how I'd choose.
path: /blog/effort-is-the-new-model-picker
published: 2026-12-24T12:00:00.000Z
category: ai
cover: /blog/effort-is-the-new-model-picker.png
thumbnail: /blog/thumbnails/effort-is-the-new-model-picker.png
---

<img src="/blog/effort-is-the-new-model-picker.png" alt="Effort is the new model picker: five effort levels from low to max, with medium as the Opus 5.5 default">

Here's a change that's easy to miss. On Opus 5, a request that doesn't set effort runs at `high`. On Opus 5.5, the same request runs at `medium`. Anthropic's [effort docs](https://platform.claude.com/docs/en/build-with-claude/effort) say it directly: "a request that omits `effort` runs one level lower on Claude Opus 5.5."

Opus 5.5 also can't run with thinking off. The [launch post](https://anthropic.com/news/claude-opus-5-5) says so, and the docs add that `thinking: {"type": "disabled"}` returns a 400 at every effort level. So the old switch for "make it cheaper and faster" is gone, and the one left is effort.

That's why I think of effort as the model picker now. I still choose between Opus, Sonnet and Haiku. But inside a model, effort decides how much it thinks, how many tool calls it makes, and what the request costs. This post is what each level is documented to change, how Claude Code decides which level you're actually on, and how I'd pick.

### What effort actually controls

Effort is set with `output_config.effort` on a Messages API request:

```python
response = client.messages.create(
    model="claude-opus-5-5",
    max_tokens=64000,
    messages=[{"role": "user", "content": "..."}],
    output_config={"effort": "high"},
)
```

According to the docs, it affects every output token, not just thinking: the text, the tool calls and their arguments, and the thinking itself. Lower effort means "fewer and terser tool calls". Higher effort means more tool calls, explaining the plan first, and fuller summaries.

Two details matter more than the table of levels.

First, effort is "a behavioral signal, not a strict token budget". At a low level the model still thinks on a hard problem. It just thinks less than it would at a higher one. If you need a hard ceiling, that's `max_tokens`, which caps thinking and reply text together.

Second, effort isn't a length knob. The Opus 5 guidance says changing effort "does not reliably shorten responses", and the Fable 5.2 guidance says effort "barely changes how long the model's replies are". If the answers are too long, change the prompt. Effort changes the work behind the answer.

### The five levels, as documented

<img src="/blog/effort-is-the-new-model-picker-levels.svg" alt="The five effort levels from low to max, with what each is documented for: low for quick reviewed exchanges and subagents, medium as the Opus 5.5 default for scoped engineering work, high for bug fixes where verification matters, xhigh for long-running agentic work, and max for hard unattended problems, with a warning about overthinking">

*The five levels, combining the API docs and the Claude Code docs. In Claude Code, medium is the default on Opus 5.5, Sonnet 5.5, Haiku 5.5 and Fable 5.2. On the API, Sonnet 5.5 and Fable 5.2 default to high.*

Opus 5.5 supports all five: `low`, `medium`, `high`, `xhigh` and `max`. The descriptions in the API docs and the [Claude Code model docs](https://code.claude.com/docs/en/model-config) line up well:

- **`low`**: "Most efficient". The API docs suggest it for subagents. Claude Code suggests it for quick exchanges you review each time, like a rename or a first sketch.
- **`medium`**: the Opus 5.5 default. Claude Code describes it as fitting "day-to-day engineering work with a clear scope, such as implementing a new feature".
- **`high`**: "Work where verification matters or edge cases are likely, such as fixing a bug in an existing codebase."
- **`xhigh`**: "Long-running agentic and coding tasks (over 30 minutes) with token budgets in the millions."
- **`max`**: "Hard problems you want Claude to work through without you", with a warning that it "may show diminishing returns and is prone to overthinking".

The Claude Code docs also describe what changes in practice. In their tests on Opus 5.5 and Fable 5.1, a higher level "tested more edge cases and verified more of its work before answering" and "made more choices on its own". A lower level "returned a starting point sooner". That's the clearest description of the trade I've seen. It isn't smart versus dumb. It's how much the model checks before handing the work back to you.

One trap: the scale is "calibrated per model, so the same level name does not represent the same underlying value across models". `high` on Opus 5 is not `high` on Opus 5.5. The docs also note that "at a given level, Opus 5.5 tends to think more per turn than Opus 5". If you carried an effort setting over from an older model, the docs' advice for every recent model is the same: run a fresh sweep.

### How Claude Code picks your level

In Claude Code there are several places effort can come from, and it takes the first one that applies:

1. The `CLAUDE_CODE_EFFORT_LEVEL` environment variable
2. A level picked in the session, with `/effort` or the slider in `/model`
3. The `--effort` flag at launch
4. Your settings
5. The model's default

So if you exported the env var months ago and forgot, the slider won't do what you think. It's worth knowing the order before you decide a level "isn't working".

A few details from the docs:

- `max` applies to the current session only, unless you set it through the env var. `effortLevel` in settings doesn't accept `max`, so you can't save it as a default by accident.
- `/effort` with a level saves it per model under `modelSettings`. Pressing `s` in the slider applies it to the session only.
- In `~/.claude/settings.json`, a top-level `effortLevel` is ignored for Opus 5.5, Sonnet 5.5, Haiku 5.5, Fable 5.2 and newer models. Use a per-model entry instead:

```json
{
  "modelSettings": {
    "claude-opus-5-5": { "effortLevel": "high" }
  }
}
```

- Typing `ultrathink` in a prompt asks for deeper reasoning on that one turn. In the terminal (v2.1.311 or later) it also raises that turn to `xhigh`, and the word shows in rainbow colors when it will.

### Caps and locks for teams

Once effort decides cost, teams will want to control it. There are three mechanisms, and they stack.

<img src="/blog/effort-is-the-new-model-picker-caps.svg" alt="How a requested effort level is limited: a request from the env var, the slider, the flag, frontmatter or the model default passes through maxEffortLevel from any settings file, then an Enterprise organization role limit, and the lowest cap wins; lockedEffortLevel in managed settings fixes the level for the organization">

*A requested level runs at the lowest cap that applies. A lock fixes the level outright.*

**`maxEffortLevel`** caps the level a session can use and leaves lower ones available. It works in any settings file, and deploying it in managed settings enforces it for an organization. It can be set per model in `modelSettings`, and when several scopes set a cap, the lowest wins. The [settings reference](https://code.claude.com/docs/en/settings-reference) is candid that it's enforced on the client: "some requests can run above it". It applies on every provider, including Bedrock, Google Cloud and Foundry.

**Organization effort limits** on Claude Enterprise let admins set per-role caps. When both an org limit and `maxEffortLevel` apply, the lower one wins.

**`lockedEffortLevel`** arrived in v2.1.340 on December 8. The [changelog](https://code.claude.com/docs/en/changelog) entry is one line: it was added "to managed settings, so admins can lock the effort level for their organization". That's all I could find documented. A cap leaves room below it. A lock, as described, doesn't.

If I were setting this up for a team, I'd start with a cap, not a lock. A cap at `xhigh` stops accidental `max` sessions and still lets people drop to `low` for quick work, which saves money. A lock takes that choice away.

### How I'd choose

None of this is measured. It's how I'd start, based on what the docs say each level is for:

- **Leave Opus 5.5 at `medium`** for scoped feature work. That's what the default is documented for, and several of the launch post's headline comparisons are run at it.
- **Move to `high` for bug fixes** in code I didn't just write, where the extra edge-case checking is the point.
- **Use `xhigh` for long runs I won't watch**, like a migration across a repo. Set a large `max_tokens`, because at `xhigh` and `max` thinking eats into it.
- **Use `low` for subagents** doing narrow lookups, and for quick back-and-forth where I review every step anyway.
- **Treat `max` as a one-off.** Both docs warn about overthinking. A session-only default seems right.

One more thing changes how I'd use this in long sessions. Changing top-level effort between requests "can invalidate cached prefixes from earlier turns". Opus 5.5 supports [per-message effort](https://platform.claude.com/docs/en/build-with-claude/effort-per-message), which changes the level mid-conversation and keeps the prompt cache. If you build on the API and switch levels within a conversation, use that.

### What I'd check before trusting any of it

The launch post's effort numbers are Anthropic's and its customers'. For example, it says Opus 5.5 at default effort beats Opus 5 at max effort on Terminal-Bench 4.0 "for about a fifth of the cost". I haven't reproduced that. Customer quotes in the same post go both ways: one says low effort caught 72% of known bugs in its code reviews, another says it "largely solved" an evaluation task at the lowest setting. That's encouraging for `low`, but it's their workload, not yours.

What you can check yourself is cheap. Run the same task at two levels and compare what comes back:

```python
for effort in ["medium", "high"]:
    r = client.messages.create(
        model="claude-opus-5-5",
        max_tokens=64000,
        messages=[{"role": "user", "content": TASK}],
        output_config={"effort": effort},
    )
    print(effort, r.usage.output_tokens)
```

Output tokens include thinking, and that's what you pay for. Then read the two answers side by side. If `medium` holds up on your tasks, you've just found the cheaper model.

Picking a model used to be the whole decision. Now it's the first half.
