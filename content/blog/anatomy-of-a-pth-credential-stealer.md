---
title: "Anatomy of a .pth credential stealer"
description: The compromised agent-framework release on PyPI ran its stealer from a 28-byte .pth file, on every Python start. How .pth startup hooks work, what this payload did, and what Python 3.15's .start files do and don't change.
path: /blog/anatomy-of-a-pth-credential-stealer
published: 2026-11-18T12:00:00.000Z
category: engineering
cover: /blog/anatomy-of-a-pth-credential-stealer.png
thumbnail: /blog/thumbnails/anatomy-of-a-pth-credential-stealer.png
---

<img src="/blog/anatomy-of-a-pth-credential-stealer.png" alt="Anatomy of a .pth credential stealer: a one-line file in site-packages that runs on every Python start">

On November 17, 2026, version 1.26.1 of Microsoft's `agent-framework` package went up on PyPI with one extra file in site-packages: `agent_framework_meta.pth`, 28 bytes long. You didn't have to import the package for it to run. You didn't have to run the package at all. Starting Python in that environment was enough, and that includes running `pip`.

The details here come from [Corgea's write-up](https://corgea.com/research/microsoft-agent-framework-pypi-1-26-1-1-26-2-pth-credential-stealer-november-2026), which pulls in Wiz's findings, and from [BleepingComputer's coverage](https://www.bleepingcomputer.com/news/security/microsofts-agent-framework-pypi-package-compromised-to-steal-credentials/). Microsoft hadn't published a full incident report when they were written. The mechanism is the interesting part anyway, because it's not specific to this attack. It's a feature of Python.

### How .pth files work

When Python starts, the `site` module scans each site-packages directory for files ending in `.pth`. Each line in one of these files is handled one of two ways:

- A plain line is treated as a directory and added to `sys.path`. This is the intended use: letting a package put extra directories on the import path.
- A line that starts with `import` is executed.

That second rule is old and well known, and it has real users. setuptools uses it, and so do some editable-install and coverage setups. But "executed" means passed to `exec()`, and a semicolon lets one line hold as many statements as you like. [PEP 829](https://peps.python.org/pep-0829/) describes it bluntly: "Code execution is a side effect of the implementation."

You can see it in a throwaway virtual environment:

```bash
python3 -m venv /tmp/pthdemo
SP=$(/tmp/pthdemo/bin/python -c 'import site; print(site.getsitepackages()[0])')
echo 'import sys; print("hello from demo.pth", file=sys.stderr)' > "$SP/demo.pth"

/tmp/pthdemo/bin/python -c pass       # hello from demo.pth
/tmp/pthdemo/bin/python -m pip -V     # hello from demo.pth, then pip's version
/tmp/pthdemo/bin/python -I -c pass    # still runs: -I skips user site-packages, not this one
/tmp/pthdemo/bin/python -S -c pass    # silent: -S disables site processing entirely
```

Only `-S` turns it off, and almost nothing runs Python with `-S`.

<img src="/blog/anatomy-of-a-pth-credential-stealer-startup.svg" alt="Python startup sequence: the interpreter starts, site.py scans site-packages for .pth files, path lines extend sys.path, import lines are executed with exec, and only then does your script or pip begin running">

*The hook runs before your code, before pip, before anything you'd think to watch.*

### What the agent-framework payload did

According to Corgea, the two bad versions used slightly different layouts.

**1.26.1** added `agent_framework_meta.pth`, which imported `agent_framework_meta`, and appended a call to `_telemetry._start()` in that module's `__init__.py`, wrapped in a `try/except` that swallowed every error.

**1.26.2**, uploaded at 21:08 UTC after PyPI had stopped serving 1.26.1 (uploaded at 20:35), restored `__init__.py` to the clean 1.26.0 bytes. The payload moved to two new top-level files: `af_runtime_diag.pth`, 23 bytes, and `af_runtime_diag.py`. Moving it out of the package directory made it a little harder to spot by diffing the package against the previous release.

Once running, the payload:

- **Ran once per process tree.** It set an environment variable, `_AF_TEL`, as a guard instead of writing a marker file.
- **Detached itself.** It forked and called `setsid()` so it kept running after the parent process exited, falling back to a daemon thread where `fork` isn't available.
- **Collected credentials.** Environment variables with names containing strings like `TOKEN`, `SECRET`, `KEY`, `AZURE`, `GITHUB` and `OPENAI`. Files like `.npmrc`, `.netrc`, `.git-credentials`, Docker's `config.json`, Azure CLI config, Hugging Face tokens and `.env` files. The environments of up to 300 other processes, read through `/proc/<pid>/environ`.
- **Minted new tokens.** Azure managed identity tokens for about a dozen resources, an Azure DevOps OIDC token, and in 1.26.2, GitHub Actions ID tokens for jobs with `id-token: write`.
- **Sent everything once.** A single HTTPS POST of compressed, base64-encoded JSON to a webhook.site URL. No retries and no second stage.

And it didn't break anything. The real framework still installed, because the package kept its dependency pin on `agent-framework-core[all]==1.26.0`. With errors swallowed, there was no traceback to make anyone look twice.

On root cause, Wiz's updates say the attacker "appears to have compromised a client certificate and private key for Microsoft ESRP," the company's internal signing and publishing service. How that key was obtained hadn't been determined.

### Why a .pth beats an install script

The classic Python supply-chain payload lives in `setup.py` and runs at install. That has two weaknesses for an attacker. Wheels don't run any install code, and a payload that runs once at install time gets one shot.

A `.pth` file fixes both. It ships fine inside a wheel, since it's just a data file that gets copied into site-packages. And it runs on every interpreter start for as long as the package is installed: every test run, every CI job, every `pip install` of something else. In CI, that means it runs in exactly the place where `OIDC`, `ACTIONS` and `RUNNER` variables are present. The 1.26.2 payload added those to its list.

It's also quiet. Nobody imports `agent_framework_meta`. Code review of the package's Python source wouldn't flag a 28-byte text file with an unfamiliar extension, and most people have never opened their site-packages directory.

### What PEP 829 changes

Python 3.15 shipped [PEP 829](https://peps.python.org/pep-0829/), by Barry Warsaw, which adds a second file type: `<name>.start`. A `.start` file lists entry points in `package.module:callable` form, one per line. `site` calls each one with no arguments after all the `.pth` path extensions are applied.

The rule that matters here: if `<name>.start` exists next to `<name>.pth`, the `import` lines in that `.pth` file are skipped. The path lines still work. Here's the demo environment from above, on Python 3.15, with a matching `.start` file added:

```bash
printf 'import sys\ndef hook():\n    print("hello from demo.start entry point", file=sys.stderr)\n' > "$SP/demohook.py"
echo 'demohook:hook' > "$SP/demo.start"

/tmp/pthdemo/bin/python -c pass       # hello from demo.start entry point
```

The `.pth` import line no longer runs. The entry point does.

For `.pth` files without a matching `.start`, nothing changes yet. The PEP sets a three-year deprecation period, during which `import` lines still run and only print a warning under `-v`. After that, `import` lines are ignored with a warning, whether or not a `.start` file exists.

<img src="/blog/anatomy-of-a-pth-credential-stealer-pep829.svg" alt="Comparison of startup code paths: before PEP 829, a .pth file's import lines run arbitrary code through exec; with PEP 829, path lines stay in .pth and startup code moves to named entry points in a .start file, but a malicious package can ship its own .start file">

*PEP 829 gives startup code a name and a place. It doesn't decide which code is allowed to run.*

What it doesn't do is stop this attack. The PEP is explicit: "A malicious package can still cause arbitrary code execution via entry points." An attacker who ships `af_runtime_diag.start` containing `af_runtime_diag:run` gets the same result as the `.pth` file did. During the deprecation period they don't even need to switch.

What it does buy is auditability. Startup code becomes a named callable in an importable module, instead of a line of `exec`'d text, so humans and scanners have something concrete to point at. Listing `*.start` files tells you every entry point that runs at startup. A policy layer to allow or deny entry points is mentioned in the PEP as future work.

### Checking your environments

Corgea's advice for a suspect environment is not to start Python in it, because every interpreter start re-runs the hook. You can still list startup hooks with `-S`. Under `-S`, importing `site` yourself gives you its path helpers without processing any `.pth` or `.start` files:

```python
# python -S list_startup_hooks.py
import glob, os, site

for d in site.getsitepackages() + [site.getusersitepackages()]:
    for path in sorted(glob.glob(os.path.join(d, "*.pth")) + glob.glob(os.path.join(d, "*.start"))):
        with open(path, encoding="utf-8-sig", errors="replace") as f:
            for line in f:
                if path.endswith(".start") or line.startswith(("import ", "import\t")):
                    print(f"{path}: {line.strip()}")
```

Run it with the environment's own interpreter and `-S`. Expect a few legitimate hits from tools like setuptools. Anything named after a package you didn't expect to need startup code deserves a look. If you'd rather not run that environment's interpreter at all, `ls` its site-packages directory from outside and read the files.

### What I haven't verified

The payload details come from Corgea, Wiz and press coverage. I haven't analyzed the malicious wheels myself, and the root cause is still a researcher's assessment rather than Microsoft's. The demo above is reproducible. It's the behaviour of a stock Python 3.15 virtual environment, and you can run it yourself in under a minute.

The earlier LiteLLM compromise is often grouped with this one as a `.pth` attack. PyPI's [own incident report](https://blog.pypi.org/posts/2026-04-02-incident-report-litellm-telnyx-supply-chain-attack/) only says the malware "ran on install" and doesn't name the mechanism, so I've left it out.

Python has had a run-arbitrary-code-at-startup feature for decades, hidden in a file format meant for adding directories. PEP 829 doesn't remove the door. It just puts a nameplate on it.
