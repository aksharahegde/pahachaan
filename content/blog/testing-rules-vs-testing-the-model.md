---
title: "Testing the rules is not testing the model"
description: should-we-meet has a unit suite that runs with no network and no API key, and a live bench that runs ten sample threads through the real model. They answer different questions, and neither answers both.
path: /blog/testing-rules-vs-testing-the-model
published: 2026-09-23T12:00:00.000Z
category: ai
cover: /blog/testing-rules-vs-testing-the-model.png
thumbnail: /blog/thumbnails/testing-rules-vs-testing-the-model.png
---

<img src="/blog/testing-rules-vs-testing-the-model.png" alt="Testing the rules is not testing the model: a stubbed unit suite with no network next to a live bench over ten sample threads">

`npm test` in [should-we-meet](https://github.com/aksharahegde/should-we-meet) passes with no network, no API key and no model. That's the point of it. It's also exactly why it can't tell you the product works.

should-we-meet reads a pasted sales thread and makes one call: **Meet**, **Async**, **Wait** or **Drop**. A model, [Jev](https://docs.typesafe.ai), answers eleven typed questions about the thread. Then a plain function, `verdict()`, turns those answers into the call, applying rules that can only move it toward caution. I've written about [those rules](/blog/rules-are-code-not-prompt) and about [why the model writes no prose](/blog/when-a-non-generative-model-fits). This post is about how the repo checks either of them.

### Two things that can break

There are two separate ways for should-we-meet to make a wrong call.

The first is the rules. Someone changes a threshold, reorders the caps, or adds a rule that fires when it shouldn't. Given the same model answers, `verdict()` now returns a different call.

The second is the read. The rules are fine, but the model answers a question wrong. It says the client brought in a decider when they only cc'd someone, or that the thread went quiet when it didn't. That can happen because a rubric's wording changed, or because the model behind the API changed.

These need different tests, because one is deterministic code and the other is a model you reach over the network. The repo has one tool for each.

<img src="/blog/testing-rules-vs-testing-the-model-loops.svg" alt="Two loops. npm test feeds hand-written stub answers into verdict() and checks the call: no network, deterministic, catches rule changes. npm run bench sends ten sample threads through the dev server to Jev and back through verdict(), and compares the call with an expected label: live, costs requests, catches rubric drift">

*The unit suite skips the model entirely. The bench goes through it.*

### The unit suite: stubbed answers

The test runner is Node's own:

```json
"test": "node --test --experimental-strip-types server/utils/*.test.ts"
```

No test framework, no build step. Node strips the TypeScript types and runs the files. The whole run, 29 tests across both files, finishes in well under a second, because nothing in it waits on a network.

The `verdict()` tests live in `server/utils/decide.test.ts`, which has 18 of them (the glob also picks up 11 for the second demo page's matcher). They never call the model. A small helper builds a fake answer set:

```ts
/** A neutral answer set: client replied, nothing else fired. Override per case. */
function answers(decision: Decision, over: Record<string, number> = {}, confidence = 0.9, line = 'none'): Answers {
```

Every case starts from a client who replied and nothing else, then overrides a few signals. "Client offered two time slots" is `call('meet', { proposed_or_accepted_time: 0.95 })`, expected `'meet'`. "Please stop emailing" is `call('async', { closed_door: 0.95 })`, expected `'drop'`.

The first ten tests are the edge-case table from the product spec, one test per row. The README says it directly: "The spec's edge-case table *is* the suite." The rest check things the table doesn't cover:

- a guardrail never promotes a call: a Drop with strong pull signals stays Drop
- low confidence steps down once, Meet to Async and Async to Wait
- silence with real pull still books
- the rationale quotes the client's line and says when there's no client message
- signals come back sorted, and a "No" reports how sure the model is of the no
- a signal at 0.56 shows up in the table but stays out of the sentence
- three fired signals read as a list, not a chain of "and"s

That last group is easy to skip and worth having. The rationale is built from templates, so a broken join or a wrong threshold shows up as a sentence that claims something the evidence doesn't support.

### What the unit suite can't see

All of that is about what `verdict()` does with answers it's handed. None of it says whether those answers are right.

If someone rewrites the `brought_a_decider` rubric and the model starts counting a cc'd CFO as a decider, every unit test still passes. The stubs say 0.9 because the test says 0.9. The README is blunt about it: `npm test` "stubs Jev's answers, so it cannot tell you whether a rubric still reads a thread correctly."

Reading the suite again, I also found a gap in what it does cover. The rule that caps quiet threads at Wait (`gone_quiet` above 0.7 with no pull) is never shown lowering a call. The tests that set `gone_quiet` high either start at Wait already or have real pull, so the cap never has anything to do. And as I noted in the rules post, the document-only rule can't fire at all, because the no-pull rule always gets there first. The suite proves those rules don't misfire. It doesn't prove the quiet rule works.

<img src="/blog/testing-rules-vs-testing-the-model-coverage.svg" alt="Table of the six rules in verdict() and whether a unit test shows each one lowering a call: no client message yes, closed door yes, no pull yes, document only never because rule 3 gets there first, gone quiet not shown because it is only tested not firing, low confidence yes">

*Four of the six rules are shown lowering a call. One can't, and one never gets the chance.*

### The bench: ten threads, live

`scripts/bench.ts` is the other half. You start the dev server with your own API key, then run `npm run bench` in another shell. It posts each of the ten sample threads in `app/samples.ts` to `/api/decide`, the same endpoint the UI uses, so it goes through the real model and the real rules.

Each sample has an expected label written for a person, like `'Meet: a time on the table and a decider brought in'` or `'Async or Wait: rule 3, a cc is not an attendee'`. The bench counts a call as matching if the label starts with it, or contains it after a space, so "Async or Wait" accepts either. For each sample it prints the call, the time spent in the model, the expected label, and four signals worth watching: `gone_quiet`, `deferred_with_a_date`, `brought_a_decider` and `asked_to_walk_through_live`. Then it prints how many matched and exits non-zero if any didn't.

That exit code matters more than the printout. It turns "run this after touching any rubric", which is the README's instruction, into something a script can enforce.

### The known soft spot

The README names the weakest signal itself:

> `gone_quiet` is still soft on short threads, landing around 55-70% on the correct side rather than decisively.

The sample threads make it easy to see why. Their timestamps are a weekday and a time, like `Fri 13:10` or `Mon 09:00`, with no dates. The question tells the model to judge silence "only from the timestamps in the thread, the note, and `today`". Only one sample has a note, "it's been 3 weeks". For the others, a gap has to be inferred from day names.

The design keeps that softness contained. A `gone_quiet` read between 0.55 and 0.7 sits under both bars: it isn't stated in the rationale, and it doesn't trigger the cap, which also needs more than 0.7. It shows up in the table as evidence and nowhere else. The README expects real threads with real timestamps to firm it up. Until those exist, nothing in the repo shows it.

### What's missing

- **The bench isn't in CI.** There's no workflow in the repo. It needs a running dev server, an API key, and spends real requests, so it runs when someone remembers to.
- **A failed request crashes it.** If the server returns an error, the script throws on the missing `signals` field instead of reporting that sample. It still exits non-zero, but you lose the rest of the run.
- **Ten samples is not accuracy.** The bench catches a rubric drifting on cases someone already thought of. It says nothing about threads that look like none of them.
- **The plan wanted a live smoke test.** `PLAN.md` described about ten asserts plus "one extra live smoke test behind `TYPESAFE_API_KEY`". What shipped is 18 unit tests and a separate bench script. That split is better, I think, because it keeps `npm test` free of network and keys entirely.

If I added one thing, it would be a unit test where `gone_quiet` alone takes a Meet down to Wait. It's the rule that leans on the softest signal, and right now it's the one the suite never sees work.

Passing tests say the rules are consistent. Only the bench can say they're being fed the right answers.
