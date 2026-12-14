---
title: "Redacting secrets you can only guess at"
description: lci masks your .secrets values in every log it serves, but act is the one that parsed that file, not lci. So lci collects every plausible reading of each value and redacts them all. Here's why, and where it still falls short.
path: /blog/redacting-secrets-you-can-only-guess
published: 2026-12-12T12:00:00.000Z
category: engineering
cover: /blog/redacting-secrets-you-can-only-guess.png
thumbnail: /blog/thumbnails/redacting-secrets-you-can-only-guess.png
---

<img src="/blog/redacting-secrets-you-can-only-guess.png" alt="Redacting guessed secrets: one line in a .secrets file turned into every string it might mean">

[lci](https://github.com/aksharahegde/local-act-ci) runs GitHub Actions workflows locally through act and keeps every run's log. Those logs get served in three places: the dashboard, `lci logs`, and the MCP tools that hand a failing step to a coding agent. If your workflow uses secrets, you give them to act in a `.secrets` file, and lci masks those values with `***` before any log leaves it.

That sounds simple until you ask what "those values" are. act reads `.secrets` in dotenv format, with a Go library: `cmd/root.go` calls `godotenv.Read` from [joho/godotenv](https://github.com/joho/godotenv). lci is a stdlib-only Python tool. It can't call act's parser, and act doesn't report which strings it loaded. So lci has to read the same file itself and work out what act probably saw.

The comment above that code in `redact.py` is the whole design in one sentence:

```python
# act's dotenv parsing differs in edge cases (comments, escapes, multi-line values), so every
# plausible reading of a value is collected: redacting a few extra strings is harmless, missing one leaks it.
```

### Two parsers, one file

Dotenv isn't a standard. It's a family of conventions that agree on `KEY=value` and drift apart everywhere else. Here are lines from lci's own test suite that two reasonable parsers could read differently:

```text
MULTI=a #b # c
D="quoted # hash" # trailing
ESC="ab\"cd1234"
NL="abcd\nefgh"
B: yaml-value
PEM="-----BEGIN KEY-----
line-one-AAAA
-----END KEY-----"
```

Is `MULTI` the string `a #b # c`, or `a #b`, or `a`? It depends on whether a parser treats ` #` as the start of a comment, and whether it stops at the first one or the last. Is `NL` eight characters with a literal backslash, or two lines? Does `ESC` contain a backslash or not? Does a parser accept `KEY: value` at all?

If lci guesses one reading and act used another, the mask silently doesn't apply. Nothing errors. The secret just shows up in the dashboard.

### Collect every reading

So lci doesn't pick. For each assignment it collects a set of candidates:

- **Unquoted values:** the whole value, plus the value cut at every whitespace-then-`#`. For `MULTI=a #b # c`, that's `a #b # c`, `a #b` and `a`.
- **Quoted values:** the text up to the closing quote, honouring backslash-escaped quotes inside double quotes. If the quote doesn't close on that line, it keeps reading, up to 200 more lines, so a PEM key comes out whole.
- **Double-quoted values** also get an unescaped reading, so `abcd\nefgh` yields both the literal form and the two-line form.
- **Every multi-line reading** is also split into its lines, each one stripped, so a step that prints one line of a key still gets that line masked.

The parser also accepts `export KEY=value` and `KEY: value`, skips comment lines, and ignores lines that aren't assignments.

<img src="/blog/redacting-secrets-you-can-only-guess-candidates.svg" alt="Three .secrets lines and the candidate strings each produces: MULTI produces three cut points, ESC produces raw and unescaped forms, and a multi-line PEM produces the whole value plus each line">

*One line in, several strings out. Any of them appearing in a log gets masked.*

Then two filters. Candidates shorter than four characters are dropped, and the rest are sorted longest first. Redaction is plain `str.replace` in that order, so `abcd1234` is masked as a unit before `abcd` gets a chance to leave `***1234` behind.

### Why extra masks are cheap, and where they aren't

The argument for over-collecting is an asymmetry. A string masked that didn't need to be costs you a `***` in a log you're reading locally. A string not masked that should have been is a credential on screen, in a screenshot, or in an agent's context window.

That doesn't make extras free. Look at what the PEM example produces: `-----BEGIN KEY-----` is one of the candidates. Any log line containing that header gets it masked, whether or not it has anything to do with your secret. A value cut at a comment marker can produce a common short phrase. Over-masking can make a log harder to read, and in a debugging tool that's a real cost. lci pays it on purpose.

The four-character floor is the other side of the trade. Without it, a secret like `on` or `1` would replace every occurrence of that string in your logs. With it, short secret values are never masked at all. The docs say so plainly: values of four characters or longer. If your secret is three characters, lci won't hide it, and it probably shouldn't be your secret.

### Reading the file like hostile input

`.secrets` lives in the repository directory, and lci reads it from whatever repo a run came from. That means it reads it the way it would read anything a repository controls:

```python
fd = os.open(path, os.O_RDONLY | os.O_NONBLOCK | os.O_NOCTTY)
if not stat.S_ISREG(os.fstat(fd).st_mode):
    return None
```

It opens without blocking and checks that the thing it opened is a regular file. A `.secrets` that's a symlink to `/dev/zero` or a named pipe returns nothing instead of hanging or filling memory. There are tests for both. A symlink to a real file is followed, because that's a reasonable way to share one secrets file across checkouts. Reads stop at 1 MB.

Only `.secrets` is read. A test patches `os.open` and asserts that `.env` and `.vars` sitting next to it are never opened. And lci passes `--env-file /dev/null` to act unless you give one explicitly, so `.env` never gets loaded by accident.

### Secrets on the command line

The other way to give act a secret is inline: `lci run -s TOKEN=value`. Here there's no guessing about the value, but there's guessing about the flag. act accepts `-s NAME=value`, `--secret NAME=value`, `--secret=NAME=value`, `-sNAME=value`, and combined short flags like `-vs NAME=value`. lci records the command of every run so it can show it and re-run it, which means every one of those forms has to be recognised before the arguments reach SQLite.

`mask_secret_args` walks the argument list and rewrites each value to `***`, splitting on the first `=` only, so `TOKEN=a=b` becomes `TOKEN=***`. act still receives the real arguments. Only the stored copy changes. Bare `-s NAME`, where act reads the value from your environment, is left alone because there's no value in it. A schema migration masked history recorded before the fix.

That creates one new problem: a stored `NAME=***` can't be replayed, because act would receive the literal string `***`. So the dashboard's rerun button returns a 409 for those runs, with a message telling you to move the value into `.secrets` or re-run from a terminal.

### Where redaction doesn't reach

All of this happens when logs are served. A few things follow from that, and I'd rather list them than have someone discover them.

- **Log files on disk are raw.** lci doesn't rewrite them. act masks the secrets it knows about as it prints, and anything it missed is in the file. The data directory is `0700`, the files are `0600`, and lci refuses a data directory owned by another user.
- **Redaction uses today's `.secrets`.** Values are read at serve time and never stored. That's good for not keeping a second copy of your secrets, but it means that if you rotate a value and remove the old one from `.secrets`, old logs that printed the old value are no longer masked. `lci clear` and `log_retention_days` are the remedy.
- **Transformed values get through.** If a step prints your token base64-encoded, URL-encoded or split across two lines of output, none of the candidates match.
- **An unclosed quote swallows the lines after it, in lci's parser.** Feed `_secret_candidates` a file with `A="unclosed` on one line and `B=late-value-1234` on the next, and you get `unclosed`, the two lines joined, and the whole line `B=late-value-1234`, but not `late-value-1234` by itself. A log that printed just that value wouldn't be masked. In practice act shouldn't get that far: on act's main branch, `readEnvsEx` in `cmd/root.go` calls `godotenv.Read` and exits with `log.Fatalf` on any parse error, and godotenv v1.5.1 returns an "unterminated quoted value" error. So the secret never reaches a run. I've read that in the source, not run it against the act 0.2.99 that lci pins.

<img src="/blog/redacting-secrets-you-can-only-guess-layers.svg" alt="Where secrets are masked: act masks known values as it prints, inline -s values are masked before SQLite, and .secrets candidates are masked when the dashboard, lci logs or MCP serve a log; the raw log file on disk is not rewritten">

*Three layers, and the one place none of them touch.*

None of this makes the redaction exact. It can't be, because the only parser that knows the right answer is in another process, in another language, and doesn't share. What it can do is be wrong in the cheap direction.

Masking a string you didn't need to costs you `***`. Missing one costs you the secret.
