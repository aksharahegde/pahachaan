---
title: "Apple's Foundation Models as a provider-agnostic Swift API"
description: At WWDC26 Apple opened the Foundation Models framework to any model that conforms to its LanguageModel protocol. How the protocol works, what a real provider package looks like, and what you give up by going through it.
path: /blog/apple-foundation-models-provider-agnostic
published: 2027-03-01T12:00:00.000Z
category: ai
cover: /blog/apple-foundation-models-provider-agnostic.png
thumbnail: /blog/thumbnails/apple-foundation-models-provider-agnostic.png
---

<img src="/blog/apple-foundation-models-provider-agnostic.png" alt="One LanguageModelSession in front of Apple's on-device model, Private Cloud Compute and third-party models like Claude">

If you added an LLM feature to an Apple app before this year, you picked a provider and then you picked its SDK. Its types went into your view models, its streaming shape went into your UI code, and its error enum went into your retry logic. Switching providers later, or adding Apple's on-device model as a cheap first pass, meant touching all of that.

At WWDC26, Apple changed the shape of the problem. The Foundation Models framework, which started as a Swift API for the on-device Apple Intelligence model, now takes any model that conforms to one protocol. I make Mac apps, so I read through the session and the first provider packages to see how far "swap one line" really goes.

### One session, any model

Apple's [WWDC26 Apple Intelligence guide](https://developer.apple.com/wwdc26/guides/apple-intelligence/) puts it in one sentence:

> You can now work with any language model, including Apple Foundation Models, cloud models like Claude and Gemini, or any other provider that conforms to the Language Model protocol.

In practice the app-facing API is still `LanguageModelSession`. What changed is that you hand it a model. This is from the session [Bring an LLM provider to the Foundation Models framework](https://developer.apple.com/videos/play/wwdc2026/339):

```swift
import FoundationModels

// On-device Apple Foundation Model
let model = SystemLanguageModel()

// Private Cloud Compute model
// let model = PrivateCloudComputeLanguageModel()

// Open-source MLX model from Hugging Face
// let model = MLXLanguageModel(modelID: "mlx-community/my-model")

let session = LanguageModelSession(model: model)
let response = try await session.respond(to: "...")
print(response.content)
```

Everything after the first line stays the same: `respond(to:)`, streaming, `@Generable` structured output, the `tools:` array. That's the promise. The interesting part is what has to be true underneath for it to hold.

<img src="/blog/apple-foundation-models-provider-agnostic-session.svg" alt="Diagram: app code talks to one LanguageModelSession. Behind it, interchangeable models: SystemLanguageModel on device, PrivateCloudComputeLanguageModel on Apple servers, ClaudeLanguageModel through a Swift package calling the Claude API, and an MLX model running locally">

*The session is Apple's type. The model behind it is whatever you pass in.*

### Two protocols underneath

A provider implements two protocols. `LanguageModel` describes the model to the framework:

```swift
public protocol LanguageModel: Sendable {
    var capabilities: LanguageModelCapabilities { get }
    var executorConfiguration: Executor.Configuration { get }
}
```

`LanguageModelExecutor` does the work. Its core method takes a request and a model, and streams into a channel:

```swift
func respond(
    to request: LanguageModelExecutorGenerationRequest,
    model: Model,
    streamingInto channel: LanguageModelExecutorGenerationChannel
) async throws
```

A few design choices from the session are worth knowing even if you never write a provider:

- **Capabilities are declared.** A model lists what it supports, like `.toolCalling`, `.guidedGeneration` and `.reasoning`. The framework knows up front what it can ask for.
- **The configuration is the cache key.** Each session keeps executors keyed by the model's `Configuration`, which is `Hashable`. As the speaker put it, "The configuration is the lookup key, not the model." Two models with equal configurations share one executor.
- **Every call gets the full transcript.** Instructions, prompts, tool calls, tool outputs, responses and reasoning arrive each time. A local engine is expected to compare against the last transcript and reuse its KV cache when entries were only appended.
- **Streaming is always on.** The executor sends metadata, then token usage, then text deltas. A one-shot `respond` just collects them.
- **Prewarm is a hint.** You can load weights or open connections early, but the session says prewarm "isn't guaranteed to run," so `respond` must still work cold.

<img src="/blog/apple-foundation-models-provider-agnostic-executor.svg" alt="Diagram of a provider: LanguageModel declares capabilities and a Hashable configuration; the session looks up an executor by that configuration; the executor receives the full transcript plus context and generation options and streams metadata, usage and text deltas back through a channel">

*The provider side, as described in session 339. The session owns executor lifetimes; providers don't write teardown.*

### What a real provider looks like

Anthropic shipped [Claude for Foundation Models](https://platform.claude.com/docs/en/cli-sdks-libraries/libraries/apple-foundation-models), an Apache 2.0 Swift package, in beta alongside WWDC in June. Using it is the same code with a different model:

```swift
import FoundationModels
import ClaudeForFoundationModels

let model = ClaudeLanguageModel(name: .sonnet5, auth: .appAttest(clientID: "clid_..."))
let session = LanguageModelSession(model: model)
```

The authentication options are the part I'd read twice. There are three: `.apiKey` for development, `.proxied` to go through your own back end, and `.appAttest`, where each install proves it's a genuine build of your app through Apple's App Attest and gets a short-lived token. The docs are blunt about the first one: "Anyone can extract the key from a shipped app and make requests billed to your account." Apple's session gives provider authors the same advice: don't offer a plain API-key initializer as the main path.

Google's route is different. Gemini comes through Firebase's [AI Logic library](https://firebase.google.com/docs/ai-logic/apple-foundation-models-framework/get-started) rather than a standalone package, marked as Preview, and supports iOS and macOS in its initial release.

### What the abstraction costs

A common interface means the lowest common denominator, and the Claude docs list what falls through the gap. Features "with no representation in Apple's protocol are not available through it," including:

- stop sequences
- token counting
- batch processing
- the Files API
- prompt caching controls (caching is applied automatically, but you can't place breakpoints or set a TTL)
- beta headers

If you need any of those, you still need the provider's own SDK for that path.

The upside is that failures are explicit rather than silent. When a model can't do something, the executor can throw `LanguageModelError.unsupportedCapability`, and the Claude package throws `unsupportedGenerationGuide` rather than quietly ignoring a schema. Provider errors map onto Apple's cases where they fit: a 429 becomes `.rateLimited`, an overflowing context becomes `.contextSizeExceeded`. That's what makes provider-independent retry code possible.

One small seam shows where Apple's type ends. Claude's server-side tools, like web search and code execution, are configured on `ClaudeLanguageModel`, not on the session, "because the session type is Apple's." Different tool sets mean different model instances.

### How I'd structure an app around it

The pattern this enables, and the one the Claude docs suggest, is escalation: start on the on-device model and move up when the task needs more.

```swift
func answer(_ prompt: String, needsDepth: Bool) async throws -> String {
    let model: any LanguageModel = needsDepth ? claude : SystemLanguageModel()
    do {
        return try await LanguageModelSession(model: model).respond(to: prompt).content
    } catch let error as LanguageModelError {
        guard case .rateLimited = error, needsDepth else { throw error }
        // fall back to the on-device model for this turn
        return try await LanguageModelSession(model: SystemLanguageModel()).respond(to: prompt).content
    }
}
```

This is a sketch against the documented API, not code from a shipped app, and the exact shape of the error cases may differ from what I've written. The point is the shape: the provider decision is one value, and the error handling doesn't care which provider threw.

The part code can't solve is disclosure. Apple's session says it directly: "On-device and cloud-based models have very different privacy characteristics, and your users deserve to know which they're getting." If one session type can be either, your UI has to say which one is answering.

### What I haven't checked

- **I haven't built against OS 27.** Everything here comes from Apple's session, Apple's guide and the provider docs. The Claude docs still describe the package as beta and targeting the "OS 27 betas"; that wording may lag the actual OS releases.
- **The protocol may still be moving.** Apple's slide shows `prewarm(model:transcript:)` in the protocol and `prewarm(transcript:)` in the example. Check the current docs before writing a provider.
- **`MLXLanguageModel`** appears in the session's sample code. I haven't tried it, and I don't know how mature it is.

The session is Apple's, the model is yours, and the feature list is whatever both of them agree on.
