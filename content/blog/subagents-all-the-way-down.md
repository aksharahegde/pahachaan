---
title: "Subagents all the way down"
description: In two months Claude Code got nested subagents, background subagents by default, fork mode and cross-session messaging. What each one does to your context and your token bill, and how I'd configure them.
path: /blog/subagents-all-the-way-down
published: 2026-11-25T12:00:00.000Z
category: ai
cover: /blog/subagents-all-the-way-down.png
thumbnail: /blog/thumbnails/subagents-all-the-way-down.png
---

<img src="/blog/subagents-all-the-way-down.png" alt="Subagents all the way down: a main Claude Code session delegating to nested subagents, forks and other sessions">

If you read the Claude Code digest for the week of June 8, you learned that subagents could spawn their own subagents and that "background chains are capped at five levels deep". That isn't the default anymore, and the changelog shows how it moved:

- **2.1.172, June 10**: "Sub-agents can now spawn their own sub-agents (up to 5 levels deep)".
- **2.1.217, July 21**: "Changed subagents to no longer spawn nested subagents by default".
- **2.1.219, July 24**: "Subagents can now spawn nested subagents up to depth 3 by default (was 1)".

So five became zero, then three, inside about six weeks. Around the same time, subagents started running in the background by default, fork mode turned on, and sessions learned to message each other. Each of these changes where context lives and who pays for it. This post goes through them one at a time, using the [subagents docs](https://code.claude.com/docs/en/sub-agents) and the [changelog](https://code.claude.com/docs/en/changelog).

### Nesting, and what the cap is now

The current docs say a subagent can spawn its own, "up to three layers below the main conversation". At the limit, Claude Code takes the `Agent` tool away, so a subagent there "does its delegated work itself and returns one summary". A fork at the limit keeps `Agent` in its tool list, but calling it returns an error.

<img src="/blog/subagents-all-the-way-down-depth.svg" alt="A main conversation with three layers of nested subagents below it. Layers one and two can spawn further subagents. Layer three is at the default depth limit, so the Agent tool is withheld and it does the work itself. Each nested subagent runs on its parent subagent's model by default. A strip below shows the default changing from five levels on June 10 to zero on July 21 to three on July 24">

*The default is three layers below main. Each nested subagent inherits its parent subagent's model unless its definition says otherwise.*

You change the limit with an environment variable, for example in `settings.json`:

```json
{
  "env": {
    "CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH": "2"
  }
}
```

Set it to `1` to turn nesting off. To stop one particular subagent from spawning, like a reviewer that should stay read-only, leave `Agent` out of its `tools` or add it to `disallowedTools`.

One detail matters for cost: "a nested subagent you define runs on the spawning subagent's model". If the first subagent runs on Opus, everything it spawns does too, unless those definitions set a `model`. A fan-out three layers deep on the biggest model is easy to start and easy to forget.

The docs' example of where nesting fits is "a reviewer subagent that dispatches a verifier per finding". That's a task that splits into parallel pieces on its own. If yours doesn't, depth just adds handoffs.

### Background by default

Since the week of June 29, "subagents run in the background by default so Claude keeps working while they run". The details are where it gets interesting:

- **Permission prompts come to you.** A background subagent's prompts surface in your main session and name the subagent that's asking. Esc denies that one call without stopping the subagent.
- **Grants spread.** If you answer one of those prompts with something that lasts longer than one call, Claude Code "applies your answer to the whole session, including your main conversation". Approving "for the rest of the session" for a subagent approves it for you too.
- **Fewer tools.** Background subagents get "a smaller built-in tool set than foreground subagents", except forks and resumed foreground subagents.
- **Results arrive later.** A background subagent's result comes back as a completion notification in a later turn. Ask about progress before then and Claude says it's still running.

If you need Claude to wait for a result in an interactive session, the docs' route is to turn fork mode off with `CLAUDE_CODE_FORK_SUBAGENT=0`, start a new session, and ask it to wait. Setting `CLAUDE_CODE_DISABLE_BACKGROUND_TASKS=1` also makes Claude wait, but turns off background shell commands as well.

### Fork mode

A normal subagent starts fresh. It sees your `CLAUDE.md` files, a git status snapshot and the task message Claude writes for it, but not your conversation, the files Claude already read, or the skills you've invoked. A fork is the opposite: it "inherits the entire conversation so far".

<img src="/blog/subagents-all-the-way-down-fork.svg" alt="A comparison of a fresh subagent and a fork. A fresh subagent gets its own system prompt, the delegation message, CLAUDE.md files and a git snapshot, uses a separate prompt cache, and follows the subagent model order. A fork gets the full conversation history, the same system prompt and tools as the parent, shares the parent's prompt cache, and runs on the parent's model. Both return only their final result to the main conversation">

*What each kind of subagent starts with. Both send back only their final result.*

The cost argument for forks is in the docs: because a fork's system prompt and tool definitions match the parent's, "its first request reuses the parent's prompt cache", and so "a fork costs less than a fresh subagent for tasks that need the same context". That's Anthropic's claim, and it follows from how prompt caching works, but I haven't seen numbers for it.

The trade is the model. A fork runs on the same model as the parent. If your main session is on Opus at high effort, so is every fork. A fresh subagent can be pointed at Haiku.

Fork mode has been on by default in interactive terminal sessions since v2.1.232 and everywhere since v2.1.302. You can start one yourself with `/subtask <task>`. To stop Claude starting them on its own, add `Agent(fork)` to your deny rules, or turn fork mode off entirely. Two more things from the docs: a fork can't spawn further forks, and since 2.1.187 forked subagents count toward the depth cap.

### Cross-session messaging

The last piece isn't a subagent at all. Since the week of August 3, your Claude Code sessions can message each other. The [cross-session messaging docs](https://code.claude.com/docs/en/cross-session-messaging) describe the use: one session finds a breaking change and tells the session working on the affected code, instead of you re-explaining it there.

What crosses is small on purpose. "A message is a piece of text one Claude writes to another, never the sender's conversation history or files." And the receiving side treats it as untrusted input: a message "can't approve anything", commands in it "arrive as plain text", and permission prompts still fire.

You control the inbound side with `crossSessionInbound`: `accept`, `hold` or `refuse`. With nothing set, Claude Code decides per message from the two sessions' permission modes, and holds messages for your approval when a session that bypasses prompts is involved.

The limitation I'd pay most attention to is cost. The docs say two sessions that reply to each other slowly enough to avoid throttling "can exchange thousands of messages without a prompt from you, and each delivered message counts toward usage". There's rate limiting for fast loops, not for slow ones.

### Where context and tokens go

Put together, here's how I read the trade-offs:

| | Starts with | Cache | Model | Watch for |
| :- | :- | :- | :- | :- |
| Fresh subagent | Task message, CLAUDE.md, git snapshot | Separate | Its own setting | Rediscovering context you already had |
| Fork | Whole conversation | Shared with parent | Parent's | Big-model cost on small side tasks |
| Nested subagent | A task message from its parent subagent | Separate | Parent subagent's | Fan-out multiplying spend |
| Other session | A plain text message | Its own | Its own | Slow reply loops |

A few numbers from the docs help with sizing. At least 20 subagents can run at once in a session, adjustable with `CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS`. There's no limit on the total over a session. Every subagent's requests "count toward the same usage limits as your main conversation". And results come back into your main context, so the docs warn that "running many subagents that each return detailed results can consume significant context".

Subagent descriptions also cost tokens before anything runs. Claude reads them to decide when to delegate, and Claude Code warns at startup when your custom subagents' descriptions add up to more than 15,000 tokens.

### How I'd configure it

None of this is measured. It's where I'd start:

```json
{
  "env": {
    "CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH": "2"
  },
  "permissions": {
    "deny": ["Agent(model:*opus*)"]
  }
}
```

- **Depth 2.** One layer of fan-out under a subagent covers the reviewer-and-verifiers pattern. I can't think of many tasks that need three.
- **No Opus subagents by default.** The deny rule matches the model a call asks for. I wrote about how those rules match in [Writing agent permission rules that match tool parameters](/blog/permission-rules-that-match-tool-parameters).
- **Keep fork mode on, but know it uses the parent's model.** For side tasks that need the conversation, the shared cache is the point.
- **Read-only subagents without `Agent` in `tools`.** A reviewer shouldn't be able to start more workers.
- **`crossSessionInbound: "refuse"`** in any session I run with prompts bypassed.

### What I couldn't pin down

The changelog says what changed about the depth limit, not why. Five levels to none to three in six weeks suggests the first default caused problems, but nothing I found says so.

There are also no published token numbers for any of this. The docs say forks are cheaper for shared context and that nested fan-outs spend tokens of their own. Both make sense. If you want to know for your own work, run the same task once with fork mode on and once with `CLAUDE_CODE_FORK_SUBAGENT=0`, and compare the Session block in `/usage`.

Delegation got cheap to start. Paying for it didn't.
