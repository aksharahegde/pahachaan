---
title: "What actually fits in 16GB"
description: Memory arithmetic for running open-weight models on a 16GB Mac, from real file sizes and model configs. Why a 35B-A3B model is not 3B of RAM, and why the KV cache decides more than people expect.
path: /blog/what-fits-in-16gb
published: 2026-08-27T12:00:00.000Z
category: ai
cover: /blog/what-fits-in-16gb.png
thumbnail: /blog/thumbnails/what-fits-in-16gb.png
---

<img src="/blog/what-fits-in-16gb.png" alt="What fits in 16GB: weights, KV cache and headroom on a 16GB Mac">

A sentence I keep seeing about new open models goes like this: "it only has 3B active parameters, so it'll run on a 16GB Mac." The model in question is usually something like Qwen3.6-35B-A3B. The arithmetic behind that sentence is wrong, and it's wrong in a way that costs you an afternoon of downloading a 22 GB file you can't load.

Both my machines have 16GB of unified memory, so I sat down with the actual numbers: file sizes from Hugging Face, attention layouts from each model's `config.json`, and the defaults in Ollama's docs. This post is that arithmetic. There are no speed numbers in it, because I haven't measured any, and no quality claims for the same reason.

### The budget is not 16GB

On Apple Silicon the GPU and CPU share one pool of memory, but the GPU doesn't get all of it. Metal exposes a `recommendedMaxWorkingSetSize` for the device, and it is below the physical total. llama.cpp prints it when it starts:

```bash
llama-cli -m model.gguf -p hi -n 1 2>&1 | grep recommendedMaxWorkingSetSize
```

That line comes straight from [`ggml-metal-device.m`](https://github.com/ggml-org/llama.cpp/blob/master/ggml/src/ggml-metal/ggml-metal-device.m). Run it on your own machine rather than trusting a number from a blog, including this one. There are undocumented `sysctl` knobs to raise the limit. I'm not going to recommend them, because memory the GPU wires down is memory the OS can't take back when it's under pressure.

Then there's everything else you have open. macOS, a browser, an editor and a coding agent all want a share. For the rest of this post I'll use **10 GB** as the budget for weights plus cache. That's my assumption, not a measurement. Swap in your own.

### Weights: parameters times bits

The first term is simple. A model stored in bf16 takes 2 bytes per parameter, so Gemma 4 31B (31.27 billion parameters, per its [Hugging Face listing](https://huggingface.co/google/gemma-4-31B)) is about 62.5 GB unquantized. Nobody runs that on a laptop. You run a quantized file.

The trap is reading "Q4" as "4 bits per weight." It isn't. These are the real GGUF file sizes from Unsloth's repos for each model:

| Model | Parameters | Q4_K_M | Smallest 2-bit |
| :--- | :--- | :--- | :--- |
| [Gemma 4 E4B](https://huggingface.co/unsloth/gemma-4-E4B-it-GGUF) | 8.0B (4.5B effective) | 4.98 GB | 3.55 GB |
| [Gemma 4 12B](https://huggingface.co/unsloth/gemma-4-12B-it-GGUF) | 11.96B | 7.12 GB | 4.21 GB |
| [Gemma 4 26B A4B](https://huggingface.co/unsloth/gemma-4-26B-A4B-it-GGUF) | 25.8B (3.8B active) | 16.95 GB | 9.92 GB |
| [Gemma 4 31B](https://huggingface.co/unsloth/gemma-4-31B-it-GGUF) | 31.27B | 18.32 GB | 8.53 GB |
| [Qwen3.6 35B A3B](https://huggingface.co/unsloth/Qwen3.6-35B-A3B-GGUF) | 35.95B (3B active) | 22.13 GB | 10.76 GB |

Divide size by parameters and Q4_K_M lands at about 4.7 to 4.9 bits per weight. Some tensors are kept at higher precision, and the format carries scales. Budget for that, not for the label.

The E4B row needs a note. Google's [model card](https://huggingface.co/google/gemma-4-E4B) says "E" means effective: the model has 4.5B effective parameters but 8B with its per-layer embeddings, which are large lookup tables. The file you download carries all 8B.

### Active parameters are about compute, not memory

Now the sentence I started with. In a mixture-of-experts model, each layer has many small feed-forward experts and a router that picks a few of them for each token. Qwen3.6-35B-A3B's config lists 256 experts with 8 routed per token, plus a shared expert. "3B active" means each token's forward pass touches about 3B parameters.

It doesn't mean the other 32B can stay on disk. The router picks again at every layer, for every token, and you don't know in advance which experts the next token will want. Over a few sentences it will touch most of them. So all 35.95B parameters have to be resident in memory, or you're paging them in from the SSD on demand.

Active parameters tell you roughly how much work a token costs. Total parameters tell you how much memory the model needs. On a 16GB machine, the second number is the one that decides whether you can run it at all.

<img src="/blog/what-fits-in-16gb-moe.svg" alt="Diagram: a mixture-of-experts layer where the router picks 8 of 256 experts per token. Each token picks a different set, so all 256 experts must be in memory even though only 8 run at a time">

*Only eight experts run per token, but a different eight each time. Memory has to hold all of them.*

### The KV cache, read from the config

The second term is the one people skip. During generation the model keeps a key and a value vector for every past token, in every attention layer. The textbook formula, per token:

```text
bytes per token = 2 (K and V) × attention layers × KV heads × head dim × bytes per element
```

Multiply by the context length and you have the cache. At f16, bytes per element is 2.

What makes 2026 models interesting is that most of them don't use full attention in every layer, and the config files say exactly where they don't.

**Qwen3.6-35B-A3B** has 40 layers, but only 10 of them are full attention. The other 30 are Gated DeltaNet, a linear-attention layer that keeps a fixed-size state instead of a growing cache. The 10 attention layers use 2 KV heads of dimension 256. So:

```text
2 × 10 × 2 × 256 × 2 bytes = 20 KiB per token
32K tokens ≈ 640 MiB, 256K tokens ≈ 5 GiB
```

**Gemma 4 12B** has 48 layers. 40 are sliding-window attention with a 1024-token window, so their cache stops growing at 1024 tokens. 8 are global, with 1 KV head of dimension 512:

```text
sliding: 2 × 40 × 8 × 256 × 2 bytes × 1024 tokens ≈ 320 MiB, fixed
global:  2 × 8 × 1 × 512 × 2 bytes = 16 KiB per token
32K tokens ≈ 320 MiB + 512 MiB
```

For contrast, if all 48 layers were plain full attention with 8 heads of 256, the same 32K context would cost about 12 GiB. That's the whole budget, gone on cache alone. The hybrid layouts are what make long context possible on small machines at all.

These are upper bounds from the config. Gemma's global layers share keys and values according to the model card, so a runtime that exploits that could store about half of the global part. I don't know which runtimes do.

### Putting it together

Weights plus cache, at a 32K context, against a 10 GB budget:

<img src="/blog/what-fits-in-16gb-budget.svg" alt="Bar chart of weights plus 32K KV cache against a 10 GB budget line: Gemma 4 E4B Q4 and Gemma 4 12B Q4 fit under the line; Gemma 4 31B at 2-bit, Gemma 4 26B A4B at Q4 and Qwen3.6 35B A3B at Q4 go past it">

*Weights from the GGUF file sizes, cache from the configs at f16 and 32K tokens. The dashed line is my 10 GB assumption.*

- **Gemma 4 E4B** at Q4_K_M is about 5 GB of weights, with plenty of room for cache. Even Q8_0, at 8.19 GB, squeezes under the line with a short context.
- **Gemma 4 12B** at Q4_K_M is 7.12 GB, plus about 0.8 GB of cache at 32K. Roughly 8 GB. It fits, and 64K is still under 10.
- **Gemma 4 31B** doesn't fit at Q4. At its smallest 2-bit file, 8.53 GB, the bigger model's cache is bigger too: about 0.8 GB of sliding-window cache plus 80 KiB per token for its global layers, roughly 2.5 GiB at 32K. That comes to around 12 GB.
- **Gemma 4 26B A4B** and **Qwen3.6 35B A3B** don't fit at Q4. Their 2-bit files are around 10 to 11 GB before any cache.

So the honest shortlist for a 16GB Mac, from this family, is E4B and 12B. The MoE models are the ones that look like they should fit and don't.

### Why it seemed to fit in Ollama

If you've loaded a big model in Ollama and it worked, check the context. Ollama's [context length docs](https://github.com/ollama/ollama/blob/main/docs/context-length.mdx) say it defaults to a 4k context on machines with less than 24 GiB of VRAM, and that agents and coding tools "should be set to at least 64000 tokens." A model that fits at 4k can stop fitting at 64k.

`ollama ps` shows what you actually got:

```bash
ollama ps
# NAME   ID   SIZE   PROCESSOR   CONTEXT   UNTIL
```

`PROCESSOR` says whether the model is entirely on the GPU or split with the CPU, and `CONTEXT` shows the allocated window. If you raise the context and the processor column changes from `100% GPU` to a split, you've found your ceiling.

The cache itself can be shrunk. Ollama's [FAQ](https://github.com/ollama/ollama/blob/main/docs/faq.mdx) documents `OLLAMA_KV_CACHE_TYPE`, where `q8_0` uses about half the memory of `f16` and `q4_0` about a quarter, with a precision cost the docs call "small-medium" for q4. It applies to every model, and needs Flash Attention on.

### What's actually on my machine

The arithmetic is only useful if it changes what you download. Here's what I keep locally, through Ollama:

```bash
ollama list
# NAME                        ID              SIZE      MODIFIED
# mimo-v2.6:latest            0af2fcf0cdba    8.7 GB    3 weeks ago
# bonsai-2:latest             c8b5462f8688    3.2 GB    7 weeks ago
# qwen2.5-coder:7b            dae161e27b0e    4.7 GB    2 months ago
# mxbai-embed-large:latest    468836162de7    669 MB    5 months ago
```

And two GGUFs from Unsloth, pulled straight from Hugging Face:

| Model | Quant | File size | Parameters |
| :--- | :--- | :--- | :--- |
| [Gemma 4 12B](https://huggingface.co/unsloth/gemma-4-12B-it-GGUF) | Q4_K_M | 7.12 GB | 11.96B |
| [Inkling 2 Mini](https://huggingface.co/unsloth/Inkling-2-Mini-GGUF) | UD-Q2_K_XL | 9.14 GB | 26.2B (3.4B active) |

Read against the 10 GB budget:

- **Everything in `ollama list` fits on its own.** The `SIZE` column is the file on disk, not what's resident once loaded. Cache and buffers go on top, so `ollama ps` is still the number to trust.
- **mimo-v2.6** at 8.7 GB is the biggest of these. `ollama show` says it's a 9.4B-parameter model on the `qwen3_5` architecture, quantized to `nvfp4`, with vision, tools and thinking. Divide the file by the parameters and you get about 7.4 bits per weight, not 4. The same lesson as Q4_K_M: the label is not the budget. It advertises a 262,144-token context, but at 8.7 GB of weights it has the least room for cache of anything here. That's the one where I watch the `PROCESSOR` column when I raise the window.
- **qwen2.5-coder:7b** and **bonsai-2** are small enough that context is not the thing I worry about.
- **mxbai-embed-large** is 669 MB. That's small enough to stay loaded next to a chat model, which matters because Ollama keeps a model resident for a few minutes after you use it. Two big models back to back means one gets evicted.
- **Gemma 4 12B at Q4_K_M** is the pick from the table above, for the reason above: about 8 GB at 32K.
- **Inkling 2 Mini** is the "only 3B active" case from the top of this post. It's a mixture-of-experts model with 26.2B total parameters, and Thinking Machines' own [model card](https://huggingface.co/thinkingmachines/Inkling-2-Mini) asks for 32GB or more. The only way it gets onto a 16GB Mac is Unsloth's 2-bit dynamic quant, and even that is 9.14 GB, most of my budget before a single token of cache. Keep the context short. It's the edge of the machine, not a daily driver.

None of these numbers are new to the post. They're the same weights-plus-cache sum, applied to files I actually have.

### What I haven't checked

- **Speed.** None of this says how fast anything runs. A model can fit and still be slower than you'd like.
- **Quality at 2-bit.** I listed 2-bit files because they exist, not because they're good. I haven't evaluated any of them.
- **Runtime overhead.** Compute buffers, the vision encoder (about 550M parameters on the 31B and 26B), and the engine's own allocations all come on top. My numbers are a floor.
- **Muse Glimmer.** I wanted to include Meta's 30B open model, but I couldn't find a model card or config to read the numbers from, so it's not here.

Next time someone says "it's only 3B active," ask for the total.
