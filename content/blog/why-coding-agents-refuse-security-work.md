---
title: "Why your coding agent quietly refuses security work now"
description: Frontier models now ship with cyber classifiers that reroute or stop security requests. Where a flagged request goes, what a refusal looks like on the wire, and how to tell one from a bug.
path: /blog/why-coding-agents-refuse-security-work
published: 2026-12-09T12:00:00.000Z
category: ai
cover: /blog/why-coding-agents-refuse-security-work.png
thumbnail: /blog/thumbnails/why-coding-agents-refuse-security-work.png
---

<img src="/blog/why-coding-agents-refuse-security-work.png" alt="Quiet refusals: a flagged security request is rerouted to another model or ends with stop_reason refusal">

Ask a current coding agent to write a proof-of-concept for a vulnerability in one of your own dependencies, and one of three things can happen. You get an answer. You get an answer from a different model than the one you picked. Or the response stops partway, with no error.

The second and third cases are easy to read as bugs. The agent "got worse", the stream "dropped", the tool "flaked". Usually it's none of those. It's a safety classifier doing exactly what it was shipped to do, and the response it produces arrives as a success at the HTTP level.

This post is about what changed this year, where a flagged request actually goes, and how I'd tell a refusal from a real failure. I haven't measured refusal rates myself. Everything here comes from vendor docs and announcements, linked as I go.

### What changed: gated models

Three launches set the pattern.

In June, Anthropic [released Claude Fable 5](https://www.anthropic.com/news/claude-fable-5-mythos-5), "a Mythos-class model that we've made safe for general use", and kept Claude Mythos 5, the same model with some safeguards lifted, for a small group of defenders through Project Glasswing. Fable runs separate classifiers that can stop the main model from responding. When they flag a cybersecurity, bio or distillation request, Fable will "fall back to Opus 4.8", and the post says users "will be informed whenever this occurs".

In September, [Opus 5.5](https://anthropic.com/news/claude-opus-5-5) became the first Opus model with "a similar class of safeguards to Fable 5.1". The announcement is direct: routine bug fixing still works, "but most cybersecurity tasks will be re-routed to Opus 4.8."

OpenAI went further with [GPT-6 Astra](https://openai.com/index/gpt-6-astra/), which it says meets the "Critical" cybersecurity threshold in its Preparedness Framework. Astra "will refuse to comply with more advanced cybersecurity tasks such as creating proof-of-concept exploits", while secure code review and patching stay allowed.

So the most capable model you can pick is now, by design, not the model that answers your security questions.

### Where a flagged request goes

The routing differs by vendor and by surface. On the Claude side, the [Claude Code model docs](https://code.claude.com/docs/en/model-config) spell it out:

- **Fable models and Opus 5.5**: cyber-flagged requests re-run on Opus 4.8, bio-flagged ones on Opus 5.
- **Sonnet 5.5**: cyber-flagged requests re-run on Sonnet 5. Bio-flagged requests end with a refusal.
- **Opus 5**: cyber-flagged requests re-run on Opus 4.8. Bio-flagged requests end with a refusal.

On OpenAI's side, Astra doesn't reroute. Its extra safety checks can "slow, pause, or stop legitimate work". In ChatGPT and Codex you may be asked to review the action. In the API, "the task will stop."

<img src="/blog/why-coding-agents-refuse-security-work-routing.svg" alt="Routing of a flagged request: a classifier checks the request; if not flagged the chosen model answers; if flagged, Claude Code re-runs it on a fallback model such as Opus 4.8 for cyber on Opus 5.5, unless the fallback is blocked or unresolved, in which case it ends as a refusal; Astra in the API stops the task">

*Same request, three outcomes. Which one you get depends on the model, the classifier's category, and whether a fallback model is reachable.*

The fallback depends on configuration. Claude Code checks the fallback model against your `availableModels` allowlist, and "when it is blocked, no fallback occurs". On a third-party provider, an Opus target has to resolve in your deployment, either through `ANTHROPIC_DEFAULT_OPUS_MODEL` or an Opus 4.8 entry in the provider's model list. Without one, "fallback stays off for every source model" and flagged requests just end.

### What a refusal looks like on the wire

On the Messages API, a classifier refusal isn't an error. The [refusals docs](https://platform.claude.com/docs/en/build-with-claude/refusals-and-fallback) describe "a normal response, not an error", HTTP 200, with `stop_reason: "refusal"` and a `stop_details` object:

```json
{
  "stop_reason": "refusal",
  "stop_details": {
    "type": "refusal",
    "category": "cyber",
    "explanation": "This request was declined because it could enable cyber harm."
  }
}
```

A few details from the docs matter in practice:

- **Categories.** `cyber`, `cryptanalysis`, `bio`, `frontier_llm`, `reasoning_extraction` and `general_harms`. Each one notes that benign work can trigger it too.
- **`category` can be `null`.** That's a normal, permanent value. Branch on `stop_reason`, not on the category being filled in.
- **It can arrive mid-stream.** Treat any partial output as incomplete and discard it.
- **Retrying the same request on the same model** "usually results in another refusal". Reset or edit the conversation, or retry on another model.
- **Batches hide it.** A refused batch request comes back as a succeeded result.
- **It isn't always free.** Refusals before any output are billed in the `bio`, `frontier_llm` and `reasoning_extraction` categories. A mid-stream refusal bills what was already streamed.

If your monitoring counts 4xx and 5xx responses, none of this shows up. That's the "quietly" in the title.

### Telling a refusal from a bug

When an agent stops or changes behavior on security work, this is the order I'd check things in:

<img src="/blog/why-coding-agents-refuse-security-work-triage.svg" alt="Triage flow: check the HTTP status; a 4xx or 5xx is an ordinary error. On a 200, check stop_reason; refusal means a classifier declined. Otherwise check whether the model changed mid-turn, which means a fallback ran. Otherwise it is probably a real bug">

*Status code first, stop reason second, model third. Only after all three is it worth calling it a bug.*

1. **Status code.** A 4xx or 5xx is an ordinary failure. A classifier refusal comes back as a 200.
2. **`stop_reason`.** `refusal` means a classifier declined. `max_tokens` or `end_turn` with a short answer is a different problem.
3. **Which model answered.** In Claude Code a fallback shows a notice. Headless runs can read the actual model from `modelUsage` in the result message.
4. **Whether the refusal came early.** The Claude Code docs note that fallback "can trigger on the first request of a session", because that request carries your CLAUDE.md and git status. A repo full of exploit code, or a CLAUDE.md that describes the project as offensive tooling, can trip the classifier before you've asked anything.
5. **Subagents.** If you've set Claude Code to ask before switching, a flagged subagent fails with `Agent terminated early due to an API error` and the refusal message. That reads like an outage.
6. **Allowlists.** If `availableModels` excludes the fallback, the refusal is "shown as a normal error". Check your managed settings before you file a bug report.

On Astra in the API there's no rerouting to look for. A task that stops with no error is the documented behavior.

### How I'd set it up

**Decide whether you want the switch.** In Claude Code, run `/config`, find **Switch models when a message is flagged**, and choose **Ask each time**. Or set `switchModelsOnFlag` to `false`. If you're doing defensive work and want to know when you're on Opus 4.8 instead of Opus 5.5, asking is worth the extra prompt.

**Keep the fallback reachable, or block it on purpose.** If you pin models on Bedrock or Vertex, set `ANTHROPIC_DEFAULT_OPUS_MODEL`. If your allowlist omits Opus 4.8, know that flagged requests will end there.

**Handle refusals in your own code.** On the API, the docs recommend branching on `stop_reason` and offer server-side fallback in beta:

```python
response = client.beta.messages.create(
    model="claude-opus-5-5",
    max_tokens=1024,
    messages=messages,
    fallbacks="default",
    betas=["server-side-fallback-2026-07-01"],
)
if response.stop_reason == "refusal":
    log_refusal(response.stop_details)  # its own metric, not an error
```

Haiku 5.5 has no server-side fallback, so its retry has to live in your client.

**Use the verification programs for real security work.** Anthropic says it is expanding its Cyber Verification Program to cover Opus 5.5, with "three tiers for increasingly permissive trusted access", including Mythos models. OpenAI says Daybreak will "expand access and roll out less restrictive safeguards". If exploit validation is your job, that's the intended path. Prompting around the classifier isn't.

### What I haven't verified

I don't have refusal rates of my own. Anthropic says more than 95% of Fable sessions involve no fallback. That's a vendor number for Fable, and it says nothing about a security-heavy repo.

I also haven't compared Opus 4.8's answers to Opus 5.5's on the tasks that get rerouted. The fallback keeps you working, but it isn't the model you chose, and I wouldn't assume the quality is the same.

Daybreak was promised "in the coming weeks" on the Astra page, and I haven't seen what it looks like in practice. The cryptanalysis category is new enough that I'd expect its edges to move.

None of this makes security work impossible. It makes it something you have to plan for, like any other dependency with its own rules.

The refusal was never the bug. Not looking at `stop_reason` was.
