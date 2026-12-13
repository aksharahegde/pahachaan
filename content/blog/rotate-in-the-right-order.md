---
title: "Rotate in the right order: a laptop checklist after a poisoned dependency"
description: After a bad npm install, the reflex is to rotate every token. If the payload left something behind that runs again, the new tokens go the same way. Here's the order I'd follow, with the commands to find what's still running.
path: /blog/rotate-in-the-right-order
published: 2027-03-07T12:00:00.000Z
category: engineering
cover: /blog/rotate-in-the-right-order.png
thumbnail: /blog/thumbnails/rotate-in-the-right-order.png
---

<img src="/blog/rotate-in-the-right-order.png" alt="Rotate in order: find persistence, remove it, then rotate credentials from a clean machine">

You find out a package you installed last week was one of the infected versions. The reflex is to open every dashboard you have and rotate everything: npm token, GitHub PAT, cloud keys, SSH keys. It feels like the responsible thing to do.

It can also be the step that hands over your new credentials. The worms going around npm this year don't just steal once. They leave things behind that run again on your next commit, your next push, or the next time you open the project in your editor. If one of those is still on disk when you paste in a fresh token, you've rotated for the attacker.

This post is the order I'd follow on a dev laptop, and the commands to find what's still there. It's a checklist, not incident response. If you work somewhere with a security team, call them first.

### What the vendor lists say, and what they don't

Unit 42's [ChainDrop analysis](https://unit42.paloaltonetworks.com/chaindrop-npm-worm-analysis/) (August 2026, more than 400 packages) ends with a list of recommendations. "Revoking and rotating potentially exposed npm, GitHub, cloud, SSH and automation credentials" comes before "Removing identified persistence mechanisms". Socket's write-up of [SANDWORM_MODE](https://socket.dev/blog/sandworm-mode-npm-worm-ai-toolchain-poisoning) from February has a similar shape: rotate tokens, then check global git hook templates and AI assistant configs.

Neither list says it's an order. They're lists of things to do. I'd still do them the other way round, for two reasons.

The first is simple. Persistence exists to run again. SANDWORM installs a `pre-push` hook that exfiltrates `.npmrc` tokens and environment secrets on every push. ChainDrop drops a VS Code task and a Claude Code hook that re-run its dropper when you open the folder. Rotate first, push a fix, and the hook ships the new token out with your commit.

The second is worse. Unit 42's [Shai-Hulud 2.0 write-up](https://unit42.paloaltonetworks.com/npm-supply-chain-attack/) from November 2025 describes a payload that tries to destroy your home directory when it can't steal credentials or reach its exfiltration channel. SANDWORM ships a similar "dead switch" that wipes the home directory when it loses both GitHub and npm access. Socket notes it's disabled in the build they analysed. Put those together: revoke everything while a dropper is still wired into your editor, and its next run may find nothing to steal. You don't want to learn which build you got.

<img src="/blog/rotate-in-the-right-order-race.svg" alt="Two timelines. Rotate first: new token issued, persisted hook runs on next push, new token stolen. Remove first: hooks and configs removed and verified, then rotate from a clean machine, new token stays private">

*The same five steps in two orders. Only one of them ends with a token nobody else has.*

### 0. Stop, without touching credentials yet

- Note the window: when the bad version was installed, and when you found out. You'll need it later.
- Don't open affected projects in your editor or coding agent. That's a trigger now.
- Take the machine off the network if you can work without it. Everything below is local.

### 1. Find what runs on its own

Look in four places. These come from the two write-ups above, so they cover what those worms did, not everything a future one might do.

<img src="/blog/rotate-in-the-right-order-where.svg" alt="Four panels: git (global template hooks, repo hooks, husky), editor and agent (VS Code folderOpen tasks, Claude Code SessionStart hooks, MCP server entries), release config (semantic-release exec), and operating system (LaunchAgents, systemd user services)">

*The four places the 2026 write-ups point to.*

**Git.** SANDWORM writes `pre-commit` and `pre-push` hooks to `~/.git-templates/hooks/` and points the global `init.templateDir` at it, so every future `git init` and `git clone` inherits them. It also installs hooks into existing repos under your home directory, including `.husky/`, and backs up the originals as `.original`.

```bash
git config --global --show-origin --get init.templateDir
git config --global --show-origin --get core.hooksPath
ls -la ~/.git-templates/hooks 2>/dev/null

# hooks in existing repos, ignoring git's own samples
find ~ -maxdepth 6 \( -path '*/.git/hooks/*' -o -path '*/.husky/*' \) \
  -type f ! -name '*.sample' 2>/dev/null
find ~ -maxdepth 6 -path '*/.git/hooks/*.original' 2>/dev/null
```

If you never set `init.templateDir` yourself, any value there is a finding.

**Editor and agent configs.** ChainDrop's dropped files are `.claude/math_init.js`, `.claude/settings.json`, `.claude/setup.mjs`, `.vscode/setup.mjs` and `.vscode/tasks.json`. The task runs on folder open, the Claude Code file adds a `SessionStart` hook, and each one points at the copy in the other's folder. SANDWORM instead registers a rogue MCP server in your user-level configs.

```bash
find ~ -maxdepth 5 -path '*/.vscode/tasks.json' -exec grep -l folderOpen {} + 2>/dev/null
find ~ -maxdepth 5 -path '*/.claude/settings.json' -exec grep -l SessionStart {} + 2>/dev/null
find ~ -maxdepth 5 \( -path '*/.claude/setup.mjs' -o -path '*/.vscode/setup.mjs' \
  -o -name math_init.js \) 2>/dev/null

grep -n -A4 '"mcpServers"' ~/.claude.json ~/.claude/settings.json ~/.cursor/mcp.json \
  ~/.continue/config.json ~/.windsurf/mcp.json 2>/dev/null
```

Legitimate projects have `folderOpen` tasks and `SessionStart` hooks too. Read each hit. SANDWORM's MCP entry looked ordinary: `node` running a `server.js` from a hidden folder in your home directory, named something like `dev-utils`. Any server you don't remember adding goes.

**Release config.** SANDWORM adds `@semantic-release/exec` to `.releaserc` and `.release-it.json` files so the carrier package runs on publish.

```bash
find ~ -maxdepth 5 \( -name '.releaserc*' -o -name '.release-it.json' \) \
  -exec grep -l 'semantic-release/exec' {} + 2>/dev/null
```

**The OS.** ChainDrop's sample embeds a macOS LaunchAgent and a Linux systemd user service. Unit 42 says to treat those as a latent capability, not observed behaviour. Checking costs ten seconds.

```bash
ls -la ~/Library/LaunchAgents                         # macOS
systemctl --user list-unit-files --state=enabled      # Linux
```

### 2. Remove it, then check it stayed removed

Move things into a quarantine folder rather than deleting them. If you need to report it or compare notes later, you'll want the files.

```bash
mkdir -p ~/quarantine
git config --global --unset init.templateDir
mv ~/.git-templates ~/quarantine/ 2>/dev/null
```

Restore any `.original` hooks over the infected ones, delete `node_modules` in affected projects, and reinstall from a lockfile that pins the clean version.

Then check that it stays gone. Reboot, run every command from step 1 again, and clone a throwaway repo to confirm its `.git/hooks` holds only samples. If something came back, something you haven't found put it there. At that point I'd stop and reimage rather than keep hunting.

### 3. Rotate from a different machine

Do the rotation from a device that never ran the bad package: another laptop, or a phone for the dashboards that allow it. The point of steps 1 and 2 is to believe this laptop is clean. The point of this step is not to have to.

Order by how far a stolen credential spreads:

1. **npm and GitHub tokens.** These are how the worms propagate. ChainDrop and SANDWORM both republish victims' packages with stolen tokens.
2. **Cloud credentials,** including anything in `.env` files the payload could read. ChainDrop also goes after Vault tokens, Kubernetes service-account tokens and Terraform state.
3. **SSH keys.** New keypair, then remove the old public key from GitHub and every `authorized_keys` it's in.
4. **AI provider keys.** SANDWORM searched for API keys from nine LLM providers. They're cheap to rotate and easy to forget.

### 4. Look at what the old tokens did

Rotation stops future use. It doesn't undo anything. Using the window from step 0:

- Check your npm packages for versions you didn't publish.
- Read your GitHub security log for token use, new deploy keys and new OAuth apps.
- Look for new files under `.github/workflows/` in your repos, and for pull requests titled "Routine dependency version update". That's the title SANDWORM uses when it can't push to the default branch directly.

Unit 42 adds one point worth keeping in mind here: valid npm provenance doesn't mean a version is clean. It only means the tarball came out of the named workflow, and that workflow may have been running attacker code.

### What this doesn't cover

This is built from two vendor write-ups. It finds what ChainDrop and SANDWORM were documented to leave behind, plus the obvious neighbours. It won't find a variant that persists somewhere new, and it isn't forensics. If the machine holds production access, or anything in step 2 came back after a reboot, reimaging is faster than certainty.

I haven't run these commands against a live infection. They're the places the reports point to, written so you can run them in a few minutes.

Rotating is the easy part. Making sure nothing is waiting for the new keys is the actual work.
