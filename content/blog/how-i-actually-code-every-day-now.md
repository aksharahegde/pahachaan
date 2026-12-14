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

Coding agents kept asking me questions I had already answered, like which Docker Compose file runs a project's local development environment. The answers existed. They just lived in old chat sessions, which is the same as not existing.

That's the real problem with working alongside agents all day. The models are good enough. Everything around them leaks: decisions evaporate, time disappears into sessions I can't account for, and finished work leaves worktrees, branches and build caches lying around on a 16 GB machine that has no room for them.

This post is how I've set up my day to plug those leaks. I run all of it through AIvyuha, but this isn't a tour of an app. It's the workflow: what runs where, what I let agents do on their own, and where I keep my hands on the wheel.

## Two Macs, and who runs what

My hardware is a MacBook Pro M4 Pro and a Mac mini M4, both with 16 GB of unified memory. Neither will run a frontier-sized model, and that's fine, because most of the AI work in a day isn't frontier work. (I compared agent environments for this exact setup in [Five ADEs tested on a 16 GB Mac](/blog/five-ades-tested-on-a-16gb-mac-with-one-claude-subscription).)

<img src="/blog/how-i-actually-code-every-day-now-topology.svg" alt="Who runs what: Ollama with bonsai-2 for titles and mimo-v2.6 for summaries and the News fetcher sits above both Macs. The MacBook Pro and Mac mini each run their own Ollama, and the MacBook sometimes calls the Mac mini over the LAN. Below them, Claude Code and Codex run through their CLIs for the code, steered from the Claude Android app">

Each Mac runs its own Ollama. The Mac mini's instance is also exposed on my local network, and sometimes I point the MacBook at the Mac mini instead of loading a model locally. On a 16 GB laptop, not loading a model is often the best optimisation available.

The routing rule is simple:

- **Small model, frequent jobs.** `bonsai-2` (3.2 GB) generates session titles. It's a small, frequent job that needs to be fast, not clever.
- **Bigger local model, heavier jobs.** `mimo-v2.6` (8.7 GB) handles summaries and small workflows like my News fetcher.
- **Frontier agents, the code.** Claude Code and Codex, both driven through their CLIs.

Everything local is free and private. The only part of my day with an API bill attached is the code, and that's deliberate.

## Morning: one brief instead of five tabs

My day starts on a single brief: upcoming meetings, what I did yesterday, what I should do today, and what today has cost so far.

The cost line is an estimate of what the day's coding sessions would cost at API rates. Titles and summaries don't show up there, because they never leave my network. Watching that number is what keeps the routing rule honest. If a cheap job starts showing up as a cost, it's in the wrong tier.

## Work: every request runs the same line

I treat coding requests like a small factory. Every one goes through the same five stages, whether it's a typo fix or a new feature.

<img src="/blog/how-i-actually-code-every-day-now-factory.svg" alt="The factory line: a task picked up over MCP goes to intake, then spec, then build with Claude Code or Codex, then review of the code and of the spec against the implementation, then ship. A merged PR triggers the cleanup hook, which removes the worktree and branch">

1. **Intake.** The request becomes a task. Tasks live inside AIvyuha, and agents read and update them directly over MCP, so there's no copy-paste between a to-do list and a chat window.
2. **Spec.** Before any code, the agent writes down what "done" means.
3. **Build.** Claude Code or Codex does the work.
4. **Review.** Two checks: one on the code itself, and one on whether the implementation actually matches the spec.
5. **Ship.** The PR goes up and gets merged.

The spec stage exists because of review, not the other way round. "Looks good" is not a review. Holding the implementation against a written spec catches the most common agent failure I see: confidently building something adjacent to what I asked for.

When I'm away from my desk, I steer Claude sessions from Claude's official Android app. A session waiting on my answer no longer means walking back to the laptop.

## Memory: nothing goes live without my approval

This is the piece that fixed my Docker Compose problem.

A background agent reads finished coding sessions. It looks for two things: decisions I made through my answers to the agent, and learnings that repeat across several sessions. It writes each one down as a candidate memory.

<img src="/blog/how-i-actually-code-every-day-now-memory.svg" alt="Memory review gate: my answers in a session go to the extractor agent, which produces pending items. I review each one. Approved items become active memory that the next session reads; rejected items never reach an agent">

A real one:

> Project A uses `docker-compose.aarm64.yml` for running the local development environment.

I answered that once. Now no session asks again.

The important part is that nothing the extractor writes is live. Every decision and learning lands as pending, and I review each one. Only approved items become active, and only active items are visible to agents. A wrong extraction stays in the queue where I can reject it; it never ends up in an agent's context.

Memory that writes itself drifts. One misread answer becomes a "fact", the next session acts on it, and now the mistake has a source. Reviewing a handful of items a day is a small chore, and it's the reason I trust what the agents read.

## Visibility: where the day actually went

At the end of a day full of agent sessions, "I was coding" is not an answer. So everything goes onto a timeline.

<img src="/blog/how-i-actually-code-every-day-now-timeline.svg" alt="Timeline sources: coding sessions, app usage and calendar meetings are tracked automatically, and ad-hoc work is added by hand. They feed one timeline, which renders day, week and month views and feeds the morning brief with today's API cost estimate">

Coding sessions, app usage and calendar meetings are tracked automatically. I add manual entries only for ad-hoc things that don't leave a trace anywhere else. The result is a vertical timeline I can read by day, week or month.

Totals would hide the thing I most need to see, which is context switching. Six hours of "coding" looks productive in a summary. On a timeline it can turn out to be a string of short fragments between meetings, and that's what tells me to protect a block the next day.

## Hygiene: cleanup is part of shipping

The workflow doesn't end at merge. On two 16 GB machines with limited SSD space, the stuff agents leave behind is what actually fills the disk.

<img src="/blog/how-i-actually-code-every-day-now-cleanup.svg" alt="Two kinds of cleanup. Automatic: a merged PR removes its worktree and deletes the branch. Suggest-only: a disk scan finds uv, Docker, npm, pnpm and bun caches and build folders, lists suggestions, I decide what to delete or keep, and only what I picked is cleaned">

There are two kinds of cleanup, and they have different rules.

**Automatic, after a merge.** A hook fires once a PR is merged. It removes the worktree and deletes the feature or bugfix branch. That's the only cleanup that runs without asking me, and it only runs after the work is safely in `main`.

**Suggest-only, for the disk.** A regular scan looks for caches from uv, Docker, npm, pnpm and bun, plus build output like Android debug build folders. It only suggests. I decide what gets deleted and what stays. A stale cache and a cache I'm about to need look identical to a scanner, so the final call is mine.

## What's still rough

None of this is finished, and a few things annoy me every week:

- **Package upgrades are manual.** Regular dependency bumps across projects are exactly the kind of job the factory should run on its own. That's next.
- **Clicking a filename in a session doesn't open the file.** Small, constant friction.
- **Source control needs a pasted token** instead of an OAuth sign-in.
- **No headless mode.**
- **No mobile companion app.** The Claude app covers steering sessions, but not the brief, tasks or memory review.
- **Memory extraction needs hardening.** The review gate catches its mistakes today, but I'd rather it made fewer of them.

## The takeaway

The models in this setup are interchangeable. Swap `mimo-v2.6` for something better next month, swap Codex for whatever ships next, and the day looks the same.

What holds it together is the boring layer around the models: a spec to review against, memory I approve before agents see it, a timeline that shows where time went, and cleanup that runs at the right moment with the right amount of permission. That layer is where most of my improvements have come from, and it's where the next ones will come from too.

One more thing: I recently started using [T3 Code](https://t3.codes), and I'm liking it more than I expected. That deserves its own write-up, though, so I'll save my experience with it for another day.
