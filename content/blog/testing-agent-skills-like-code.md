---
title: "Testing agent skills like code"
description: claude plugin eval runs a skill against test cases and compares it with a no-plugin baseline. /skill-doctor shows what each installed skill costs in context. A walkthrough of both, with a small suite you can copy.
path: /blog/testing-agent-skills-like-code
published: 2027-02-17T12:00:00.000Z
category: ai
cover: /blog/testing-agent-skills-like-code.png
thumbnail: /blog/thumbnails/testing-agent-skills-like-code.png
---

<img src="/blog/testing-agent-skills-like-code.png" alt="Testing agent skills like code: a skill run with and without the plugin, scored by graders, with the difference as the result">

The usual way to test a skill is to write it, try it once in the same session, see it fire, and move on. That proves very little. The [skills docs](https://code.claude.com/docs/en/skills#evaluate-and-iterate-on-a-skill) say why: "Seeing a skill trigger tells you Claude found it, not that it did what you intended." They also warn that leftover context from writing the skill "will mask gaps in the written instructions".

There's a second problem nobody tests for. Every skill you install sits in a listing that loads into context "on every turn, whether or not Claude ever uses it". A skill that never fires still costs something.

Claude Code shipped a tool for each problem in September. [`claude plugin eval`](https://code.claude.com/docs/en/plugin-evals) (Week 37, v2.1.269 or later) scores a plugin against test cases and against a run without it. `/skill-doctor` (Week 36, v2.1.252 or later) shows what each skill costs and how often it's used. This post walks through both. I haven't published results from running them, so the steps are written for you to run against your own plugin.

### What an eval run is

For each case, Claude Code starts "a fresh, isolated non-interactive session with only your plugin loaded", sends the case's prompt, and lets Claude work until it finishes or hits a limit. Then graders check the reply, the transcript or the files Claude made.

Three details make it more than a script that calls `claude -p`:

- **Each case runs three times by default.** "One run of a non-deterministic agent tells you little." A run's score is the fraction of graders that passed, and the case's score is the mean across runs.
- **There's a baseline.** The same case runs again with no plugin loaded. You get a `WITH` score, a `W/OUT` score, and `Δ`, the difference. "If a case scores 1.0 both with and without the plugin, the plugin isn't what made it pass."
- **The agent can't see the test.** "A run can't read the eval directory, so Claude can't see the case's prompt, its graders, or sibling cases."

<img src="/blog/testing-agent-skills-like-code-arms.svg" alt="One eval case runs in two arms. The with-arm runs the prompt three times with the plugin loaded, the without-arm runs it three times with no plugin. Graders score each run. The case reports WITH, W/OUT and the delta between them. Graders that can only pass with the plugin, such as checking that the skill was invoked, are reported but excluded from the score in both arms">

*One case, two arms. The delta is what the plugin added. A "skill was invoked" check is shown but not scored, since it can't pass without the plugin.*

### A small suite for one skill

Say your plugin has a skill called `adr` that writes Architecture Decision Records with Context, Decision and Consequences sections. Two cases cover the basics: one where it should fire, and one where it shouldn't.

The fastest start is `claude plugin eval init`, which asks what a good result looks like, proposes cases and graders, tries them once, and writes the files. Here's what a hand-written version looks like, following the layout in the docs:

```text
my-plugin/
├── .claude-plugin/plugin.json
├── skills/adr/SKILL.md
└── evals/
    ├── writes-an-adr/
    │   ├── prompt.md
    │   └── graders/
    │       ├── file-made.md
    │       ├── has-sections.md
    │       └── skill-fired.md
    └── ignores-unrelated/
        ├── prompt.md
        └── graders/
            └── skill-silent.md
```

The positive case's `prompt.md` is phrased the way a person would ask, without naming the skill:

```markdown
---
max_turns: 10
allowed_tools: [Read, Glob, Grep, Skill, Write]
---

We decided to use SQLite instead of Postgres for the CLI's local cache because it needs no server. Record that decision in docs/adr/0001-use-sqlite.md.
```

Then three graders. Each is a markdown file whose frontmatter sets its type:

```markdown
---
type: file_exists
path: docs/adr/*.md
---
```

```markdown
---
type: regex
target: { source: file, path: docs/adr/0001-use-sqlite.md }
pattern: "## Context[\\s\\S]*## Decision[\\s\\S]*## Consequences"
---
```

```markdown
---
type: tool_used
tool: Skill
input_match: '"skill"\s*:\s*"(?:[\w-]+:)?adr"'
---
```

The negative case asks something unrelated, like "What's the difference between a UUID v4 and v7?", and has one grader that requires the skill to stay quiet:

```markdown
---
type: tool_used
tool: Skill
input_match: '"skill"\s*:\s*"(?:[\w-]+:)?adr"'
min: 0
max: 0
arm: both
---
```

The `arm: both` matters. By default, a `tool_used` grader on `Skill` is left out of the score in both arms, because it "can never pass without the plugin" and would inflate `Δ`. The docs suggest `arm: both` for exactly this "must not invoke the skill" check.

Notice none of these graders call a model. The docs recommend grading long output with a `regex` over the file, since it "checks the whole file the same way every time", and keeping `llm` graders for short outputs with concrete PASS and FAIL rubrics.

### Running it and reading Δ

Runs never stop to ask for permission. Any tool that needs a grant you didn't give, including `Write`, is removed from the session, so this suite needs one flag:

```bash
claude plugin eval . --allow-tools Write
```

You get a table per case with `WITH`, `W/OUT`, `Δ`, the run count and a list-price cost estimate, plus an HTML report with each grader's verdict for every run.

The docs name the most common first finding: "a `Δ` near zero with the case's `tool_used: Skill` grader failing, which means Claude isn't choosing your skill on natural phrasing." The fix is the skill's `description`, not its body. To iterate on one case cheaply, run one arm once, and confirm at the default three runs before trusting the change:

```bash
claude plugin eval . --case writes-an-adr --runs 1 --ablation none --allow-tools Write
```

### What it costs

Every run is a real model call on your account. The docs give the formula: roughly cases × runs agent runs with the plugin, the same again for the baseline, "plus three short judge calls per `llm` or `baseline` grader per run". The suite above is two cases at three runs, so twelve agent runs, and no judge calls because there are no `llm` graders.

For CI, the docs' recipe pins both models "so a model rollout isn't mistaken for a plugin regression", skips the trust prompt, keeps the report local and sets a cost ceiling:

```bash
claude plugin eval . \
  --trust-plugin \
  --json results.json \
  --threshold 0.8 \
  --model claude-sonnet-5 \
  --judge-model claude-haiku-4-5 \
  --no-publish \
  --max-cost-usd 20 \
  --allow-tools Write
```

Exit code 0 means every case met the threshold. 1 means a case fell short or something failed to load. 2 means a partial run, for example the cost ceiling was hit. `Δ` is reported but "never changes the exit code", so a plugin that adds nothing still passes if Claude does fine without it. That's worth knowing before you treat a green build as proof the skill earns its place.

### The other half: the context bill

Evals tell you whether a skill works. `/skill-doctor` tells you whether you're paying for skills you don't use.

Claude Code loads a listing of skill names and descriptions so Claude knows what's available. The budget for that listing "scales at 1% of the model's context window", and when it overflows, Claude Code drops descriptions "starting with the skills you invoke least". So installing more skills can quietly strip the keywords from the ones you rarely use, and then they stop triggering. An eval would catch that as a failing `Skill` grader. `/skill-doctor` shows you the cause.

<img src="/blog/testing-agent-skills-like-code-loop.svg" alt="A loop for maintaining skills: run /skill-doctor to see each skill's context cost and usage, turn off unused skills starting with the most expensive, run claude plugin eval on the skills you keep, and gate changes in CI on the eval score, then repeat when you add skills">

*Prune first, then test what's left.*

In an interactive session, `/skill-doctor` opens the Stats tab of the `/plugin` manager. With `-p` it prints text. The report "flags skills in the listing that have never been invoked and says where to turn them off", and lists plugins you haven't used recently. The docs' advice is to start with the unused skills that cost the most. Bundled and enterprise skills aren't covered.

For the total, `/doctor` gives "an estimate of the listing's context cost and its biggest contributors", and the Skills row in `/context` shows the listing's size after the budget is applied.

### What evals won't tell you

A few limits from the docs that change how far I'd trust a score:

- **Your setup isn't there.** Runs don't load your user settings, `CLAUDE.md` files, other plugins or memory. A skill that leans on your personal config will score differently in an eval than in your sessions. That's mostly a feature, but it's a difference.
- **Judges are noisy.** An `llm` grader can vary between runs, "more the longer the text it has to read". The docs even suggest suspecting the judge first when `Δ` is negative but the skill fired.
- **No custom-code graders.** You get regex, tool checks, file checks and model judges. Anything more needs the prompt to write a result file you can grade.
- **The Artifact tool is off**, so a skill that publishes one is graded only on what it makes before that step.

Tests for skills look a lot like tests for code. The difference is that the test runner bills you.
