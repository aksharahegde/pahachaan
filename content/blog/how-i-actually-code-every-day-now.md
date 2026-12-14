---
title: How I actually code every day now
description: Local models do the cheap work, Claude and Codex write the code, and nothing becomes agent memory until I approve it. My real day-to-day coding workflow.
path: /blog/how-i-actually-code-every-day-now
published: 2026-12-15T12:00:00.000Z
category: ai
cover: /blog/how-i-actually-code-every-day-now.png
thumbnail: /blog/thumbnails/how-i-actually-code-every-day-now.png
---

<img src="/blog/how-i-actually-code-every-day-now.png" alt="How I actually code every day now: a terminal on a desk paused on a question, a phone beside it showing a Claude session waiting for an answer, and a small plant">

Coding agents kept asking me questions I had already answered. Which Docker Compose file runs this project locally? Where does that script live? Did we decide to keep this cache or delete it? I had answered all of these before. The answers were sitting in old chat sessions, which is the same as not having answers at all.

That is the part of working with agents that bothers me most. The models are usually good enough. The stuff around them is what leaks: decisions disappear, time gets swallowed by sessions I can no longer account for, and finished work leaves worktrees, branches and build caches on a 16 GB machine that was already short on space.

This is how I have tried to plug those leaks. I run it through AIvyuha, but this is not an app tour. I want to explain what runs where, what I let agents do without me, and the points where I still want my hands on the wheel.

## Two Macs, and who runs what

The hardware is a MacBook Pro M4 Pro and a Mac mini M4, both with 16 GB of unified memory. Neither is going to run a frontier model locally. That has not turned out to matter much. Most of the AI work I do in a day is not frontier work. (I compared agent environments for this exact setup in [Five ADEs tested on a 16 GB Mac](/blog/five-ades-tested-on-a-16gb-mac-with-one-claude-subscription).)

<img src="/blog/how-i-actually-code-every-day-now-topology.svg" alt="Who runs what: Ollama with bonsai-2 for titles and mimo-v2.6 for summaries and the News fetcher sits above both Macs. The MacBook Pro and Mac mini each run their own Ollama, and the MacBook sometimes calls the Mac mini over the LAN. Below them, Claude Code and Codex run through their CLIs for the code, steered from the Claude Android app">

Each Mac runs its own Ollama. I also expose the Mac mini's instance on my local network, so the MacBook can use it instead of loading another model. On a 16 GB laptop, not loading a model is often the best optimisation available. It is not glamorous, but neither is watching memory pressure turn the rest of the machine into soup.

I also offload heavier coding work to the Mac mini when I can. That gives the MacBook some relief during long coding sessions: fewer builds, agent processes and background jobs competing for the same memory while I am still using it as my main machine.

The routing rule is simple:

- **Small model, frequent jobs.** `bonsai-2` (3.2 GB) generates session titles. It's a small, frequent job that needs to be fast, not clever.
- **Bigger local model, heavier jobs.** `mimo-v2.6` (8.7 GB) handles summaries and small workflows like my News fetcher.
- **Frontier agents, the code.** Claude Code and Codex, both driven through their CLIs, handle the main implementation work.
- **Small agent jobs.** I use OpenCode for a few smaller tasks, like drafting a PR description.

Everything local is free and private. The only part of my day with an API bill attached is the code. That is deliberate: code is where the more capable models earn their keep.

The subscriptions are straightforward: Claude Max at $100 a month is the main coding plan, OpenCode costs me $10, and Codex is on the free plan. I do not need every tool to have the same level of access. The paid plans earn their place by handling the work where better reasoning saves me time; the smaller jobs can stay cheap or free.

## Morning: one brief instead of five tabs

I start the day with one brief instead of opening five tabs: upcoming meetings, what I did yesterday, what I should do today, and what today's coding has cost so far.

The cost line estimates what the coding sessions would cost at API rates. Titles and summaries do not appear in it because they never leave my network. I keep an eye on that number because it tells me whether the routing rule is still sensible. If a supposedly cheap job starts showing up as a meaningful cost, I have put it in the wrong tier.

## Work: every request runs the same line

I treat coding requests like a small factory. That sounds more grand than it is. It just means that a new feature or bug fix go through the same five stages instead of each becoming a new little process I have to remember.

<img src="/blog/how-i-actually-code-every-day-now-factory.svg" alt="The factory line: a task picked up over MCP goes to intake, then spec, then build with Claude Code or Codex, then review of the code and of the spec against the implementation, then ship. A merged PR triggers the cleanup hook, which removes the worktree and branch">

1. **Intake.** The request becomes a task. Tasks live inside AIvyuha, and agents read and update them directly over MCP, so there's no copy-paste between a to-do list and a chat window.
2. **Spec.** Before any code, the agent writes down what "done" means.
3. **Build.** Claude Code or Codex does the work.
4. **Review.** Two checks: one on the code itself, and one on whether the implementation actually matches the spec.
5. **Ship.** The PR goes up and gets merged.

The spec exists for the review. "Looks good" is not a review. Comparing the implementation with a written definition of done catches the most common agent failure I see: confidently building something next to what I asked for.

When I am away from my desk, I steer Claude sessions from Claude's official Android app. A session waiting for an answer no longer means walking back to the laptop, which is useful more often than I expected.

## Knowledge: Obsidian is the center

Obsidian is my main knowledge center. Every project has its own knowledge there, and the agent can access it when it needs the context that would otherwise be scattered across old chats, README files and my memory.

I use [Fxidian](/blog/fxidian-local-ai-chat-for-obsidian), my own local AI chat plugin for Obsidian, for brainstorming and cleaning up that knowledge. I also capture articles directly into Obsidian with the Obsidian Web Clipper extension. The useful bits end up in the same place instead of getting lost in browser tabs or chat history.

That gives the agent somewhere to look before it asks me a question. It also means the durable explanation of a project is not tied to one coding session or one particular model.

## Memory: nothing goes live without my approval

This is the bit that fixed the Docker Compose problem.

A background agent reads finished coding sessions and looks for two things: decisions I made in my answers, and learnings that show up across several sessions. It writes each one down as a candidate memory.

<img src="/blog/how-i-actually-code-every-day-now-memory.svg" alt="Memory review gate: my answers in a session go to the extractor agent, which produces pending items. I review each one. Approved items become active memory that the next session reads; rejected items never reach an agent">

A real one:

> Project A uses `docker-compose.aarm64.yml` for running the local development environment.

I answered that once. Now the next session knows where to look.

The important part is that the extractor cannot publish anything. Every decision and learning lands as pending, and I review each one. Only approved items become active, and only active items are visible to agents. If the extractor gets something wrong, it stays in a queue where I can reject it. It never becomes an instruction by accident.

Memory that writes itself drifts. One misread answer becomes a "fact", the next session acts on it, and suddenly the mistake has a source. Reviewing a handful of items a day is a small chore. It is also why I trust the context the agents are given.

## Visibility: where the day actually went

At the end of a day full of agent sessions, "I was coding" is not a very useful answer. So everything goes onto a timeline.

<img src="/blog/how-i-actually-code-every-day-now-timeline.svg" alt="Timeline sources: coding sessions, app usage and calendar meetings are tracked automatically, and ad-hoc work is added by hand. They feed one timeline, which renders day, week and month views and feeds the morning brief with today's API cost estimate">

Coding sessions, app usage and calendar meetings are tracked automatically. I add manual entries only for ad-hoc work that leaves no other trace. The result is a vertical timeline I can read by day, week or month.

Totals hide the thing I most need to see: context switching. Six hours of "coding" looks productive in a summary. On the timeline it can turn out to be a string of short fragments between meetings. That is what tells me to protect a block the next day.

## Hygiene: cleanup is part of shipping

The work does not end at merge. On two 16 GB machines with limited SSD space, the things agents leave behind are what actually fill the disk.

<img src="/blog/how-i-actually-code-every-day-now-cleanup.svg" alt="Two kinds of cleanup. Automatic: a merged PR removes its worktree and deletes the branch. Suggest-only: a disk scan finds uv, Docker, npm, pnpm and bun caches and build folders, lists suggestions, I decide what to delete or keep, and only what I picked is cleaned">

I have two kinds of cleanup, and they have different rules.

**Automatic, after a merge.** A hook fires once a PR is merged. It removes the worktree and deletes the feature or bugfix branch. That's the only cleanup that runs without asking me, and it only runs after the work is safely in `main`.

**Suggest-only, for the disk.** A regular scan looks for caches from uv, Docker, npm, pnpm and bun, plus build output such as Android debug folders. It only suggests. I decide what gets deleted. A stale cache and a cache I am about to need look identical to a scanner, so that final call stays with me.

## What's still rough

None of this is finished. A few things still annoy me every week:

- **Package upgrades are manual.** Regular dependency bumps across projects are exactly the kind of job the factory should run on its own. That's next.
- **Clicking a filename in a session doesn't open the file and few other UI twerks.** Small, constant friction.
- **Source control needs a pasted token** instead of an OAuth sign-in.
- **No headless mode.**
- **No mobile companion app.** The Claude app covers steering sessions, but not the brief, tasks or memory review.
- **Memory extraction needs hardening.** The review gate catches its mistakes today, but I'd rather it made fewer of them.

## The takeaway

The models in this setup are interchangeable. Swap `mimo-v2.6` for something better next month, or swap Codex for whatever ships next, and the shape of my day stays the same.

What holds it together is the boring layer around the models: a spec to review against, memory I approve before agents see it, a timeline that shows where the time went, and cleanup with a carefully limited amount of permission. Most of my useful improvements have come from that layer. I expect the next ones will too.

One more thing: I recently started using [T3 Code](https://t3.codes), and I like it more than I expected to. That deserves its own write-up, so I will save that experience for another day.
