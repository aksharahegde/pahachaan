---
title: "MLX, llama.cpp and Ollama: a map of local inference on Apple Silicon"
description: Ollama, LM Studio and llama.cpp all run models on a Mac, but underneath there are really two engines. Who builds what, how Ollama picks between them, how M5 Neural Accelerators get used, and how to check which engine is running.
path: /blog/apple-silicon-local-inference-map
published: 2027-02-28T12:00:00.000Z
category: ai
cover: /blog/apple-silicon-local-inference-map.png
thumbnail: /blog/thumbnails/apple-silicon-local-inference-map.png
---

<img src="/blog/apple-silicon-local-inference-map.png" alt="A map of local inference on Apple Silicon: Ollama, LM Studio and llama.cpp front ends over the MLX and llama.cpp engines">

You can run a local model on a Mac through Ollama, LM Studio, or llama.cpp directly, and most people pick whichever they installed first. What's harder to see is which engine is doing the work underneath. That matters more than it used to. It decides which file format you download, which features you get, and whether the newer chips' hardware is even being used.

I went through the source and release notes of each project to draw the map for myself. This is that map, plus the commands to check what's actually running on your machine. There are no benchmarks here. Where I quote a speed number, it's the vendor's.

### Two engines, several front ends

Strip away the apps and there are two inference engines that matter on Apple Silicon.

**MLX** is Apple's own. The [ml-explore/mlx](https://github.com/ml-explore/mlx) repo describes it as "an array framework for Apple silicon", MIT-licensed, with [mlx-lm](https://github.com/ml-explore/mlx-lm) on top for running and fine-tuning language models. MLX models are usually distributed as safetensors files with MLX-specific quantization.

**llama.cpp** comes from [ggml-org](https://github.com/ggml-org/llama.cpp), also MIT. It's C/C++ on top of the ggml tensor library, it runs on almost everything, and on a Mac it uses a Metal backend. Its models are GGUF files, the `Q4_K_M` and friends you see on Hugging Face.

Everything else is a front end that ships one or both of these.

<img src="/blog/apple-silicon-local-inference-map-stack.svg" alt="Layered diagram: front ends Ollama, LM Studio, llama-server and mlx_lm at the top; engines llama.cpp with ggml reading GGUF and MLX reading safetensors in the middle; Metal and Metal 4 TensorOps below; the Apple Silicon GPU with M5 Neural Accelerators at the bottom">

*Ollama and LM Studio each sit on top of both engines. Which one you get depends on the model file.*

### Ollama ships both, and the file decides

Ollama's repo pins both engines at the root: a `LLAMA_CPP_VERSION` file (currently `b13085`) and an `MLX_VERSION` file with an MLX commit hash.

The MLX side arrived in stages. Ollama's [March 30 post](https://ollama.com/blog/mlx) previewed an MLX-powered engine for Apple Silicon with a single supported model, and said "Please make sure you have a Mac with more than 32GB of unified memory." Then [v0.40.0](https://github.com/ollama/ollama/releases/tag/v0.40.0), on September 25, made it the default:

> In this release, on Apple Silicon devices, model architectures supported by the MLX runtime will automatically run on MLX.

"Supported architectures" is doing a lot of work there. The way Ollama actually decides is simpler than it sounds. In `server/images.go`:

```go
func (m *Model) IsMLX() bool {
	return m.Config.ModelFormat == "safetensors"
}
```

The scheduler in `server/sched.go` sends MLX models to the MLX runner and everything else to the llama.cpp path. The comment in `llm/server.go` says "All GGUF models are served via the upstream llama-server subprocess." So if you pull a GGUF, you get llama.cpp. If you pull a model packaged as safetensors for MLX, you get MLX. The tag usually gives it away: the release notes use names like `qwen3.8:27b-mlx` and `muse-glimmer:30b-mlx`.

The other direction changed too. Since [v0.34.1](https://github.com/ollama/ollama/releases/tag/v0.34.1), MLX safetensors support in `ollama create` is no longer experimental, and "GGUF model creation now requires using llama.cpp tooling for safetensor conversion and quantization."

<img src="/blog/apple-silicon-local-inference-map-ollama.svg" alt="Flow: ollama run model, then Ollama checks the model format. safetensors goes to the MLX runner, runner mlx. GGUF goes to a llama-server subprocess, runner llamacpp">

*How Ollama routes a model since v0.40.0, read from the scheduler source.*

### LM Studio swaps runtimes

LM Studio takes the same two engines and treats them as swappable runtimes. Its MLX side is [lmstudio-ai/mlx-engine](https://github.com/lmstudio-ai/mlx-engine), MIT, which the README says is built with mlx-lm, Outlines for structured output, and mlx-vlm for vision models. It has shipped pre-bundled in LM Studio for Mac since 0.3.4. GGUF models go through LM Studio's llama.cpp runtime instead.

Runtimes update separately from the app, and the [`lms runtime`](https://lmstudio.ai/docs/cli/runtime/runtime) CLI lists, downloads, selects and removes them. That's handy, but it also means "LM Studio version X" doesn't tell you which engine version is running.

### How the M5 Neural Accelerators get used

The M5 generation added Neural Accelerators to the GPU, and neither engine uses them by magic.

Apple's [MLX on M5 research post](https://machinelearning.apple.com/research/exploring-llms-mlx-m5) says the accelerators "provide dedicated matrix-multiplication operations," and that MLX reaches them through "the Tensor Operations (TensorOps) and Metal Performance Primitives framework introduced with Metal 4." A footnote adds that MLX "requires macOS 26.2 or later" for that path. The same post explains where it helps: the first token is compute-bound and "takes full advantage of the Neural Accelerators," while generating later tokens is "bounded by memory bandwidth." Apple reports up to 4x faster time to first token than M4 and 19 to 27 percent faster generation. Those are Apple's numbers on Apple's tests.

llama.cpp reaches the same hardware through the same Metal 4 tensor API. In [`ggml-metal-device.m`](https://github.com/ggml-org/llama.cpp/blob/master/ggml/src/ggml-metal/ggml-metal-device.m), the tensor API is enabled by default for M5 and A19 and newer, and the log says "tensor API disabled for pre-M5 and pre-A19 devices" otherwise. The tensor kernels live in a separate `ggml-tensor.metallib`. If a build doesn't include it, the log says so and the tensor path is switched off.

That last detail is why packaging matters. There's an [open LM Studio issue](https://github.com/lmstudio-ai/lmstudio-bug-tracker/issues/2040) reporting that one version of its llama.cpp runtime never enables the tensor API on M5 Macs while its MLX pack does. I can't confirm it, but it's a good example of the general point: the upstream engine supporting something doesn't mean the copy inside your app turns it on.

### Checking which engine is running

All of these are things you can run yourself.

**Ollama.** Load a model, then ask the API what's in memory:

```bash
curl -s http://localhost:11434/api/ps \
  | jq '.models[] | {name, format: .details.format, runner, size_vram}'
```

`details.format` is `gguf` or `safetensors`. Recent versions also include a `runner` field (`mlx`, `ggml` or `llamacpp`, per the constants in `manifest/manifest.go`). It's omitted when empty, so don't panic if older builds don't show it. The server log at `~/.ollama/logs/server.log` prints `using llama-server for model` when a GGUF is loaded through llama.cpp.

**llama.cpp.** The Metal backend prints the device's capabilities when it starts:

```bash
llama-cli -m model.gguf -p hi -n 1 2>&1 \
  | grep -E 'has tensor|recommendedMaxWorkingSetSize|tensor API'
```

On an M5 you want `has tensor = true`. On anything older, `false` is expected.

**LM Studio.** `lms runtime ls` shows the installed runtimes and which one is selected. The model's format tells you which side it'll use: GGUF for llama.cpp, MLX for mlx-engine.

### What the map doesn't tell you

- **Which is faster for you.** The engines trade places by model, quantization and chip, and both change every few weeks. I haven't run a comparison, and I'd distrust any that's more than a couple of releases old.
- **What the MLX default means on 16GB.** The March preview asked for more than 32GB. The v0.40.0 release notes don't repeat that, and I haven't found a current doc that states a minimum. On a 16GB Mac, check `ollama ps` after loading rather than assuming.
- **Model coverage.** Which architectures Ollama runs on MLX grows release by release. The release notes are the only reliable list.
- **MLX outside the Mac.** Ollama's v0.40.4 notes mention Gemma 4 prefill improvements "on NVIDIA GPUs with the MLX runner." I haven't looked into how far that goes.

Two engines, several wrappers, and one file extension that decides which you get.
