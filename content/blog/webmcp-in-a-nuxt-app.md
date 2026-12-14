---
title: "WebMCP in a Nuxt app"
description: Nuxt 4.7 can turn the handlers your templates already bind into WebMCP tools for browser agents. How it works, what the flags do, and the origin-trial caveats before you ship it.
path: /blog/webmcp-in-a-nuxt-app
published: 2026-12-11T12:00:00.000Z
category: ai
cover: /blog/webmcp-in-a-nuxt-app.png
thumbnail: /blog/thumbnails/webmcp-in-a-nuxt-app.png
---

<img src="/blog/webmcp-in-a-nuxt-app.png" alt="WebMCP in a Nuxt app: a @tool JSDoc tag turns a template handler into a tool registered with the browser for agents">

A browser agent on a shop page has to work out which of forty buttons adds the thing to the cart. It reads the DOM or a screenshot, guesses, clicks and checks what happened. When it gets it wrong, it gets it wrong on someone's account.

WebMCP is a proposed browser API that lets the page say what it can do instead. The page registers named tools with descriptions and input schemas, and an agent in the browser calls them. [Nuxt 4.7](https://github.com/nuxt/nuxt/releases/tag/v4.7.0), released on November 23, added experimental support that builds those tools from your templates. This post covers what the browser API looks like, what Nuxt does on top of it, and what to know before turning it on for real users.

### The browser API underneath

The [WebMCP draft](https://webmachinelearning.github.io/webmcp/) is a Draft Community Group Report from the W3C Web Machine Learning Community Group, dated 10 December 2026. It isn't a W3C Standard and isn't on the standards track. The core of it is one method:

```js
const controller = new AbortController()

await document.modelContext?.registerTool({
  name: 'add_to_cart',
  description: 'Add one of a product to the cart. Use when the user wants to buy something.',
  inputSchema: {
    type: 'object',
    properties: { sku: { type: 'string' } },
    required: ['sku'],
  },
  annotations: { consequentialHint: false },
  execute: async ({ sku }) => addToCart(sku),
}, { signal: controller.signal })

// later: aborting the signal unregisters the tool
controller.abort()
```

That's a sketch based on the draft's IDL, not code I've run. A few details from the draft: there's no `unregisterTool()`, because you abort the signal instead. `execute` returns a promise of anything. Annotations are `readOnlyHint`, `consequentialHint`, `untrustedContentHint` and `debugging`. And the interface is only available in a secure context.

One naming detail. You will still see `navigator.modelContext` in posts about WebMCP. The current draft puts it on `document`. Nuxt's client plugin covers both: it reads `document.modelContext ?? navigator.modelContext`. A framework hedging on which global the API lives on says a lot about how early this is.

### Turning it on in Nuxt

The [Nuxt WebMCP guide](https://nuxt.com/docs/4.x/guide/ai/webmcp) starts with one flag:

```ts
export default defineNuxtConfig({
  experimental: {
    webmcp: true,
  },
})
```

Then you tag a function with `@tool` in its JSDoc and bind it to `@click` or `@submit`, as you would anyway:

```vue
<script setup lang="ts">
const { data: products } = await useFetch('/api/products')
const cart = useCart()

/**
 * Add one of a product to the cart. Use when the user wants to buy something.
 * @tool
 */
function addToCart (sku: string) {
  cart.value.push(sku)
}
</script>

<template>
  <ul>
    <li v-for="product in products" :key="product.sku">
      {{ product.name }}
      <button :disabled="!product.inStock" @click="addToCart(product.sku)">
        Add
      </button>
    </li>
  </ul>
</template>
```

This registers an `add_to_cart` tool, named after the function and described by the JSDoc summary. The design choice I like most is where the arguments come from: the template, not the agent. The agent can't pass a SKU that isn't on the page. Inside a `v-for`, it picks an item by its `:key` as a `target`, and a shared `list_targets` tool lists what's on screen. `:disabled` decides whether the tool, or one target, can run. A call runs the bound expression, and its return value becomes the tool result.

The release notes put it in one line: "an agent can only do what a user could click."

<img src="/blog/webmcp-in-a-nuxt-app-flow.svg" alt="A @tool JSDoc comment and @click binding in a page are found at build time, the client plugin finds document.modelContext or navigator.modelContext and calls registerTool with an abort signal, and the browser agent sees add_to_cart, list_targets and navigate and calls add_to_cart with a v-for key as target">

*The handler you already wrote becomes the tool. Nuxt adds the schema, the targets and the registration.*

### Flags that change what a call does

Words after `@tool` describe the action:

- `readonly`: the tool only reads. Nuxt declares `readOnlyHint`.
- `consequential`: effects that are hard to undo, so the browser or agent may ask the user first. Nuxt declares `consequentialHint`.
- `confirm`: the call doesn't run the action. It highlights the control, or fills in the form, and returns `status: "requires_user_action"` so the user finishes it.
- `values`: for forms, the current field values are sent to the agent as defaults.

<img src="/blog/webmcp-in-a-nuxt-app-flags.svg" alt="Table of @tool flags: none runs the handler; readonly declares readOnlyHint; consequential declares consequentialHint; confirm highlights or fills and returns requires_user_action; values sends current form values as defaults">

*Only `confirm` changes what Nuxt does. `readonly` and `consequential` are hints for the browser and agent.*

For checkout, payments, deletes, anything you'd want a human to see, `confirm` is the one I'd reach for. `consequential` asks the agent to be careful. `confirm` doesn't give it the choice.

### Forms

A `@tool` function bound to `@submit` becomes a form tool. Its input is the form's `v-model` bindings. A call writes the values and submits the form, so your own validation and submit handler run as they would for a person. You can attach a Standard Schema such as Zod with `@input` or `:schema`, and the input is checked against it before anything is written.

The guide is careful about which fields a call can fill. A field has to be rendered and not disabled, read-only or inert. A field removed by `v-if`, hidden with `v-show`, `display: none`, `opacity: 0` and so on is off limits, and a call that tries to set one is rejected.

It's just as careful about what it can't detect. A field moved off-screen or covered by another element counts as rendered. A component that hides its own control can slip through. With `values`, a secret in a field that isn't `type="password"`, doesn't have a matching `autocomplete` and isn't `writeOnly` in the schema gets published as a default. The guide ends that section with the right advice: validate and authorise every submission on the server.

### Tools that aren't one button

For actions that don't map to a single control, there's `defineAgentTool()` with a name, description, schema and `execute`, offered while a component is mounted via `useAgentTool()`. `execute` receives an abort `signal`.

`useAgentActivity()` returns the calls in progress, so you can show "the agent is doing X" with a Stop button. Stopping aborts the signal, and the agent gets a result asking it not to retry. A `@tool` handler doesn't get a signal, though. A form stopped before it submits is restored. A handler that has already started runs to completion.

### navigate, and checking tools in development

Nuxt also registers a `navigate` tool that lists your pages, so an agent can reach tools on other pages. Tools are swapped when the route changes. Set `navigate: false` to turn it off.

At build time, Nuxt warns about bindings that can't become tools (a handler wrapping a `@tool` function, a `v-for` keyed by index), descriptions that don't follow Chrome's [tool design guidance](https://github.com/GoogleChromeLabs/webmcp-tools), and form fields without labels. In `nuxt dev` with Vite, every tool you see while browsing is written to `.nuxt/webmcp/schema.json`. That works in any browser, and you can feed it to `webmcp-evals` to check whether a model picks the right tool.

### Trying it, and the origin-trial caveats

WebMCP isn't on by default in Chrome. Where it isn't available, Nuxt registers nothing and the app behaves as before. To try it locally, the guide says to:

1. Enable `chrome://flags/#enable-webmcp-testing`, or start Chrome with `--enable-features=WebMCP`.
2. Open the app on `localhost`, because WebMCP needs a secure context.
3. Use an agent that actually calls WebMCP tools, such as the Model Context Tool Inspector extension.

To offer tools to real users, you register for the origin trial and put the token in a meta tag:

```ts
export default defineNuxtConfig({
  app: {
    head: {
      meta: [
        { 'http-equiv': 'origin-trial', 'content': 'YOUR_ORIGIN_TRIAL_TOKEN' },
      ],
    },
  },
})
```

Tokens are tied to one origin and expire. Staging and preview deployments need their own, which is easy to forget if your previews get a fresh hostname for every branch.

The [blink-dev intent to experiment](https://groups.google.com/a/chromium.org/g/blink-dev/c/gmYffo5WOE8) was approved for an origin trial from Chrome 149 to 156, with shipping estimated for 157. At the time of the intent, TAG review hadn't been requested and the spec was still in incubation. An origin trial is an experiment with an end date. Build so the site works the same when the token expires, and Nuxt's "nothing registers" default already does that.

### What I'd watch for

- **Descriptions and results go into a model's context.** The draft's security section covers tool poisoning through descriptions and injection through tool output. If a tool returns user-generated content, like reviews or comments, that output is untrusted, and the draft has an `untrustedContentHint` for it. Nuxt's `defineAgentTool` accepts it in `annotations`.
- **Hints don't enforce anything.** `readonly` on a handler that writes is a lie the agent will believe.
- **The page's rules aren't your security.** Template-bound arguments and field checks stop an agent from doing more than the UI offers. A crafted request to your API doesn't care.
- **It's experimental twice over.** An experimental Nuxt flag on top of a draft API in an origin trial. Expect both to move.

### What I haven't checked

This site runs Nuxt 4.6.4, so I haven't turned WebMCP on here, and I haven't run the examples above in a WebMCP-enabled Chrome. Everything in this post comes from the Nuxt 4.7 release notes, the Nuxt guide, Nuxt's runtime source and the WebMCP draft. I also don't know which production agents call WebMCP tools today beyond the testing extension the guide recommends.

The nice part of Nuxt's approach is that the agent gets the same buttons as everyone else. If you'd hesitate to give a user a button, don't give it to an agent either.
