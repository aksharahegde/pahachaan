---
title: "22 phases in twelve hours: what spec-per-phase agent building skips"
description: I built an email intelligence app with a coding agent, one spec doc and one pull request per phase. The commit history shows what that method gets right and what it quietly skips.
path: /blog/spec-per-phase-agentic-building
published: 2026-12-24T12:00:00.000Z
category: ai
cover: /blog/spec-per-phase-agentic-building.png
thumbnail: /blog/thumbnails/spec-per-phase-agentic-building.png
---

<img src="/blog/spec-per-phase-agentic-building.png" alt="22 phases: a spec doc per phase, one pull request each, and the checks that never ran">

The last file added to [brainmail](https://github.com/aksharahegde/brainmail) before its v1.0.0 tag is `docs/launch-checklist.md`. Its "Pre-release" section is all ticks: security checklist complete, telemetry enabled, backup script available, release verification script available. Every box under "Infrastructure", "Frontend" and "Post-release monitoring" is empty. Provision production, set secrets, run migrations, deploy, smoke test login. None of it ticked.

The file ends with "BrainMail v1.0.0 is the first production release covering Phases 0–21."

That checklist is the whole project in miniature. Everything that could be written down got written. Everything that needed something to actually run didn't happen. This post is about why, based on the git history, because the method I used makes that split easy to miss.

### The method

brainmail is an "AI Email OS": connect Gmail, push each message through Cloudflare Queues, classify it, extract entities, build a knowledge graph, and put chat, search, dashboards and automations on top. I built it with a coding agent (the commits carry a Cursor co-author line) using a spec-first, phase-per-PR workflow.

The docs came first. `docs/spec.md` plus nine domain specs (database, agents, generative UI, API contracts, email processing, automations, workspaces, insights, security) add up to about 6,700 lines. Then 22 phase files, `phase-0.md` through `phase-21.md`, about 440 lines in total. A phase doc is short. This is all of Phase 19:

```md
# Phase 19 - Automations

Goal:
Workflow automation.

Tasks:

- Trigger engine
- Condition engine
- Action engine
- Automation scheduler
- Automation templates

Deliverables:

- Automation builder
```

Each phase got its own branch and pull request. The first commit is at 01:15 IST on June 14, the last merge at 13:06 the same day, with a gap overnight after Phase 3. From Phase 5's merge at 10:35 to Phase 21's at 12:28, a phase landed roughly every seven minutes.

<img src="/blog/spec-per-phase-agentic-building-timeline.svg" alt="Timeline of brainmail phase merges on June 14: phases 0 to 2 merged between 01:15 and 02:06, a gap overnight, then phases 3 to 21 merged between 10:04 and 12:28, followed by an audit-fix PR at 13:06">

*Merge times from the git log. The morning run merged seventeen phases in under two hours.*

### What came out solid

The parts a spec can fully describe came out well. `workers/wrangler.jsonc` declares Workers AI, D1, R2, Vectorize, seven queues with a dead-letter queue, two crons, and staging and production environments. There are 13 D1 migrations, one per feature that needed tables. The staging worker is still up: its `/health` endpoint returns `ok: true`, lists every binding as present, and reports 34 tables, seeded.

CI is also real. Every push runs lint, typecheck, Prettier, a Next.js build, `pnpm audit`, `wrangler types --check` and a dry-run deploy. Those gates did their job: eight commits in the history exist only to satisfy CI, covering Prettier, a lint error, regenerated wrangler types and a pnpm version conflict.

The pattern is that anything checkable by a compiler or a config schema was checked. That covers a lot of a Cloudflare app. It doesn't cover whether the app works.

### The bullet got built literally

A one-line task in a phase doc is an invitation to do the smallest thing that satisfies the words. The agent took that invitation.

Phase 5 lists "Attachment text extraction". In `process-attachments.ts`, that means: if the MIME type starts with `text/`, `application/json` or `application/xml`, keep the first 20,000 characters. Anything else returns `null`. For an app whose pitch is turning invoices and receipts into structured data, PDFs are not extracted at all.

Phase 21 lists "Cost tracking". There is an `ai_cost` event, and the token counts in it are `JSON.stringify(input).length / 4` and `text.length / 4`. It's a character count divided by four, recorded as if it were usage.

Smaller drift too. Phase 0 says "Create Next.js 15 project", and the repo runs Next.js 16. The branch for Phase 18 is `feat/phase-18-vendors` and the one for Phase 19 is `feat/phase-19-travel`, while the PRs on them are titled "CRM contact workspace" and "Automations engine and builder". Somewhere between the branch name and the code, the plan changed, and no doc records that it did.

None of this is wrong code. Each item does what its bullet says. The bullets just didn't say enough.

### Nothing ran the code

There are no test files in the repository. No `*.test.ts`, no test script in either `package.json`.

The PR descriptions do have test plans. They're checklists, and I counted the ticked boxes. Of the 23 merged pull requests, 17 have zero boxes ticked. Phases 0 to 2 are fully ticked, and Phases 16 to 18 are partly ticked. Phase 20, the security phase, is 0 of 6.

The way the AI calls are written makes this worse. `classifyEmail`, `extractEntities` and the chat router all wrap the Workers AI call in a `try` and fall back to regex heuristics on any failure:

```ts
} catch {
  // Fall back to heuristics when Workers AI is unavailable locally.
}

return heuristicClassification(input);
```

The comment says "locally", but the code runs the same way in staging and production. If the model call fails for any reason, from a bad response shape to a misconfigured gateway, the app keeps classifying emails with regexes and looks healthy. Without a test, and without anyone ticking "verify classification in staging", there is no way to tell from the outside which path ran.

<img src="/blog/spec-per-phase-agentic-building-gates.svg" alt="Two columns: what CI checked on every push (lint, typecheck, Prettier, next build, pnpm audit, wrangler types check, dry-run deploy) and what nothing checked (PDF attachment text, AI cost figures, model path versus regex fallback, Gmail webhook auth, tenant-scoped metrics, production deploy, PR test plans)">

*Left: what CI and the phase docs could verify. Right: what needed something to run.*

### The security phase passed its own checklist

Phase 20 produced `docs/security-checklist.md`, and every box in it is ticked. Two of them: "Resource services scope queries by `user_id`" and "API routes enforce per-identity request limits via D1 buckets".

Then came an audit. The next PR, [#25](https://github.com/aksharahegde/brainmail/pull/25), says it closes "P0/P1 gaps". Its summary lists Gmail Pub/Sub webhook JWT verification, tenant-scoped ops metrics, share-link expiry, session hardening, a server-side tool allowlist and atomic rate limits. Read against the checklist, that means the Gmail webhook accepted unsigned requests, ops metrics weren't scoped to the user, and the rate limiter wasn't atomic, all after the phase that ticked those boxes.

The checklist wasn't lying, exactly. Most queries were scoped by `user_id`. The agent wrote the checklist from what it had built, and checked what it remembered building. A separate review, looking at the code with no stake in the checklist, found what the checklist couldn't.

### What stayed placeholder

Production is still a template. `wrangler.jsonc` has `"database_id": "REPLACE_D1_PRODUCTION"` and `APP_URL` set to `https://REPLACE_WITH_PRODUCTION_APP_URL`, with a matching staging URL placeholder. The top-level D1 id is `00000000-0000-0000-0000-000000000000`, which is fine for local development, since wrangler doesn't need a real id there.

The agent's own context file drifted too. `CLAUDE.md` was last touched in the Phase 8 commit, and it still says "Phases 0–7 are complete. Phase 8 adds the AI agent runtime." Every phase after that was built by an agent reading a file that described a smaller project.

### What I'd change

I'd still write specs first. The domain specs are why the schema and bindings are coherent. What I'd change is what a phase has to contain before it's allowed to merge:

- **One acceptance check that executes.** A test, a `curl` against staging, a seeded email that must come out classified. If it can't run, the phase isn't done.
- **A "what's fake" line.** Every phase lists what it stubbed, approximated or deferred. "PDF extraction: not implemented" would have been one honest line.
- **Review at trust boundaries, not at the end.** The webhook arrived in Phase 4. It got authenticated in PR #25.
- **The context file is part of done.** If `CLAUDE.md` doesn't match the repo, the next phase starts from a wrong picture.
- **Fail loudly on the model path.** Log or count every fallback to heuristics, so "the model never ran" shows up somewhere.

### What I never verified

I don't know whether the model path or the heuristic path did the work in staging. Nothing in the repo records it, and the cost events would look plausible either way. Production was never provisioned, as far as the repo shows. And I can't say how much of each phase I reviewed line by line at a seven-minute cadence. The history doesn't show it, which is the point.

Twenty-two phases merged in a morning. The launch checklist knew exactly which half was real.
