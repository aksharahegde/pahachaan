---
title: "The rules are code, not prompt"
description: In should-we-meet, a model proposes whether to book a client meeting and a small function decides. Every rule in it can only move the call toward caution, so nothing can promote a thread to Meet.
path: /blog/rules-are-code-not-prompt
published: 2027-01-18T12:00:00.000Z
category: ai
cover: /blog/rules-are-code-not-prompt.png
thumbnail: /blog/thumbnails/rules-are-code-not-prompt.png
---

<img src="/blog/rules-are-code-not-prompt.png" alt="The rules are code, not prompt: the model proposes a call and verdict() caps it on a caution ladder from Meet down to Drop">

Here's a thread. The champion writes, "Personally I love this. It solves the reconciliation mess we've been living with for two years." A minute later: "I've forwarded it to our CFO and cc'd them here." We reply that we're happy to find time this week. The CFO never answers.

Should we book a meeting? It feels like yes. Someone is excited and the person with the budget is on the thread. But nobody on the client side has asked for anything. No time, no attendee, no demo. The enthusiasm is ours.

That's the case [should-we-meet](https://github.com/aksharahegde/should-we-meet) is built for. You paste a thread and it makes one call: **Meet**, **Async**, **Wait** or **Drop**, with the evidence and one next step. Its tagline is the product rule: "A meeting is earned by client pull, not by our enthusiasm."

The interesting question wasn't how to get a model to read the thread. It was where that rule should live.

### Where a rule like that can live

The obvious place is the prompt. Write "never recommend a meeting unless the client asked for time, a person or a decision" and trust the model to follow it.

A rule in a prompt is a strong suggestion. It works most of the time, and when it doesn't, you can't point at the line that failed. You can't unit test it either. You can only run the model again and hope.

So should-we-meet splits the job. The model proposes a call and answers a set of evidence questions about the thread. Then `verdict()` in `server/utils/decide.ts` takes those answers and decides. The README puts it in one line: "The model proposes; `verdict()` decides."

The model still matters. It reads the thread, and the rules work entirely from what it reports. But the product's rules are ordinary TypeScript you can read, change and test.

### A caution ladder and one function

The four calls are ordered by how cautious they are:

```ts
/** Ascending caution: drop is the most cautious call, meet the least. */
const CAUTION: Decision[] = ['drop', 'wait', 'async', 'meet']
```

Every rule goes through one helper:

```ts
const cap = (max: Decision, reason: string) => {
  if (CAUTION.indexOf(decision) > CAUTION.indexOf(max)) {
    decision = max
    guardrails.push(reason)
  }
}
```

`cap('async', ...)` means "no higher than Async". If the current call is Meet, it drops to Async and the reason is recorded. If it's already Async, Wait or Drop, nothing happens. There's no `raise()`. No code path in `verdict()` moves a call up the ladder.

<img src="/blog/rules-are-code-not-prompt-ladder.svg" alt="A caution ladder with Meet at the top, then Async, Wait and Drop. The model's proposal enters at any rung. cap(max) can only move the call down to max, never up">

*The model's proposal can land on any rung. A rule can only push it down.*

### The rules, in order

`verdict()` reads the model's answers as probabilities between 0 and 1 and applies these rules one after another:

1. **No client message** (`client_replied` at or below 0.5): cap at Wait. Our own outreach is not interest.
2. **The door is closed** (`closed_door` above 0.7): cap at Drop. A clear no, another vendor chosen, or "please stop emailing".
3. **No pull** (proposed a time, brought a decider, or asked for something live, none above 0.6): cap at Async. Meet is earned by pull, not by warmth.
4. **They asked for a document**, with no pull: cap at Async.
5. **They've gone quiet** (`gone_quiet` above 0.7), with no pull: cap at Wait. Silence is not interest.
6. **The model isn't sure** (its confidence in the proposed call below 0.5): one step down, Meet to Async or Async to Wait.

<img src="/blog/rules-are-code-not-prompt-rules.svg" alt="Pipeline: the model's proposed call passes through six caps in order (no client message to Wait, closed door to Drop, no pull to Async, document only to Async, gone quiet to Wait, low confidence one step down) and comes out as the final call with the reasons that fired">

*Six caps in a row. Each can lower the call or leave it alone.*

Run the champion thread through it. Nobody on the client side proposed a time, brought someone in to attend or asked for anything live, so if the model had proposed Meet, rule 3 would cap it at Async, and a confident `gone_quiet` read would take it on to Wait. In the README's screenshot of this sample, it never gets that far. The call is Wait, and the rationale has no "We are not booking because..." clause, which `verdict()` adds whenever a cap fires. So the model proposed Wait on its own and every rule agreed. The 52% next to the call is the model's confidence in that proposal, which is why the screenshot labels it thin evidence.

That's the common case, and it's fine. The rules aren't there to overrule the model on every thread. They're there for the thread where it reads warmth as pull.

There's one rule that deliberately does nothing. If an invite is already on the calendar, that fact goes to the model as part of the state, but `verdict()` never reads it. The README says "the call may contradict the calendar". A meeting someone booked out of politeness is not pull.

### Why downgrade-only

The four calls don't cost the same when they're wrong. Booking a meeting the client didn't want spends everyone's time and teaches them that we push. Sending a note when they'd have taken a call costs a day. The product is built to make the cheap mistake.

Downgrade-only also changes what a bug looks like. If I get a threshold wrong, or a rule fires when it shouldn't, the worst case is a call that's too cautious. A wrong rule can't book a meeting. That's a property of the structure, not of any rule being right, and it's the main reason I'd keep the shape even if every rule changed.

And it makes the rules safe to add. A new rule can only ever lower the call, so it can't undo an existing guardrail.

### Where the plan and the code disagree

The repo has a `PLAN.md` from before the build, and it's worth comparing to what shipped. Two rules changed.

The plan said a quiet client with no pull should go to Drop, unless they'd named a date to come back, in which case Wait. The code just caps quiet threads at Wait. Silence alone never drops a thread.

The plan's document rule checked the pull-strength score. The code checks the same three pull signals as rule 3. Which leads to something I only noticed reading it again: with that change, rule 4 can never fire. If there's no pull, rule 3 has already capped the call at Async, so capping at Async again changes nothing and records no reason. The pricing-only test passes because of rule 3, not rule 4. It's harmless, since it can't do the wrong thing, but it's a rule that reads as doing work and doesn't.

### What it costs

- **It can't fix an under-call.** If the model says Async on a thread where the client offered two slots, the rules can't raise it to Meet. Downgrade-only means the model's proposal is a ceiling. The override buttons in the UI are the only way up.
- **Caps stack.** A Meet proposal with no pull and low confidence goes down twice, to Wait. That's intended, but it means one thread can be pushed further than any single rule suggests.
- **Only one reason is shown.** The rationale says "We are not booking because..." with the last guardrail that fired, not all of them.
- **The thresholds are hand-picked.** 0.5 for a reply, 0.6 for pull, 0.7 for everything else. They're checked against ten sample threads, not tuned on real data.

### Where it stands

should-we-meet is public at [aksharahegde/should-we-meet](https://github.com/aksharahegde/should-we-meet). It's a Nuxt 4 app with one page and no database, and there's no hosted version, so you need your own [TypeSafe AI](https://docs.typesafe.ai) key to run it. All of the rules above are in one function of about 70 lines, with a test file next to it that checks them against stubbed model answers.

The model gets a vote. It doesn't get the last word.
