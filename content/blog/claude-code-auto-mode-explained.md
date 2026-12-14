---
title: "Auto mode, explained: between permission prompts and YOLO"
description: Claude Code's auto mode replaces most permission prompts with a classifier, and it's now where new sessions start. What it checks, what it's documented to block, how it fails, and where I'd still keep a prompt.
path: /blog/claude-code-auto-mode-explained
published: 2026-09-26T12:00:00.000Z
category: ai
cover: /blog/claude-code-auto-mode-explained.png
thumbnail: /blog/thumbnails/claude-code-auto-mode-explained.png
---

<img src="/blog/claude-code-auto-mode-explained.png" alt="Auto mode: a classifier reviews each action between asking for everything and skipping every check">

If you've started a Claude Code session recently and noticed it asking for permission less often, you're probably in auto mode, and you may never have picked it.

It started as a research preview in March. In August, the [What's New digest](https://code.claude.com/docs/en/whats-new.md) announced it would become "the default permission mode for new sessions on Pro, Max, and Team plans starting August 14". The [permission modes docs](https://code.claude.com/docs/en/permission-modes.md) now go further: from v2.1.283, auto mode is the built-in starting mode for interactive terminal and VS Code sessions "on every plan and provider".

So the question "should Claude run this command?" now has a default answer, and it comes from a model, not from you. This post is how that works according to the docs, what it's documented to block and allow, how it fails, and where I'd still want a human in the loop.

### Where it sits among the modes

Claude Code has six permission modes. Roughly from most cautious to least:

<img src="/blog/claude-code-auto-mode-explained-modes.svg" alt="Permission modes on a spectrum: plan proposes before editing; manual asks before most edits, commands and network calls; acceptEdits auto-approves edits in the working directory; auto runs without routine prompts while a classifier reviews actions; bypassPermissions skips most checks and is meant for isolated containers; dontAsk sits apart and denies anything that would prompt">

*Auto mode sits between acceptEdits and bypassPermissions. The difference from bypass is that something still looks at each risky action.*

- **`plan`**: Claude researches and proposes. Edits are blocked until you approve.
- **`default`** (manual): asks before most edits, shell commands and network access.
- **`acceptEdits`**: auto-approves file edits and common filesystem commands in your working directory.
- **`auto`**: no routine prompts. A classifier reviews actions in the background.
- **`bypassPermissions`**: skips most prompts and checks. The docs say it's for isolated containers and VMs only.
- **`dontAsk`**: the odd one out. It denies anything that would have prompted, so only pre-approved tools run.

The March announcement called auto mode "the middle ground between approving everything and `--dangerously-skip-permissions`". That's still the clearest one-line description.

### What happens to each action

Auto mode doesn't send everything to the classifier. The docs describe a decision order:

<img src="/blog/claude-code-auto-mode-explained-flow.svg" alt="Decision order in auto mode: an action first checks allow, ask and deny rules; if none match, read-only actions and edits inside the working directory are approved; everything else goes to the classifier, which either allows it or blocks it and tells Claude the reason; repeated blocks hand control back to manual prompts">

*Your own rules run first. The classifier only sees what's left.*

1. Actions that match your allow, ask or deny rules resolve immediately, with some exceptions, such as writes to protected paths.
2. Read-only actions and file edits in your working directory are auto-approved.
3. Everything else goes to the classifier.
4. If the classifier blocks, Claude gets the reason, usually the name of the rule it matched, and can try something else.

One detail I like: when you enter auto mode, broad allow rules that amount to arbitrary code execution are dropped. That includes `Bash(*)`, wildcarded interpreters like `Bash(python*)`, and `Agent` allow rules. Narrow ones like `Bash(npm test)` stay. So an old, lazy allowlist doesn't quietly switch the classifier off.

### What the classifier sees, blocks and allows

According to the docs, the classifier sees your messages, the CLAUDE.md content loaded at launch, and Claude's tool calls, apart from some read-only lookups. Tool results are handled separately: a server-side probe "scans incoming tool results and flags suspicious content before Claude reads it". By default the classifier runs on Claude Sonnet 5.

It looks for three things: actions that go beyond your request, that target infrastructure it doesn't recognize, or that follow hostile content Claude read.

The default block list includes, among others:

- `curl | bash` style download-and-execute
- sending sensitive data to external endpoints
- production deploys and migrations
- force push, `git reset --hard`, `git clean -fd`, `git stash drop` and similar commands that discard work
- `terraform destroy` and its relatives
- granting IAM or repo permissions
- printing a live credential into the transcript or a file

Two items arrived later in the year: blocking destructive git commands when you didn't ask to discard work, in June, and asking before `rm -rf` on unresolved variables, in July.

The allow list is just as worth reading, because some of it surprised me. Local file operations, installing dependencies from your lockfile and read-only HTTP requests are what you'd expect. But also allowed by default: "Pushing to any branch of the repository you're working in, including the default branch." Branches with names like `production` or `gh-pages` are judged separately, but `main` isn't one of them.

The trust boundary is your working directory plus the git remotes configured when the session started. A remote added mid-session with `git remote add` isn't trusted. Everything else is external until you describe it in `autoMode.environment`.

### Boundaries you say out loud

You can steer the classifier in plain language. If you say "don't push" or "wait until I review before deploying", it treats that as a block signal for matching actions, even ones the defaults would allow.

The catch is in the docs too: "Boundaries are not stored as rules. The classifier re-reads them from the transcript on each check, so a boundary can be lost if context compaction removes the message that stated it." In a long session, "don't push" from two hours ago may simply not be there anymore. The documented fix is a deny or ask rule.

Approvals work the other way. Tell Claude a blocked action is fine and the classifier can clear it, but only for that one action. The same command later can be blocked again.

### When it gives up

Auto mode has two failure paths, and both fail closed.

If the classifier blocks three actions in a row, or 20 in total, auto mode pauses and Claude Code goes back to prompting. Those thresholds aren't configurable. If the classifier gives no usable verdict, for example a response that doesn't parse, the action is blocked.

There's also a security decision that's easy to miss. The classifier reads `autoMode` settings from your user settings, managed settings or the `--settings` flag, but not from the project's `.claude/settings.json`. The [config docs](https://code.claude.com/docs/en/auto-mode-config.md) explain why: those files live in the repo, "so a checked-in repo or a build step could otherwise inject its own allow rules."

### Where I'd still keep prompts

Auto mode is the right default for most local work, I think. The docs are honest that it "reduces permission prompts but does not guarantee safety", and that its checks don't replace "an operating-system control such as sandboxing". So I'd keep a few things manual.

**Pushes and pull requests.** Since pushing to the default branch is allowed, I'd add an ask rule. Ask rules run before the classifier, so it can't approve these on its own:

```json
{
  "permissions": {
    "ask": ["Bash(git push *)", "Bash(gh pr create *)"]
  },
  "autoMode": {
    "environment": [
      "$defaults",
      "Source control: github.com/your-org and all repos under it"
    ]
  }
}
```

The docs warn that `git -C <dir> push` doesn't match `Bash(git push *)`. A PreToolUse hook that reads the full command is the firmer version.

**Anything near production.** Production deploys are blocked by default, but "production" is guessed from names: a host counts when `prod` or `production` is a whole word in it. `prod-db` counts, `webprod01` doesn't. If your production doesn't follow that naming, say so in `autoMode.environment`.

**Untrusted repos.** For code I haven't read, I'd use a container or the sandbox, not a better classifier.

**Cost, if you're on the API.** Classifier requests count toward token usage on API-billed accounts and Enterprise plans, and each one adds a round-trip before the action runs.

### What I haven't verified

I don't have false-positive or false-negative rates, and the docs don't publish any. Everything above describes the documented behavior, not how often the classifier gets it right.

The docs also note that when server-side review is on, "the server's built-in rules can differ" from what `claude auto-mode defaults` prints, and no command shows them. So the rule list you can read isn't always the rule list that runs.

Auto mode doesn't make Claude more careful. It makes the prompts you do see the ones worth reading.
