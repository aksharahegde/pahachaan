---
title: "Dropping a provider package for Ollama's OpenAI-compatible endpoint"
description: Why YuktiMail talks to Ollama through createOpenAI and /v1 instead of a dedicated provider, what that costs compared to a native provider, and a Responses API detail I missed.
path: /blog/ollama-through-the-openai-compatible-endpoint
published: 2027-02-01T12:00:00.000Z
category: ai
cover: /blog/ollama-through-the-openai-compatible-endpoint.png
thumbnail: /blog/thumbnails/ollama-through-the-openai-compatible-endpoint.png
---

<img src="/blog/ollama-through-the-openai-compatible-endpoint.png" alt="Ollama through the OpenAI-compatible endpoint: createOpenAI pointed at localhost:11434/v1 with a placeholder API key">

YuktiMail, my Gmail client, runs its AI features on Ollama by default. Summaries, drafts, the smart inbox classifier, all of it goes to a model on my own machine unless I pick a cloud provider in settings.

Until March 14, that went through `ollama-ai-provider`, a community provider for the Vercel AI SDK. Then one commit, [f9323fb](https://github.com/aksharahegde/ai-email/commit/f9323fb), removed it and pointed the official OpenAI provider at Ollama instead. This post is about that swap: why a dedicated package was the problem, what the OpenAI-compatible route gives up, and one thing about it I only noticed while writing this.

### Why the package had to go

The commit message says what changed, not why. The lockfile diff is more honest. Removing `ollama-ai-provider@1.2.0` also removed `@ai-sdk/provider@1.1.3` and `@ai-sdk/provider-utils@2.2.8`, older copies of the AI SDK's provider interface, sitting next to the `@ai-sdk/provider@3.0.8` that the rest of the app used with `ai` 6.

That mismatch matters. Providers implement a versioned specification, and the AI SDK's [troubleshooting page](https://ai-sdk.dev/docs/troubleshooting/unsupported-model-version) describes the error you get when a provider "is still built against the older v1 model interface": newer SDK versions refuse the model. A package pinned to provider 1.x is in that position. I don't have the error message in the repo, so I can't prove that's what I hit, but the dependency tree points straight at it.

The fix didn't need a different Ollama package. Ollama serves an OpenAI-compatible API under `/v1`, and the official `@ai-sdk/openai` package tracks the current spec.

### The change

Before:

```ts
case 'ollama':
  return ollama(modelId, { baseURL: config.ollamaUrl || 'http://localhost:11434' })
```

After:

```ts
case 'ollama': {
  const ollamaProvider = createOpenAI({
    baseURL: `${config.ollamaUrl || 'http://localhost:11434'}/v1`,
    apiKey: 'ollama',
  })
  return ollamaProvider(modelId)
}
```

Two details. The base URL gets `/v1` appended, because that's where Ollama's OpenAI routes live. And `apiKey: 'ollama'` is a placeholder. Ollama's [compatibility docs](https://docs.ollama.com/api/openai-compatibility) say the client requires a key but a local Ollama ignores it, so any string works. Without it, the OpenAI provider would look for `OPENAI_API_KEY` and fail when it's missing.

One less dependency, and the Ollama path now uses the same package as the OpenAI path.

### Five providers behind one switch

All of this lives in `server/utils/ai.ts`, 54 lines. A `getProvider` function switches on a provider name: `ollama`, `openai`, `anthropic`, `google` or `groq`. Anything unrecognised falls back to Ollama. Every AI endpoint calls `getAiModel(task)` and gets back a model object, so the endpoints never know which provider they're using.

<img src="/blog/ollama-through-the-openai-compatible-endpoint-switch.svg" alt="Diagram: getAiModel reads defaults from runtime config, then overrides them with the ai_settings row saved from the settings page, then getProvider returns an Ollama model built with createOpenAI against /v1, or an OpenAI, Anthropic, Google or Groq model from their official packages, which read API keys from environment variables">

*One function picks the model. The settings page writes the row that overrides the environment.*

The choice comes from two places. Runtime config supplies defaults from environment variables: `AI_PROVIDER`, `AI_MODEL`, `OLLAMA_BASE_URL`. Then an `ai_settings` JSON row in SQLite, written by the settings page, overrides them. That's how you can switch from Ollama to Groq in the UI without restarting anything.

### The detail I missed

`ollamaProvider(modelId)` looks like it asks for a chat model. It doesn't, quite. The AI SDK's [OpenAI provider docs](https://ai-sdk.dev/providers/ai-sdk-providers/openai) say: "The default OpenAI model factory (`openai('model-id')`) uses the Responses API." That's been the default since AI SDK 5, and it applies to a `createOpenAI` instance too.

So YuktiMail doesn't call `/v1/chat/completions` on Ollama. It calls `/v1/responses`. Ollama does support that endpoint, but its docs mark it as added in v0.13.3, and non-stateful only. On an older Ollama, every Ollama-backed feature in the app would fail. For a local-first app where you bring your own Ollama install, that's a version requirement nobody wrote down.

The same docs page has the fix: for a base URL that only supports Chat Completions, use `openai.chat('model-id')`. For Ollama that's `ollamaProvider.chat(modelId)`, which hits the endpoint Ollama has supported for much longer. The AI SDK also has a separate OpenAI-compatible provider package for exactly this kind of server. Either would remove the version dependency.

### What you lose compared to a native provider

Going through the OpenAI-shaped API means only saying things the OpenAI API can say. Ollama's docs are explicit about the biggest gap:

- **No context size per request.** The OpenAI API has no field for it, so `num_ctx` can't be sent. The documented workaround is a Modelfile with `PARAMETER num_ctx` and a new model name created with `ollama create`. For the classifier, which sends about 800 characters per thread, it doesn't matter. For thread chat on a long conversation, it might, and I haven't checked where the default limit bites.
- **No Ollama-only options.** Anything outside the OpenAI fields doesn't fit through `/v1`. The compatibility page doesn't mention `keep_alive` at all.
- **Two APIs instead of one.** The model picker in settings still lists models with Ollama's native `/api/tags`, and the status check uses it too. Generation goes through `/v1`. That's fine, but it's two surfaces to keep working, not one.
- **Structured output is less certain.** The classifier uses `generateObject` with a Zod schema. Ollama's compatibility page lists `response_format` and JSON mode for chat completions, but I haven't verified how its Responses endpoint handles the schema the SDK sends. `generateObject` validates the result either way, so a bad response becomes an error. The classifier catches that error and skips the thread silently, which is its own problem.

### Loose ends in the switch

Reading `ai.ts` and the settings route together, two things don't line up.

The settings endpoint accepts and saves an `apiKey` into the same `ai_settings` row. Nothing reads it. `getProvider` calls `openai(modelId)`, `anthropic(modelId)` and the rest with their default instances, which take keys from environment variables. So a key typed into settings is stored in plain text in SQLite and never used.

And `getAiModel` takes a task name, so different tasks could use different models. But the model falls back through `config.ai.model` first, and that has a default of `llama3.2` in `nuxt.config.ts`. The per-task lookup after it can never be reached.

### What I'd change

Use `ollamaProvider.chat(modelId)`, or the OpenAI-compatible provider, so the app works on any Ollama with `/v1/chat/completions`. Either pass the stored API key into `createOpenAI`, `createAnthropic` and the others, or remove the field from settings. Drop the unreachable per-task fallback or make it reachable.

Swapping a community package for an official one with a different base URL was the right trade for a small app. It just turns out that "OpenAI-compatible" is a moving target, and the official package moved first.
