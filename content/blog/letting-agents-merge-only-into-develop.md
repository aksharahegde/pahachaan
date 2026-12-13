---
title: "Letting agents merge, but only into develop"
description: claude-factory lets a coding agent merge its own pull requests, as long as they target develop. Here's how the guard checks that, the commands it can't see, and which layer actually keeps main human.
path: /blog/letting-agents-merge-only-into-develop
published: 2027-01-12T12:00:00.000Z
category: ai
cover: /blog/letting-agents-merge-only-into-develop.png
thumbnail: /blog/thumbnails/letting-agents-merge-only-into-develop.png
---

<img src="/blog/letting-agents-merge-only-into-develop.png" alt="Letting agents merge only into develop: gh pr merge is allowed when the PR base resolves to the develop branch, and main stays human">

On November 18 I gave the agent in [claude-factory](https://github.com/aksharahegde/claude-factory) permission to merge its own pull requests. The commit message sets the limit in its first line:

> Base branch stays human-only (no push, no local merge, no agent merge).

Agents work on `develop` and can squash-merge a green PR into it. `main` only changes when a human merges `develop` into it.

A rule like that is easy to write in a skill file. The interesting question is which layer actually enforces it when the agent runs a command nobody planned for. Short version: not the one I wrote first.

### The branch model

claude-factory is a Claude Code plugin that takes a task from intake to a merged PR. Its config, `.claude/factory.json`, names two branches:

- **`base_branch`** (`main`): no direct push, no local merge, no agent merge.
- **`develop_branch`** (`develop`): agents branch from it and merge back into it.

Each task gets a worktree on `factory/<key>`, cut from `origin/develop`. When it's done, `/factory:ship` opens a PR. If the PR targets `develop` and `auto_merge` is true, ship may merge it. If it targets `main`, ship opens it and stops. A `high` risk tier also stops at an open PR, whatever the target.

<img src="/blog/letting-agents-merge-only-into-develop-branches.svg" alt="Branch model: task worktrees on factory/key are cut from develop and merged back into develop by the agent when checks and review are green; develop is merged into main only through a human-merged PR">

*Agents merge into develop. Only a human moves develop into main.*

### What ship checks before it merges

The ship skill lists four conditions, and all of them have to hold:

1. Checks are green, or the repo has none.
2. The `/factory:review` verdict is clean.
3. The risk tier isn't `high`.
4. The PR has no merge conflicts.

Then it runs `gh pr merge <n> --squash --delete-branch`. If a fixable condition fails, like a conflict or a failing check, it gets one attempt to fix it through build and verify. "One retry only, then stop and ask."

The cleanup after a merge was its own lesson. The first version removed the worktree and the run marker even when the PR stayed open, which took away the worktree that rework or a human merge still needed. The fix ([f4d1fd3](https://github.com/aksharahegde/claude-factory/commit/f4d1fd3)) gates the whole cleanup on `gh pr view <n> --json state` printing `MERGED`. Anything else is reported as "cleanup deferred, PR not merged".

All of that is instructions to the model. The agent follows them because the skill says to. The next part doesn't depend on that.

### The guard: resolve the base, then compare

claude-factory runs `scripts/guard.sh` as a `PreToolUse` hook on every Bash call. When the command contains `gh pr merge`, it calls `check_merge`:

```sh
check_merge() {
  [ "$(fac_get .auto_merge)" = true ] || deny "gh pr merge is blocked (auto_merge is off), merge by hand"
  _dev=$(fac_get .develop_branch)
  [ -n "$_dev" ] || deny "gh pr merge needs develop_branch in factory.json"
  # ... pick the first non-flag argument after `pr merge` as the PR selector ...
  _tgt=$(cd "$CWD" && gh pr view ${_sel:+"$_sel"} --json baseRefName -q .baseRefName 2>/dev/null)
  [ -n "$_tgt" ] || deny "cannot resolve the PR target branch, merge by hand"
  [ "$_tgt" = "$_dev" ] || deny "gh pr merge only allowed into '$_dev' (PR targets '$_tgt'), a human merges into base"
}
```

The important design choice is that it asks GitHub. The agent's command says nothing reliable about where a PR goes, so the guard looks up the PR's real base with `gh pr view` and compares it to `develop_branch`. If the lookup fails for any reason, the merge is refused. A guard that can't tell should say no.

It also handles a merge with no PR number. `gh pr merge --squash` merges the PR for the current branch, and `gh pr view` with no selector looks up the same one.

### Testing it without GitHub

The tests in `scripts/test/guard_test.sh` don't touch GitHub. They put a fake `gh` first in `PATH` that prints whatever is in `$FAKE_GH_BASE`, or fails if it's empty:

```sh
printf '#!/bin/sh\n[ -n "$FAKE_GH_BASE" ] && echo "$FAKE_GH_BASE" || exit 1\n' > "$TMP/bin/gh"
```

That covers six merge cases: into develop by number, into develop for the current branch, into base, an unresolvable PR, `auto_merge` off and `develop_branch` empty. The whole suite is 59 cases and passes on a clean clone.

### What the guard can't see

The guard's own comment names the first gap:

```sh
# ponytail: does not catch `gh api .../merge`, covered by the settings deny template.
```

`gh api -X PUT repos/<owner>/<repo>/pulls/5/merge` merges a PR through the REST API, and it doesn't contain `pr merge`, so `check_merge` never runs.

Reading `check_merge` closely turns up two more. Both are easy to reproduce with the same fake-`gh` trick the tests use: put a script that logs its arguments and prints `develop` first in your `PATH`, and pipe hook JSON into `guard.sh`.

- **`gh pr merge 5 --repo other/repo --squash` is allowed.** The guard's lookup runs `gh pr view 5` without `--repo`, so it checks PR 5 in the current repository, while the merge acts on PR 5 in `other/repo`.
- **`gh pr edit 5 --base main && gh pr merge 5 --squash` is allowed.** The guard runs once, before the whole command, when the PR still targets `develop`. The first half then changes the base, and the second half merges into `main`.

Both exit 0 from the guard. That's against a fake `gh`, not a real repository, so it shows the guard's decision rather than a merge landing on `main`. The decision is yes.

None of this is a surprise for a regex-based hook. The script's header says so: "regex-based, misses exotic quoting; deny rules in settings are the second layer."

### The deny layer, and why it's not the boundary either

`/factory:init` merges `templates/settings.deny.json` into the repo's `.claude/settings.json`. For merges and pushes, that adds:

```json
"deny": [
  "Bash(git push --force *)",
  "Bash(git push -f *)",
  "Bash(gh api *merge*)"
],
"ask": [
  "Bash(git push *)"
]
```

That closes the `gh api` gap for the command as usually written. It doesn't cover `--repo` or the edit-then-merge chain, and it's still text matching. Claude Code's [permissions docs](https://code.claude.com/docs/en/permissions) say this directly: a Bash rule "covers the invocation Claude usually produces and isn't a security boundary around the program." Their own example is `Bash(git push *)` stopping `git push origin main` but not `git -C . push origin main`.

So the guard and the deny rules are two layers over the same kind of evidence: the text of a command. They catch the agent doing the expected thing in the expected way. They're a seatbelt, and both say so.

<img src="/blog/letting-agents-merge-only-into-develop-layers.svg" alt="Three layers against five merge commands: the PreToolUse guard catches gh pr merge into main but misses gh api merge, --repo and edit-then-merge; the settings deny rule catches gh api merge only; GitHub branch protection on main applies however the command is spelled, because the server enforces it">

*Two layers read the command. The third doesn't care how it was spelled.*

### The layer that holds: branch protection on main

The rule "only a human merges into main" is about who changes `main`, not about what a command looks like. The place to enforce that is GitHub: a branch protection rule or ruleset on `main` that requires a pull request with an approving review, and that the agent's credentials can't bypass. However a merge request is phrased, it has to get past the server.

claude-factory doesn't set that up. `/factory:init` detects the base branch, proposes `factory.json`, and writes the deny rules, but nothing in it touches GitHub settings. "Protected" in the README means protected by the guard. If I were enabling this on a repo today, branch protection on `main` would be the first step, before `auto_merge: true`.

The other thing I'd keep in mind is credentials. The agent merges with whatever `gh` is logged in as. If that's an admin token, a protection rule that admins can bypass is a suggestion.

### What I haven't verified

I don't have a count of how many PRs the agent has merged into `develop` through this flow. The repo's own history has PRs from `develop` into `main` (#4, #6, #8), which matches the model, but the history doesn't record who clicked merge. I haven't checked whether branch protection is set on any repo where the plugin is enabled. And the two bypasses above are reasoned from the code and checked against a fake `gh`, not observed against GitHub.

Letting the agent merge into `develop` was the easy part. Making sure "only develop" holds took a server that doesn't read the command.
