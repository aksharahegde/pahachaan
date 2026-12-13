---
title: "Treat model deprecations like dependency upgrades"
description: Models and model features now retire on a schedule, and aliases move under you. Pinned IDs, retirement dates and fallbackModel, and why a fallback chain won't save you from a retired model.
path: /blog/treat-model-deprecations-like-dependencies
published: 2027-02-12T12:00:00.000Z
category: ai
cover: /blog/treat-model-deprecations-like-dependencies.png
thumbnail: /blog/thumbnails/treat-model-deprecations-like-dependencies.png
---

<img src="/blog/treat-model-deprecations-like-dependencies.png" alt="Model deprecations: pin the model ID, watch the retirement date, upgrade on purpose">

In the last week of May, Claude Code got [fast mode on Opus 4.8](https://code.claude.com/docs/en/whats-new.md) at $10/$50 per million tokens. On October 30 it was deprecated. On November 30 it was removed. The [fast mode docs](https://code.claude.com/docs/en/fast-mode.md) now open with a warning: "If Opus 4.8 is still your model with fast mode on, the API rejects your requests."

That's about six months from launch to rejected requests, for a feature, not even a model. The same day, Claude Sonnet 4.5 retired on Anthropic's own platforms. Claude Code's docs put it bluntly: after that, "requests to it stop working, including background tasks."

None of this was a surprise to anyone reading the deprecation pages. It's only a surprise if you treat the model ID in your config as a constant. I think it's closer to a dependency version, and it deserves the same habits: pin it, know when it expires, and upgrade on purpose.

### Models have a lifecycle

Anthropic's [model deprecations page](https://platform.claude.com/docs/en/about-claude/model-deprecations) uses four states:

- **Active**: fully supported and recommended.
- **Legacy**: no more updates, might be deprecated later.
- **Deprecated**: still works, has a replacement and a retirement date.
- **Retired**: "Requests to retired models fail." On the Claude API that's a `404 not_found_error`.

The notice period is "at least 60 days" for publicly released models. Anthropic emails customers with active deployments on the Claude API, but the page warns that if you use a cloud platform, even one Anthropic operates, you should check the dates yourself "instead of relying on an email". Bedrock and Google-managed Vertex set their own schedules. Sonnet 4.5 is retired on the Claude API but still listed as deprecated on Bedrock's `bedrock-runtime`.

Sixty days is enough if you see the notice. It's not much if the first sign is a failing nightly job.

### Features retire too

The model ID isn't the only thing that expires. Three examples from this year:

- **Fast mode on Opus 4.7** was deprecated on June 25 and removed on July 24.
- **Fast mode on Opus 4.8** was deprecated on October 30 and removed on November 30.
- **`temperature`, `top_p` and `top_k`** were removed in API version `2026-10-21`. Sending them returns a 400.

<img src="/blog/treat-model-deprecations-like-dependencies-timeline.svg" alt="Timeline: fast mode on Opus 4.8 ships in late May, is deprecated on October 30 and removed on November 30, the same day Sonnet 4.5 retires on Anthropic platforms; Opus 4.5 has a retirement date of January 22, 2027">

*2026 in deprecations. Each line is a config value that worked when someone wrote it.*

Fast mode is a good example of why this bites. In Claude Code it's a saved preference, so it follows you across sessions. If you turned it on in June and left your model on Opus 4.8, your setup broke on November 30 without you changing anything. The fix is one command, `/model` to Opus 5.5 or `/fast off`, but you have to know it's coming.

### Aliases are floating versions

The other half is the opposite problem. Instead of something disappearing, something changes under the same name.

Claude Code's `opus` alias "point[s] to the recommended version for your provider and update[s] over time". The [version history table](https://code.claude.com/docs/en/model-config) shows how often that's been true on the Anthropic API this year:

<img src="/blog/treat-model-deprecations-like-dependencies-alias.svg" alt="The opus alias on the Anthropic API: Opus 4.8 from Claude Code v2.1.154, Opus 5 from v2.1.219, Opus 5.5 from v2.1.280, while a pinned ID like claude-opus-5-5 stays fixed">

*Three different models behind one alias between May and September. A pinned ID stays put until you change it.*

An alias is `^1.0` in a `package.json`. It's convenient, and you get upgrades for free. You also get the behavior change, the price change and the new default effort level for free, on whatever day you happen to update Claude Code.

For anything that runs unattended, I'd pin. In Claude Code that means a full model name in the `model` setting, or the family variables:

```bash
export ANTHROPIC_DEFAULT_OPUS_MODEL='claude-opus-5-5'
export ANTHROPIC_DEFAULT_SONNET_MODEL='claude-sonnet-5-5'
export ANTHROPIC_DEFAULT_HAIKU_MODEL='claude-haiku-5-5'
```

The docs call this out for third-party providers in a warning box: "Pinning lets you control when your users move to a new model." Without it, an alias on Bedrock or Vertex can resolve to a default that isn't enabled in your account, and the session falls back to an older version.

Pinning has a cost. A pinned ID doesn't move when the model is deprecated, so pinning only works if something tells you when the pin is about to expire. That's the next part.

### fallbackModel is for outages, not retirements

Claude Code has a `fallbackModel` setting, which gained chains of up to three models in June, and it's tempting to see it as the safety net for all of this:

```json
{
  "fallbackModel": ["claude-sonnet-5", "claude-haiku-5-5"]
}
```

Read what it's documented to handle. It kicks in "when the primary model is overloaded, unavailable, or returns another non-retryable server error". The switch "lasts for the current turn only", chains are capped at three models, and any entry outside your `availableModels` allowlist is dropped.

That's an outage tool. It keeps a turn alive when the primary model is having a bad hour. A retired model isn't having a bad hour. Every turn would try the dead model first and then fall over, and a retirement shows up as a `404`, a client error, not a server one. I haven't tested whether Claude Code treats that 404 as a reason to fall back, and the docs don't say it does. I wouldn't build on it either way. A fallback that runs on every single turn is a migration you haven't done yet.

### The upgrade routine I'd use

This is the same thing I'd do for a framework major version, adapted to models:

1. **Find every model ID you depend on.** They hide in more places than the main config: CI scripts, subagent definitions, `availableModels` allowlists, environment files. A grep is a decent start:

   ```bash
   git grep -nE 'claude-(opus|sonnet|haiku|fable)-[0-9]' -- . ':!*.lock'
   ```

2. **Check what's actually being called.** The Claude Console's Usage page has an **Export** that breaks usage down by API key and model. It catches the scripts you forgot about.
3. **Read the warnings you're already getting.** Claude Code shows a startup notice when your version knows a retirement date for the requested model. Since v2.1.182, `claude -p` writes that warning to stderr. With `--output-format json`, the actual model is in `modelUsage` in the result. If your CI swallows stderr, you'll miss it.
4. **Put the dates in a calendar.** Retirement dates are published with the deprecation. Opus 4.5's is January 22, 2027 on the Claude API.
5. **Upgrade as a change, with a diff.** Bump the pinned ID in one PR, read the migration guide for that model, rerun your evals or at least your usual tasks, then merge. Same as bumping a lockfile.

### What I haven't verified

I haven't checked whether `fallbackModel` catches a `404` from a retired model. The documented triggers are all server-side, so I've assumed it doesn't, and said why I wouldn't lean on it anyway.

I've left OpenAI's side out. The retirement dates I found for GPT-5.5 in Codex came from a changelog mirror, not from OpenAI, and I wasn't going to quote them on that basis. The habit is the same on any vendor.

Dates differ by platform. Everything above is for Anthropic-operated platforms unless I said otherwise. If you're on Bedrock or Google-managed Vertex, check their model tables.

A model ID is a dependency with an expiry date printed on it. The only question is whether you read it before or after it breaks.
