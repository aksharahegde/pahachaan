---
title: "Path canonicalization is the hard part of an agent guardrail"
description: My agent guard blocks edits to .env and other protected paths. Matching the pattern took one line. Working out which file a path actually names took four fixes in nine minutes.
path: /blog/path-canonicalization-in-agent-guardrails
published: 2026-11-19T12:00:00.000Z
category: ai
cover: /blog/path-canonicalization-in-agent-guardrails.png
thumbnail: /blog/thumbnails/path-canonicalization-in-agent-guardrails.png
---

<img src="/blog/path-canonicalization-in-agent-guardrails.png" alt="Path canonicalization: five spellings of the same .env file reduced to one canonical path before an agent guardrail matches it">

The first commit of [claude-factory](https://github.com/aksharahegde/claude-factory) landed at 21:13 on November 16. It included a guard that stops a coding agent from editing protected files like `.env`, `*.pem` or anything under `secrets/`. By 21:22 there were four more commits, all called `fix(guard)`.

None of them changed which files were protected. Every one of them was about a different way to spell the same file.

That's the part I didn't expect. Writing a pattern that matches `.env*` is easy. Knowing whether the path an agent hands you actually is `.env` is the real work.

### The guard in one paragraph

claude-factory is a Claude Code plugin. Its guard, `scripts/guard.sh`, runs as a `PreToolUse` hook on every `Edit`, `Write`, `NotebookEdit` and `Bash` call. It reads the hook JSON on stdin, and if it exits 2, Claude Code blocks the call and shows the agent the reason from stderr. It's opt-in: in a repo without `.claude/factory.json`, it exits 0 and does nothing. In a repo with one, it reads `protected_paths`, a list of globs, and refuses any edit whose path matches.

The first version took the `file_path` from the tool input, stripped the repo root, and matched what was left against the globs. Then the fixes started.

### Fix 1: the repo root has two names

```
fix(guard): match root-anchored paths across /private symlink
```

On macOS, `/var`, `/tmp` and `/etc` are symlinks into `/private`. Git reports the physical path. A tool call can carry the logical one. You can see both in two commands:

```bash
cd "$(mktemp -d)" && git init -q && pwd && git rev-parse --show-toplevel
# /var/folders/.../tmp.XXXX
# /private/var/folders/.../tmp.XXXX
```

The same commit added `.claude/factory.json` and `.claude/settings*.json` to the protected list. A guard whose config the agent can edit is a suggestion. Those were also the first root-anchored patterns. `.env*` matches on the file name alone, wherever it sits. `.claude/factory.json` only matches once the repo root has been stripped off the front.

The guard finds the repo root with `git rev-parse --show-toplevel`, which gives the `/private/var/...` form. When a tool call arrived with the `/var/...` form, stripping that root did nothing, the path stayed absolute, and the config patterns never matched. The fix tries both:

```sh
# git reports physical roots (/private/var/...) while tool paths may be logical (/var/...).
_alt=${FAC_ROOT#/private}
```

### Fix 2: normalize, then compare in one case

```
fix(guard): canonicalize paths, case-insensitive match, refuse symlink edits
```

The tool input is a string, and plenty of strings name the same file: `repo//.env`, `repo/./.env`, `repo/sub/../.env`. This commit added `canon_path()`, which splits on `/`, drops empty and `.` segments, pops a segment for each `..`, and then resolves the parent directory physically with `cd ... && pwd -P`.

It also lowercases both the path and the pattern before matching. macOS's default filesystem is case-insensitive, so `.ENV` and `.env` are the same file there, and a case-sensitive glob would let one through.

And it refused edits where the target itself is a symlink. If `notes.txt` points at `.env`, the guard can match `notes.txt` all day and never see the file that actually changes.

### Fix 3: refuse `..` instead of resolving it

```
fix(guard): refuse .. segments, single canonical path for symlink and pattern checks
```

Two minutes later, fix 2 had a hole in it. Collapsing `..` as text is not what the kernel does. If `lnk` is a symlink to `cfg/secrets`, then:

- lexically, `lnk/../.env` is `repo/.env`
- to the kernel, `lnk/..` is `cfg`, so the file is `repo/cfg/.env`

The guard and the filesystem would disagree about which file is being written. Rather than resolve every segment physically in POSIX sh, the guard now refuses any path with a `..` segment and tells the agent to use a direct path. The agent loses nothing. It can always name the file directly.

This commit also made the symlink check and the pattern check use the same canonical path, instead of each working out its own. And it fixed a quieter bug: relative paths from a tool call resolve against the hook's `cwd`, while file names from `git diff --name-only` in the commit check resolve against the repo root. Each caller now passes an absolute path, built from its own base.

### Fix 4: new files have no parent yet

```
fix(guard): resolve deepest existing ancestor so symlinked parents of new files are caught
```

`canon_path()` resolved the parent directory physically, but only if it existed. A `Write` creating `lnk/newdir/token.txt` has a parent that doesn't exist yet, so nothing got resolved, and the path never showed it was really heading into `cfg/secrets/`. The fix walks up until it finds a directory that does exist, resolves that, and re-attaches the rest:

```sh
while [ -n "$_dir" ] && [ ! -d "$_dir" ]; do
  _rest="${_dir##*/}/$_rest"
  _dir=${_dir%/*}
done
if [ -n "$_dir" ]; then
  _dir=$(cd "$_dir" && pwd -P) && _out="${_dir%/}/$_rest"
fi
```

<img src="/blog/path-canonicalization-in-agent-guardrails-names.svg" alt="Five kinds of tool input that each name a protected file: a /var logical root, a double slash, uppercase .ENV, a path through a symlinked directory, and a new file under a symlinked parent. Each goes through the canonical path step and matches the protected pattern, while a path with a .. segment is refused before matching">

*Five kinds of spelling, each reduced to one canonical path before matching. The `..` case is refused before it gets that far.*

### What the tests pin

`scripts/test/guard_test.sh` builds a throwaway repo, feeds the guard fixture JSON and checks the exit code. It has 59 cases today and passes on a clean clone. The path cases read like the commit log: `dotdot into .env`, `double slash .env`, `dot segment config`, `uppercase .ENV`, `symlinked dir into secrets`, `symlinked ancestor, new subdir`, `dotdot always refused`.

One case expects the edit to go through: `.claude/factory.json` edited with `sub/` as the working directory. That resolves to `sub/.claude/factory.json`, which is a different file, and the guard is right to allow it. Testing what should pass matters as much as testing what should block. A guard that over-blocks gets switched off.

There's no explicit `/private` case. The suite gets it for free on macOS, because `mktemp -d` returns a `/var/folders` path, so every run there exercises the alias. On Linux, nothing does.

### What it still doesn't cover

The guard checks file paths on edit tools. It doesn't parse shell commands for writes. Feed it these three `Bash` calls in a factory-enabled repo and it lets all of them through:

```text
echo X > .env
cp /tmp/x .env
sed -i '' s/a/b/ .env
```

A `Write` to the same `.env` is blocked. The header of `guard.sh` is upfront about this: it's "regex-based, misses exotic quoting; deny rules in settings are the second layer". The settings template does deny `Read(./.env)`, but that's about reading. Nothing in either layer stops a shell redirect from writing.

A few more limits:

- **Case-insensitive matching over-blocks on Linux,** where `.ENV` and `.env` are different files. I'd rather block a file I didn't need to than miss one I did.
- **The check runs before the tool does.** If something else creates a symlink between the check and the write, the guard has already said yes. I haven't tried to exploit that, and an agent would need a background process to do it.
- **It's string handling in POSIX sh.** That's on purpose: no runtime, runs anywhere `jq` does. But every path rule above is hand-written, and there are probably spellings I haven't thought of.

### What I'd take from it

If you're writing a guard like this, for Claude Code or anything else:

- **Canonicalize once, then run every check on that one path.** Two checks that each normalize their own way will eventually disagree.
- **Refuse what you can't resolve.** Refusing `..` cost the agent nothing and removed a whole class of cases.
- **Test spellings, not files.** The protected list barely changed. The test list grew with every new way to name the same thing.
- **Know which tools your guard actually covers.** Mine covers edit tools well and shell writes not at all.

Matching `.env*` took one line. Agreeing with the filesystem about what `.env` is took four commits.
