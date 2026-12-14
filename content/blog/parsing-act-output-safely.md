---
title: "Parsing a log stream you don't control"
description: lci works out which job and step failed by reading act's output, and that output includes whatever your workflow prints. Here's how the parser keeps step output from faking a pass, and why long lines never reach the regexes.
path: /blog/parsing-act-output-safely
published: 2026-12-12T12:00:00.000Z
category: engineering
cover: /blog/parsing-act-output-safely.png
thumbnail: /blog/thumbnails/parsing-act-output-safely.png
---

<img src="/blog/parsing-act-output-safely.png" alt="Parsing act output: status lines and step output share one stream, and the parser has to tell them apart">

[lci](https://github.com/aksharahegde/local-act-ci) runs your GitHub Actions workflows locally through [act](https://github.com/nektos/act) and records each run: which jobs ran, which steps passed, which one broke. It gets all of that from one place, act's terminal output. There's no event API. A parser reads the stream line by line and turns it into job and step records in SQLite.

The awkward part is that act's output isn't only act's. Every line your workflow steps print goes into the same stream. A test runner, a progress bar, a `curl` that dumps a binary file to stdout. The parser has to pull act's status lines out of a stream where anything else can show up, at any length, in any shape.

I wrote about [what lci does](/blog/i-got-tired-of-fix-ci-commits-so-i-built-lci) when I released it. This post is about `parser.py`, the 205 lines that decide what the dashboard and the agent tools say failed.

### What the parser looks for

act prefixes every line with the job it belongs to, and marks its own status lines with an emoji. A failing run looks like this (from the test fixtures):

```text
[CI/test] ⭐ Run Main actions/checkout@v4
[CI/test]   ✅  Success - Main actions/checkout@v4 [1.1s]
[CI/test] ⭐ Run Main npm test
[CI/test]   | FAIL src/app.test.js
[CI/test]   | Tests: 1 failed, 2 passed
[CI/test]   ❌  Failure - Main npm test [2.5s]
[CI/test] 🏁  Job failed
```

Three shapes matter: `⭐ Run` starts a step, `Success`/`Failure`/`Skipped`/`Cancelled` ends one, and `🏁 Job succeeded` or `🏁 Job failed` ends the job. Step output gets a `|` after the prefix. The step-end regex starts with `[^\w\s|]+`, a run of symbols that can't include a pipe, so a test that prints "✅ Success" inside its own output doesn't match.

Each step start also records its byte offset in the log file, which is how `lci logs --step` and the MCP `get_failing_step` tool slice out one step later without reparsing anything.

### A carriage return is a line break

Progress output is the first complication. Docker pulls and `git clone` redraw their progress with `\r`, not `\n`, so a whole pull can arrive as one physical line:

```text
[CI/test]   | Downloading 45%\r[CI/test]   | Downloading 100%\r[CI/test]   | Pull complete
```

Status lines can land in the same physical line too. In the `cr_progress` fixture, a step's `✅ Success` line follows a `\r` directly, with no newline before it. Unless `\r` counts as a line break, the parser misses that step. So `feed()` splits on both bytes.

That fix is also the attack. If `\r` starts a new line, a step can print a carriage return followed by something that looks exactly like an act status line:

```text
[CI/build]   | output\r[CI/build] 🏁  Job succeeded
```

After the split, the second half has the right prefix, the right emoji and no pipe. It is, as far as any regex can tell, act saying the job passed. There's a test for exactly this in `tests/test_parser.py`.

### Failure is sticky

The CHANGELOG for 0.1.0 describes the first fix as taking the last job result line, so a forged success early in a step gets overwritten by the real `Job failed` that act prints at the end. A second review pass tightened it, because "last wins" cuts both ways. Jobs run in parallel and share the stream, so after a job's real `Job failed`, output from another job could print a forged success for it. The rule in the code now is one-directional:

```python
if (m := _JOB_END.match(content)) is not None:
    # Step output can fake job result lines: a later real one may correct a faked success,
    # but nothing turns a recorded failure back into success.
    status = "success" if m.group(1) == "succeeded" else "failure"
    if not job.finished or status == "failure":
        self._finish_job(job, status, end, events)
```

A forged success can be corrected. A recorded failure can't be undone by anything that comes after it.

There's a second layer under that one. The parser only decides job and step status. The run's own status comes from act's exit code, in `store.finish_run`, and never looks at parsed lines at all. Output can make the dashboard draw the wrong job in red. It can't make a failed run show as passed.

<img src="/blog/parsing-act-output-safely-verdict.svg" alt="Two layers of verdict: act's exit code sets the run status directly, while parsed status lines set job and step status, where a failure is sticky and a forged success can be overwritten">

*Where each status comes from. The exit code doesn't pass through the parser, so nothing a step prints can reach the run verdict.*

### Long lines never reach the regex

The second class of problem is size. A step can print a single line that's megabytes long, like a minified bundle, a base64 blob or a JSON dump with no newlines. Every line the parser sees goes through a few regexes, and one of them backtracks badly.

The step-end pattern has a lazy name group followed by an optional `[duration]` suffix:

```python
_STEP_END = re.compile(r"^[^\w\s|]+\s+(Success|Failure|Skipped|Cancelled)\s+-\s+(.+?)(?:\s+\[([^\]]+)\])?\s*$")
```

Feed it a long run of whitespace that isn't followed by a duration and the engine retries the `\s+` at every position. You can see it with nothing but Python:

```python
import re, time

pattern = re.compile(r"^[^\w\s|]+\s+(Success|Failure|Skipped|Cancelled)\s+-\s+(.+?)(?:\s+\[([^\]]+)\])?\s*$")
for n in (2_000, 8_000, 32_000):
    line = "✅ Success - a" + " " * n + "x"
    started = time.perf_counter()
    pattern.match(line)
    print(n, round(time.perf_counter() - started, 3))
```

Quadruple the spaces and the time goes up roughly sixteen-fold. That's quadratic, and it runs inside the recorder, which sits between act and your terminal.

The fix doesn't touch the regex. It just never shows it a long line:

```python
# act status lines are short; longer lines are step output and skip the regexes (no quadratic matching).
MAX_STATUS_LINE = 2048
```

`_handle_line` checks the raw byte length first (anything over four times the cap is dropped before decoding, since a UTF-8 character is at most four bytes), then strips ANSI codes and checks the decoded length. act's own status lines are a step name and a few symbols. Nothing real comes close to 2,048 characters.

### Don't rescan, don't buffer forever

Long lines are a problem before they're even complete. act's output arrives in chunks of up to 64 KB, and a line isn't handled until its terminator shows up. Two things can go wrong while waiting.

The first is rescanning. If the parser searched the whole buffer for a newline on every chunk, a long unterminated line fed in small pieces would be scanned again and again. `feed()` keeps a `_scanned` index and only looks at bytes it hasn't seen. There's a test that feeds 4,000 chunks of 512 bytes with no newline and asserts it finishes in under two seconds.

The second is memory. A line that never ends would grow the buffer without limit. Past one megabyte, the parser gives up on it:

```python
# An unterminated line longer than this is output, not a status line: drop it instead of buffering forever.
MAX_BUFFERED_LINE = 1024 * 1024
```

It still advances its byte counter by the dropped length, so step offsets in the log file stay correct. Only the parser forgets the line. The log file and your terminal get every byte.

<img src="/blog/parsing-act-output-safely-buffer.svg" alt="How a chunk is handled: new bytes are scanned for CR or LF, complete lines over 2048 characters skip the regexes, and an unterminated buffer over 1 MiB is dropped while the offset counter advances">

*One chunk through `feed()`. Each guard throws away work, never bytes in the log.*

### The recorder can't break the run

All of this sits on the path between act and you, so the rule in the recorder is that recording errors never change act's output or exit code. If writing the log or applying events to SQLite raises, the session marks itself unhealthy, prints one warning and stops recording. act keeps running, its output keeps reaching your terminal, and `lci run` exits with act's code.

The parser is built to the same idea. Lines without a `[job]` prefix are ignored. A step end with no matching start creates the step instead of failing. Jobs that never print a result line are closed with the run's outcome when act exits.

### What it still doesn't stop

The sticky-failure rule only protects in one direction, and that's deliberate. A step can still print a forged `Job failed` or a forged `❌ Failure` line and make a passing job look broken in the dashboard. It can print forged `⭐ Run` lines and add phantom steps. That trade is deliberate: a false alarm is an acceptable cost, a false pass isn't, and the run verdict is right either way.

The parser also depends on act's output format, emoji and all. That's why lci pins act (0.2.99 in this release). The unit tests replay fixture logs through a fake act, so they only know the format the fixtures were written in. The end-to-end tests that run real act in Docker are what would catch a format change, and they run on pull requests, not on every push.

One thing I noticed while writing this: the repo's long-line test uses `"a " * 40_000`, alternating letters and spaces. That isn't the pathological input for this regex, so the test proves the cap is in place but its timing assertion would pass without it. A long run of plain spaces would make it a real regression test.

The stream belongs to whatever your workflow runs. The parser only gets to decide what it believes.
