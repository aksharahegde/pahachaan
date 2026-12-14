---
title: "Designing an email pipeline as seven Cloudflare Queues"
description: BrainMail turns each email into a chain of queue messages instead of one long request. Why I split it that way, what the retries and dead-letter queue actually do, and the stage that isn't safe to run twice.
path: /blog/email-pipeline-as-seven-queues
published: 2026-06-15T12:00:00.000Z
category: engineering
cover: /blog/email-pipeline-as-seven-queues.png
thumbnail: /blog/thumbnails/email-pipeline-as-seven-queues.png
---

<img src="/blog/email-pipeline-as-seven-queues.png" alt="Seven queues: ingestion, classification, entity extraction, attachments and embeddings per email, plus automation and insight jobs, with three retries and a dead-letter queue">

One email in BrainMail goes through a MIME parse, two language model calls, attachment text extraction and an embedding before it's searchable. Any of those can fail on its own. The model can time out, an attachment can be malformed, the vector index can be briefly unavailable.

If all of that runs in one function, one failure means starting from the top, including the model calls that already succeeded. So I didn't put it in one function. I split it into queues.

### What BrainMail is

[BrainMail](https://github.com/aksharahegde/brainmail) is an email workspace I built this past weekend. It connects to Gmail, pulls each message through a processing pipeline, and builds a knowledge graph out of it: companies, contacts, invoices, receipts, subscriptions, trips. On top of that sit hybrid search, a chat with agents, dashboards and automations.

The backend is a single Cloudflare Worker with D1 for data, R2 for raw emails and attachments, Vectorize for embeddings, Workers AI for the models, and seven Cloudflare Queues. This post is about the queues.

### The seven queues, and what actually chains

`workers/wrangler.jsonc` declares seven producer bindings and seven consumers:

```jsonc
{
  "queue": "brainmail-classification",
  "max_batch_size": 10,
  "max_batch_timeout": 30,
  "max_retries": 3,
  "dead_letter_queue": "brainmail-dead-letter"
}
```

Every consumer has the same settings. Batches of up to ten messages, a 30-second wait to fill a batch, three retries, and one shared dead-letter queue.

The names suggest a straight line of seven stages. The code isn't quite that.

<img src="/blog/email-pipeline-as-seven-queues-flow.svg" alt="Gmail sync stores the raw email in R2 and enqueues to ingestion. Ingestion parses MIME, writes attachments, then enqueues classification and, if there are attachments, attachment processing in parallel. Classification enqueues entity extraction, which enqueues embedding generation, which marks the email completed. Separately, a daily cron enqueues insight generation and automation execution">

*Five queues carry each email. Two are scheduled jobs that happen to use the same machinery.*

Per email, it goes like this:

1. Gmail sync stores the raw `.eml` in R2, inserts an `emails` row, and sends `email_ingested` to the **ingestion** queue.
2. **Ingestion** parses the MIME message, writes each attachment to R2 and D1, updates the email to `parsed`, and sends a message to **classification**. If there were attachments, it also sends one to **attachment processing**.
3. **Classification** asks `llama-3.1-8b-instruct` for a category, stores it, and sends to **entity extraction**.
4. **Entity extraction** pulls structured entities, writes them to the knowledge graph, and sends to **embedding generation**.
5. **Embedding generation** upserts a vector into Vectorize and marks the email `completed`.

Attachment processing runs alongside classification and doesn't feed anything after it. The spec drew it as a step between entities and embeddings. The code made it a side branch, which is better: a slow PDF shouldn't hold up an email's search entry.

**Automation execution** and **insight generation** aren't per-email at all. A daily cron sends one message to each. They're batch jobs that use a queue so they get retries and run outside the cron handler.

### Why stages instead of one long function

Three reasons, in order of how much they mattered.

**Retries don't redo finished work.** When classification fails, only the classification message goes back on its queue. The parse already happened and its results are in D1. With one function, a retry would parse the email again and call the first model again before reaching the step that failed.

**Each stage can see where an email got stuck.** Every stage writes a `processingStatus` as it finishes: `parsed`, `classified`, `entities_extracted`, `completed`. An email that sits at `classified` for an hour tells you exactly which stage to look at.

**Each message does a small amount of work.** One queue message is one stage for one email, so no single invocation has to fit a parse, two model calls and an embedding inside its limits.

The cost is more moving parts: seven queues per environment, created by `scripts/provision-cloudflare.sh`, and a message format each stage has to agree on. For a pipeline with model calls in the middle, that seemed worth it.

### One Worker, seven queues

Splitting into stages doesn't mean seven Workers. BrainMail has one, and its `queue()` handler receives batches from all seven queues. It decides what to do from the queue name and the message type:

```ts
} else if (
  queueIncludes(batch.queue, 'classification') &&
  isEmailPipelineMessage(body)
) {
  emailId = body.emailId;
  await processEmailClassification(env, body);
}
```

That keeps deployment simple: one script, one set of bindings, shared code. Two things about it I'd change, though.

Gmail sync messages are checked before the queue name, so a `sync_all` message is handled whichever queue it arrives on. The cron only sends them to ingestion, so this works, but it's a rule the code doesn't enforce.

And a message that matches no branch falls through to `message.ack()`. A typo in a message type wouldn't fail or retry. It would just disappear.

### Retries and the dead-letter queue

The handler acks and retries per message, not per batch. If one email in a batch of ten fails, it records the error, marks the email `failed`, calls `message.retry()`, and moves on to the next one. The other nine are acked normally.

After the configured `max_retries`, Cloudflare moves the message to the dead-letter queue. According to the [dead-letter queue docs](https://developers.cloudflare.com/queues/configuration/dead-letter-queues/), the DLQ is created automatically if it doesn't exist, and if nothing consumes it, messages "will persist for four (4) days before being deleted".

<img src="/blog/email-pipeline-as-seven-queues-retry.svg" alt="A failing message: the handler marks the email failed and calls retry while the rest of the batch is acked, the message is redelivered up to three times, then moves to brainmail-dead-letter, which has no consumer, and is deleted after four days">

*The retry path. Everything up to the dead-letter queue works. After it, nothing is listening.*

That's the part BrainMail doesn't have. There's no consumer on `brainmail-dead-letter`, no alert, and no replay script. A message that fails four times sits there for four days and then it's gone. The email row still says `failed` with an error message, so you'd notice eventually, but there's nothing that brings it back into the pipeline.

One smaller oddity: the handler marks an email `failed` on its first error, even though the message is about to be retried. A dashboard could show an email as failed while it's still being processed.

### Every stage has to be safe to run twice

Cloudflare Queues [delivers at least once](https://developers.cloudflare.com/queues/reference/delivery-guarantees/), and retries mean a stage can run again after partly succeeding. So the real question for each stage is what happens on a second run.

- **Embedding generation** is fine. The vector ID is `email_<id>`, so Vectorize upserts the same record, and the `embeddings` row is updated if it already exists.
- **Classification** is fine. It overwrites the category and sends the next message again, and everything downstream of it tolerates a repeat.
- **Entity extraction** is fine. It deletes the email's existing entities before inserting new ones.
- **Attachment processing** is fine. It skips attachments that already have extracted text.
- **Ingestion is not.** It gives every attachment a fresh ID and inserts it. If ingestion writes the attachments and then fails to enqueue classification, the retry writes them all again, as new R2 objects and new rows.

Gmail sync has the opposite problem. It skips any Gmail message that already has an `emails` row, which prevents duplicates. But it inserts the row before sending to the ingestion queue. If that send fails, the retry sees the row, skips the message, and the email is never processed. It just stays at whatever status it was created with.

The fix for ingestion is the one Cloudflare's docs suggest: derive the ID from something stable, like the email ID plus the attachment's position, and use it as the key, so a second insert is a no-op.

### What I never verified

BrainMail was built in two days, as 22 spec-driven phases. The production config still has a placeholder D1 ID, and the only deployed environment I can point to is staging. I haven't run real mail volume through it, so I can't tell you how the batch size or the 30-second batch timeout behave under load, what a backlog looks like, or how often anything actually reaches the dead-letter queue.

What I can say is what the code does. The stages are split well, and four of the five per-email stages can safely run twice.

### What I'd change

In order:

1. Make ingestion idempotent with stable attachment IDs.
2. Add a dead-letter consumer that records the message and leaves the email in a state you can retry from the UI.
3. Fail loudly on unrecognised messages instead of acking them.
4. Mark an email `failed` only when its message actually reaches the dead-letter queue, not on its first error.

Seven queues was the right shape. Four days of silence was not the right ending for a failed email.
