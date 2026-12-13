---
title: "Your local LLM server is listening, and so is malware"
description: The SANDWORM_MODE npm worm probed the ports Ollama and LM Studio listen on. What binding to localhost protects you from, what it doesn't, and how to check what your machine is actually exposing.
path: /blog/local-llm-server-is-listening
published: 2027-03-02T12:00:00.000Z
category: ai
cover: /blog/local-llm-server-is-listening.png
thumbnail: /blog/thumbnails/local-llm-server-is-listening.png
---

<img src="/blog/local-llm-server-is-listening.png" alt="Your local LLM server is listening: ports 11434 and 1234, and who can reach them">

Buried in the indicators of compromise for the SANDWORM_MODE npm worm is a list of five URLs:

```text
http://localhost:11434/api/tags
http://localhost:1234/v1/models
http://localhost:5000/v1/models
http://localhost:8000/v1/models
http://localhost:8080/v1/models
```

The first two are the default ports for Ollama and LM Studio, the two local model servers most Mac setups end up with. I've written about wiring apps to Ollama before, so I read Socket's [write-up](https://socket.dev/blog/sandworm-mode-npm-worm-ai-toolchain-poisoning) closely to see what the worm actually did with them, and then went back over how these servers are configured.

The short version: binding to localhost matters, but not against this.

### What the worm did with those ports

SANDWORM_MODE was a set of typosquatted npm packages, published in February 2026, that imitated names like Claude Code. Its loader ran at import time. A later stage, which Socket says waited at least 48 hours plus per-host jitter before running, probed for local LLM servers: Ollama, LM Studio, llama.cpp, vLLM and text-generation-webui.

According to Socket, it only probed. The write-up doesn't describe it running prompts or pulling models through those servers. A disabled part of the code had config for calling Ollama's `/api/generate`, but what shipped was a detection check. The same stage harvested API keys for nine LLM providers, including OpenAI, Anthropic and Google, from environment variables and `.env` files, and those went out with the exfiltrated data.

The probes went to `localhost`. That's the detail that matters. They ran on the infected machine itself.

(The same worm also planted a malicious MCP server in AI tool configs. That's a separate problem, and a bigger one. This post is only about the ports.)

### Localhost is a network boundary, not a process boundary

Ollama's [FAQ](https://github.com/ollama/ollama/blob/main/docs/faq.mdx) says it "binds 127.0.0.1 port 11434 by default." LM Studio's server also defaults to localhost. That's the right default, and it means another device on your Wi-Fi can't reach the API.

It does nothing against code already running on your machine. A process on your Mac can open `localhost:11434` just as easily as your editor can. Neither Ollama nor LM Studio requires authentication by default, so any local process that finds the port can list your models, run prompts on your hardware, and on Ollama, pull or delete models.

So there are two different threats, and they need different fixes:

- **Something on the network** reaching a server you didn't mean to share. Bind address, firewall and authentication fix this.
- **Something on your machine** talking to a server that trusts every local caller. Bind address doesn't help. What helps is not running a malicious package in the first place, not leaving servers up when you aren't using them, and not keeping secrets where an install script can read them.

<img src="/blog/local-llm-server-is-listening-boundary.svg" alt="Diagram: a Mac running a model server (Ollama on 11434, LM Studio on 1234). A malicious npm package running inside the Mac reaches it. A phone on the same Wi-Fi is blocked by the localhost bind, but gets through if the server binds 0.0.0.0. A web page in the browser reaches localhost only through DNS rebinding or allowed origins">

*Binding to 127.0.0.1 stops the phone. It never stopped the worm.*

### How a local server ends up on the network

The worm needed no exposure. Other attackers do, and it usually comes from one of these:

- **Following the FAQ example verbatim.** Ollama's FAQ shows how to set environment variables on macOS with `launchctl setenv OLLAMA_HOST "0.0.0.0:11434"`. That's an example of the mechanism, but it's also the exact line that puts the API on every interface.
- **Docker port publishing.** Ollama's [Docker docs](https://github.com/ollama/ollama/blob/main/docs/docker.mdx) use `-p 11434:11434`. Docker publishes that on all host interfaces unless you give it an address.
- **Tunnels.** The FAQ also documents `ngrok http 11434` and `cloudflared tunnel`. Those put an unauthenticated API on a public URL. Ollama itself has no auth to fall back on.
- **LM Studio's "Serve on Local Network".** Its [docs](https://lmstudio.ai/docs/developer/core/server/serve-on-network) say the server then "binds to a non-localhost address," and warn: "Any bind other than `127.0.0.1` exposes the server beyond `localhost`; we recommend enabling authentication." Authentication is a separate toggle, off by default, and needs LM Studio 0.4.0 or newer.
- **Your browser.** A web page can't freely call `localhost`, but "can't freely" has had holes. NCC Group's [advisory for CVE-2024-28224](https://www.nccgroup.com/research/technical-advisory-ollama-dns-rebinding-attack-cve-2024-28224/) showed DNS rebinding giving a remote site full access to the Ollama API on a machine that never exposed it. It was fixed in Ollama 0.1.29. The general lesson stays: be careful widening `OLLAMA_ORIGINS`, which controls which web origins Ollama accepts.

### Checking what's listening

You don't have to guess. On macOS, list every TCP socket in the listening state:

```bash
lsof -nP -iTCP -sTCP:LISTEN | grep -E ':(11434|1234|5000|8000|8080) '
```

Read the address column:

- `127.0.0.1:11434` or `[::1]:11434` means localhost only.
- `*:11434` or `0.0.0.0:11434` means every interface. Anything on your network can reach it.

Then check where a bad bind might be coming from:

```bash
launchctl getenv OLLAMA_HOST     # set for the Ollama app?
echo "$OLLAMA_HOST"              # set in your shell?
docker ps --format '{{.Names}}\t{{.Ports}}' | grep -E '11434|1234'
```

A Docker mapping that shows `0.0.0.0:11434->11434/tcp` is published everywhere. The real test is from another device on the same network:

```bash
curl -s --max-time 3 http://<your-mac-lan-ip>:11434/api/tags
curl -s --max-time 3 http://<your-mac-lan-ip>:1234/v1/models
```

If either returns JSON, so would anyone else's request.

### Locking it down

For network exposure:

- **Ollama:** leave `OLLAMA_HOST` unset, or set it to `127.0.0.1:11434`. If you set it with `launchctl`, `launchctl unsetenv OLLAMA_HOST` and restart the app.
- **Docker:** publish to loopback only, with `-p 127.0.0.1:11434:11434`.
- **LM Studio:** keep Serve on Local Network off unless you need it. If you turn it on, turn on Require Authentication in the same settings page.
- **Remote access:** if you need it, put something with authentication in front, rather than a bare tunnel to the API.

For local callers, the honest list is shorter:

- **Don't leave servers up.** If you aren't using a model, quit the Ollama app, or run `lms server stop`. A server that isn't listening can't be probed.
- **Keep provider keys out of project `.env` files** where possible, and rotate them if you ever install something suspicious. SANDWORM harvested exactly those.
- **Treat installs as the real boundary.** Everything in this section is damage limitation. The worm got its access when someone installed a package with a name one letter off.

### What I haven't verified

- **Exposure numbers.** I haven't scanned anything, and I'm not quoting counts of exposed servers from elsewhere.
- **LM Studio's exact bind.** Its docs say "a non-localhost address" and show `lms server start --bind 0.0.0.0` for the CLI. I haven't checked which address the GUI toggle picks.
- **The macOS firewall.** It may prompt or block incoming connections depending on your settings. I wouldn't rely on it as the only layer.

Localhost keeps out strangers. It was never meant to keep out the code you installed yourself.
