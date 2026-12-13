---
title: "MRTR in plain words"
description: How an MCP server asks the user a question mid-call under the 2026-07-28 spec, without holding a stream open. Request and response examples taken from the spec.
path: /blog/mrtr-in-plain-words
published: 2027-02-23T12:00:00.000Z
category: ai
cover: /blog/mrtr-in-plain-words.png
thumbnail: /blog/thumbnails/mrtr-in-plain-words.png
---

<img src="/blog/mrtr-in-plain-words.png" alt="MRTR in plain words: the server returns input_required, the client retries with inputResponses and the echoed requestState">

Say a tool needs the user's GitHub username halfway through a call. The tool has the arguments the model gave it, but not this one thing, and only the user can provide it.

Before the 2026-07-28 revision of MCP, the server asked by sending its own request back to the client and then waiting for the answer. That works fine on one process. Put two server instances behind a round-robin load balancer and the answer can land on the instance that never saw the call.

The [2026-07-28 spec](https://modelcontextprotocol.io/specification/2026-07-28) replaces that with Multi Round-Trip Requests, MRTR for short ([SEP-2322](https://github.com/modelcontextprotocol/modelcontextprotocol/pull/2322)). The idea fits in one sentence: the server stops waiting and returns "I need this", and the client asks again with the answer attached. This post walks through the wire format using the spec's own examples, plus the parts I'd be careful with.

### The old shape

Under the [2025-11-25 Streamable HTTP transport](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports), a server could answer a POST with an SSE stream and send JSON-RPC requests on it before the final response. `elicitation/create`, `sampling/createMessage` and `roots/list` all worked like this. The client got the request on the stream, did the work (asked the user, called a model, listed directories), and POSTed the result back as a separate HTTP request.

That second POST is the problem. The original call is still parked in memory on whichever instance started it. Either the load balancer routes by session ID, or the instances share storage so any of them can pick up the answer. Both are state you have to run.

### The new shape: return, don't wait

The [MRTR page](https://modelcontextprotocol.io/specification/2026-07-28/basic/patterns/mrtr) describes four steps:

1. The client sends a request.
2. The server decides it needs more information and responds asking for it.
3. The client gathers the information and retries the original request with it attached.
4. The server has what it needs and responds with the final result.

Step 2 is a real response. The first request is over. Nothing is held open.

<img src="/blog/mrtr-in-plain-words-flow.svg" alt="Before: client calls instance A, A sends elicitation/create on the open stream and must receive the answer itself. After: instance A returns input_required with requestState, and the retry with inputResponses can be finished by instance B">

*Before, the answer had to find its way back to the instance that asked. After, any instance can finish the retry.*

The spec says it directly: "the server processing the retry does not need any information beyond what is directly present in the retry request."

### What the server sends

Every result in this revision carries a `resultType`. Ordinary results say `"complete"`. When the server needs input it returns an `InputRequiredResult`. Here's the example from the [tools page](https://modelcontextprotocol.io/specification/2026-07-28/server/tools), for a `get_weather` call:

```json
{
  "jsonrpc": "2.0",
  "id": 2,
  "result": {
    "resultType": "input_required",
    "inputRequests": {
      "github_login": {
        "method": "elicitation/create",
        "params": {
          "mode": "form",
          "message": "Please provide your GitHub username",
          "requestedSchema": {
            "type": "object",
            "properties": { "name": { "type": "string" } },
            "required": ["name"]
          }
        }
      }
    },
    "requestState": "eyJsb2NhdGlvbiI6Ik5ldyBZb3JrIn0..."
  }
}
```

`inputRequests` is a map. The keys (`github_login` here) are names the server picks, unique within that request. The values are ordinary MCP request objects, and they can only be one of three kinds: `elicitation/create`, `sampling/createMessage` or `roots/list`. One response can ask for several at once. The spec's own example combines a form elicitation and a sampling request in one map.

A few rules worth knowing:

- Only `tools/call`, `resources/read` and `prompts/get` may return `input_required`. Servers must not return it on anything else.
- The server can't ask for something the client didn't declare. No `elicitation` capability in the client's `_meta`, no `elicitation/create` in the map.
- Every `InputRequiredResult` needs at least one of `inputRequests` or `requestState`. A response with only `requestState` means "retry when you're ready", and the client may retry right away.

### What the client sends back

The client fulfils each request, then sends the original call again. Same method, same arguments, plus `inputResponses` keyed to match, plus the `requestState` exactly as received:

```json
{
  "jsonrpc": "2.0",
  "id": 3,
  "method": "tools/call",
  "params": {
    "name": "get_weather",
    "arguments": { "location": "New York" },
    "inputResponses": {
      "github_login": {
        "action": "accept",
        "content": { "name": "octocat" }
      }
    },
    "requestState": "eyJsb2NhdGlvbiI6Ik5ldyBZb3JrIn0..."
  }
}
```

The JSON-RPC `id` must change between the first request and the retry, because they are two separate requests. The client must not inspect, parse or modify `requestState`. If the server didn't send one, the retry must not include one. And neither field may be reused on any other request the client happens to be sending in parallel.

The values in `inputResponses` are the same result shapes the old protocol used: an `ElicitResult` with `action` and `content`, a `CreateMessageResult` for sampling, a `ListRootsResult` for roots.

### requestState is where the state went

The old design kept the half-finished call in server memory. MRTR moves that state into the response, hands it to the client, and gets it back on the retry. The format is up to the server. The spec mentions base64 JSON, an encrypted JWT or serialized binary.

Anything that goes through the client can be changed by the client, and the spec treats it that way. Servers must treat `requestState` as attacker-controlled input. If it affects authorization, resource access or business logic, the server must protect its integrity with something like HMAC or AEAD and reject anything that fails verification. To limit replay, the spec says the protected payload should include who it was minted for, a short expiry, and an identifier for the originating request, such as the method name plus a digest of its parameters.

<img src="/blog/mrtr-in-plain-words-state.svg" alt="requestState: a payload with principal, expiry, request id and server context is protected with HMAC or AEAD and handed to the client as an opaque string. On retry the server rejects it if the tag fails, the principal differs, it has expired, or it was minted for a different request">

*The spec's replay defences bound the window. They don't make a state single-use.*

There's a warning box under that list that I'd print out. These checks stop cross-user and cross-request reuse, but they don't make a state single-use. If an action must happen at most once, say a redemption or a payment, the server has to enforce that itself, with storage. Stateless is what the protocol gives you. It doesn't get you out of state your application genuinely needs.

Also note that the example `requestState` above is just base64 JSON (`{"location":"New York"}`). Anyone can read that. HMAC protects integrity, not secrecy. If the state holds anything you wouldn't put in a URL, use AEAD.

### Sampling and roots use the same rails, and are on their way out

Roots works the same way. The server puts `{ "method": "roots/list" }` in the map, and the client answers with a `roots` array of `file://` URIs. Sampling's multi-turn tool loop also runs through MRTR, one round trip per model turn.

The same release also [deprecated](https://modelcontextprotocol.io/specification/2026-07-28/deprecated) Roots and Sampling (along with Logging) under [SEP-2577](https://github.com/modelcontextprotocol/modelcontextprotocol/pull/2577). They still work, but new implementations shouldn't adopt them. The earliest removal is the first revision released on or after 2027-07-28. The suggested replacements are passing paths as tool parameters or config instead of Roots, and calling an LLM provider directly instead of Sampling.

So for anything new, MRTR is mostly about elicitation.

### URL mode: the outcome arrives on retry

URL-mode elicitation sends the user to an external page, for an OAuth consent screen or a payment, for example. In 2025-11-25 the server signalled completion with `notifications/elicitation/complete` and correlated it with an `elicitationId`. The [changelog](https://modelcontextprotocol.io/specification/2026-07-28/changelog) removes both.

Now the client gets `{ "action": "accept" }` back from the user, which only means they agreed to open the link, and retries. The server checks its `requestState`, or its own records, to see whether the out-of-band step has finished. If it hasn't, it returns another `input_required`. The spec says clients should give users manual controls to retry or cancel, since the client is never told when the external step is done.

### What I'd watch for

- **The retry might never come.** The spec says servers must not assume the client will fulfil the requests or retry. Don't hold locks or reserve anything when you return `input_required`.
- **Partial answers.** If the user skips a field the server needs, the spec says to return a new `InputRequiredResult` asking again, not an error.
- **Work done before asking runs twice.** This one is my reading, not spec text. The retry is a fresh request with the same arguments, so a handler that did side-effecting work before deciding it needed input will reach that work again on the retry. Either ask before doing anything, or record progress in `requestState` and skip what's already done.

### What I haven't checked

I've read the spec pages, not the SDKs. I haven't verified how the TypeScript or Python SDKs expose `input_required` to handler code, or which clients already handle elicitation over MRTR. The MCP blog says Tier 1 SDKs support the revision. Whether your client of choice renders the form is something to test, not assume.

The old protocol asked a question and waited for an answer. The new one leaves a note and lets you come back.
