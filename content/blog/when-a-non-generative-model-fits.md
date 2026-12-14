---
title: "When a model that can't write prose is the better fit"
description: should-we-meet explains every call in a sentence, and the model behind it can't write sentences. Eleven typed questions in one request, a templated rationale, and a 0.7 bar before anything is stated as fact.
path: /blog/when-a-non-generative-model-fits
published: 2026-09-22T12:00:00.000Z
category: ai
cover: /blog/when-a-non-generative-model-fits.png
thumbnail: /blog/thumbnails/when-a-non-generative-model-fits.png
---

<img src="/blog/when-a-non-generative-model-fits.png" alt="A model that can't write prose: eleven typed questions in one request, answers as probabilities, and a rationale built from a template">

The most visible output of [should-we-meet](https://github.com/aksharahegde/should-we-meet) is a sentence. You paste a sales thread, it says **Meet**, **Async**, **Wait** or **Drop**, and underneath it explains why: *They said: "I've forwarded it to our CFO and cc'd them here. They'll have thoughts". They have gone quiet since their last useful reply.*

The model behind it can't write that sentence. It can't write any sentence. That's the reason I used it.

### What the model returns

The model is [Jev](https://docs.typesafe.ai), from TypeSafe AI. Its docs describe it as a model that "evaluates typed questions against a state and returns structured results directly", with "no text generation, no parsing". You send a state object and a set of questions, and each question comes back as a typed answer:

- a **Choice** picks one option from a list, with probabilities and a confidence
- a **Score** places the state on a rubric, with probabilities and a confidence
- a **Noul** answers whether a statement is true, as a number from 0 to 1

The repo's `PLAN.md` starts with this under the heading "The one constraint that shapes everything". If the model can't write, every part of the output that looks like writing has to come from somewhere else.

### Eleven questions, one request

Each read is one call. The state carries the numbered thread lines, today's date, and a few optional fields: who we are, what we were going to ask for, a free-text note, and whether an invite is already on the calendar. The questions are:

- one **Choice** over `meet / async / wait / drop`, which proposes the call
- one **Score** for how hard the client is pulling, on a four-level rubric from "no client voice" to "explicit pull"
- eight **Nouls** for the evidence: did the client reply at all, propose a time, bring in a decider, ask for something live, ask only for a document, close the door, defer to a date, or go quiet
- one **Choice** over the thread's own line numbers, which picks the line worth quoting

<img src="/blog/when-a-non-generative-model-fits-flow.svg" alt="One request: a state with numbered thread lines goes to Jev with eleven questions (one decision choice, one pull score, eight evidence nouls, one line choice). Typed answers come back and code builds the call, a templated rationale, the quoted line, the signals table and a confidence word">

*One request in, typed answers out. Everything a person reads is assembled by code.*

The rubric text lives in the questions themselves. A Noul is a question plus a description of what true and false mean. `brought_a_decider`, for example, counts as true only when someone is "asked to decide or attend", and false for "a person merely cc'd, forwarded to, or mentioned in passing". That one distinction is what separates the champion thread above from a real Meet.

### Quoting the client without letting the model write

A rationale that quotes the client is far more convincing than one that paraphrases them. But a model that can write can also misquote.

So the server splits the pasted thread into trimmed, non-empty lines, keeps the last 120, and numbers them `L1`, `L2` and so on. Those IDs become the options of a Choice question, plus a `none` option for "the client wrote nothing here". The model can only answer with a key. The server looks the key up and quotes that line verbatim.

The 120-line limit has a comment above it: a Choice allows 255 options, so 120 lines leaves headroom. A quote can't be invented, because there's no way for the model to return text that isn't already in the paste.

### The rationale is a template

Once the answers are back, `verdict()` builds the explanation from three pieces:

1. the quoted line, as *They said: "..."*
2. every evidence signal above 0.7, each mapped to a fixed fragment ("they put a time on the table", "they have gone quiet since their last useful reply") and joined as a list
3. if a rule lowered the call, *We are not booking because...* and the reason

The README puts the result plainly: "Nothing in the explanation is generated: every clause traces to a signal that fired and to a line the client actually wrote." If a sentence says the client went quiet, you can find the signal that said so in the table right below it, with its certainty.

<img src="/blog/when-a-non-generative-model-fits-screenshot.jpg" alt="should-we-meet reading the champion-excited, buyer-silent sample: the call is Wait, labelled thin evidence at 52% confidence, with a quoted client line, a one-line next step, and a key signals table showing each question, a yes or no, and its certainty">

*The champion sample. The quote is a line from the paste, the second sentence is a fixed fragment, and each row below is one question.*

### Two thresholds: one to act, one to say it

Signals show up in two places, and they have different bars.

The rules that decide the call treat a pull signal as present above 0.6. The sentence only states a signal as fact above 0.7. The comment in the code explains the gap: "a near coin-flip belongs in the table, never in the sentence."

The table also reports certainty from the side of the answer it shows. If `closed_door` comes back at 0.02, the row says **No** at 98%, not **Yes** at 2%. So every row reads as "this answer, this sure", and anything between 0.5 and 0.7 is visible as evidence without being claimed.

### Confidence in words

The call's confidence is shown as **clear** (0.8 and up), **leaning** (0.55 and up) or **thin evidence**. A paste with no client message in it is always thin evidence, whatever the model's confidence, and the rationale adds "No client message in this paste, only our outreach." In the screenshot the client did reply, so the label comes straight from the number: 52% is under the 0.55 line. The number is the model's. The word is the product's.

### Same trick, second page

The repo has a second demo, "who is this", that matches a messy extracted name against 2 to 12 candidate legal names. It uses the same idea as the quoted line. Candidates go in as keys `c0`, `c1` and so on, with the legal name and any short name only in the description. The comment says why: a legal name "is never a criteria value, only its key, so the model cannot answer with the short name." The answer is always one of the submitted names or `none`.

### What I gave up

- **The sentences can read stiff.** Fragments joined with commas and an "and" are accurate, but they don't flow like something a person wrote. `PLAN.md` has the fallback: "Add a small model only if the templated sentences read robotic in real threads." It hasn't been added.
- **Only what the questions ask can be said.** If a thread has something important that no Noul covers, the rationale can't mention it. Adding a signal means adding a question, a label and a fragment.
- **The latency claims don't all agree.** `PLAN.md` quotes 70 to 500 ms. The README says to expect about 700 ms warm and more on a cold start, and the screenshot shows 1,462 ms. I'd trust the README's number, and the screenshot's, over the plan's.
- **The read is only as good as the rubric.** Templating stops the model from inventing words. It doesn't stop it from answering a question wrong. The README is upfront that `gone_quiet` is still soft on short threads.

For a tool whose whole job is to justify a call to a skeptical salesperson, I'd still choose this trade. A stiff sentence you can trace beats a smooth one you have to trust.
