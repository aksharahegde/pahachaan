---
title: "Lazy imports in Python 3.15 for a slow CLI"
description: Python 3.15 adds a lazy keyword for imports. I tried it on lci, a CLI that still supports 3.11, and found the one rule about __lazy_modules__ that the docs make easy to miss.
path: /blog/lazy-imports-python-3-15
published: 2027-03-17T12:00:00.000Z
category: engineering
cover: /blog/lazy-imports-python-3-15.png
thumbnail: /blog/thumbnails/lazy-imports-python-3-15.png
---

<img src="/blog/lazy-imports-python-3-15.png" alt="Lazy imports in Python 3.15: a CLI's version command no longer loading asyncio or http.server">

`lci version` prints three lines: the package version, the act version and the image tag. To do that, it imports `asyncio` and `http.server`.

Nothing about printing a version needs an event loop or a web server. They come in because `cli.py` in [lci](https://github.com/aksharahegde/local-act-ci) imports every subcommand's module at the top of the file, and two of those modules are heavy. `mcp_server` pulls in `asyncio`. The dashboard module pulls in `http.server`. Python runs every top-level import before `main()` gets a chance to look at `argv`.

I'd already worked around the worst case by hand. The `mcp` package itself is imported inside `build_server()`, so people who never run `lci mcp` never load it. That's the pre-3.15 way to be lazy: move the import into a function and lose it from the top of the file.

[Python 3.15](https://docs.python.org/3.15/whatsnew/3.15.html), released in October 2026, has a proper version of that. Here's how it works, and the one place it surprised me.

### Measure first

Before changing any import, find out which ones cost something. `-X importtime` prints one line per module to stderr:

```bash
python -X importtime -m local_ci_act version 2>&1 >/dev/null | tail -25
```

Each line has two numbers in microseconds: `self` is that module's own time, and `cumulative` includes everything it imported. Indentation shows the tree. Sort by the second column, or `grep` for the names you suspect, and the expensive branches stand out.

For `lci version` on Python 3.15, the tree showed `asyncio` nested under `local_ci_act.mcp_server`, and `http.server` under `local_ci_act.server`. I'm not going to quote the timings. They depend on the machine, the disk cache and whether this is the first run, and you should measure your own CLI anyway. What matters is the shape: which modules load that the command never uses.

### The lazy keyword

[PEP 810](https://peps.python.org/pep-0810/) adds `lazy` as a soft keyword:

```python
lazy import json
lazy from pathlib import Path
```

The name is bound to a lightweight proxy. The real import happens the first time the name is used, and after that it's a normal module object. For lci, the change would be two lines:

```python
from local_ci_act import __version__
lazy from local_ci_act import mcp_server
lazy from local_ci_act.server import serve
```

With that on 3.15, `-X importtime` for `lci version` no longer lists `asyncio`, `http.server`, or either of the two lci modules. `lci mcp` still loads them, at the moment it touches `mcp_server`.

<img src="/blog/lazy-imports-python-3-15-flow.svg" alt="Eager versus lazy import for lci version: eagerly, cli.py imports mcp_server which imports asyncio, and server which imports http.server, before main runs; with lazy imports, both names are proxies, lci version prints and exits without loading them, and lci mcp loads mcp_server on first use">

*Same file, same commands. Lazy moves the cost to the first command that actually uses the module.*

Errors move too. A lazy import of a module that doesn't exist won't fail at the import line. It raises `ModuleNotFoundError` where the name is first used, and the docs say the traceback includes both places. That's mostly fine, but it means a typo in an import is now a runtime error in one code path instead of a startup error in all of them. Tests that exercise each subcommand matter more.

There are a few restrictions. `lazy` is only allowed at module scope, so it's a `SyntaxError` inside a function or a class body, and inside `try`/`except`. That last one rules out the classic `try: import fast_json except ImportError: import json` fallback. Star imports and `__future__` imports can't be lazy either. A `with` block at module level was accepted when I tried it.

### The catch for anything that still supports 3.11

lci declares `requires-python = ">=3.11"`. On anything before 3.15, `lazy import` is a syntax error, so the whole module fails to load. I can't use the keyword without dropping four Python versions.

That's what `__lazy_modules__` is for. You put module names in a list at the top of the file, and on 3.15 the matching regular imports become lazy. PEP 810 says that on earlier versions "the declaration is ignored, leaving imports eager". So older Pythons behave exactly as before, and 3.15 gets the benefit:

```python
__lazy_modules__ = ["json", "pathlib"]

import json   # lazy on 3.15+, eager before
import os     # always eager
```

### The gotcha: it matches the module, not the name

My first attempt for lci was the obvious one:

```python
__lazy_modules__ = ["local_ci_act.mcp_server", "local_ci_act.server"]
```

Running `-X importtime` again, the dashboard module went lazy. `mcp_server` and `asyncio` were still there.

The difference is in how each one is imported:

```python
from local_ci_act import __version__, mcp_server   # module: "local_ci_act"
from local_ci_act.server import serve              # module: "local_ci_act.server"
```

`__lazy_modules__` is matched against the module in the `from` clause, not the names you bind. The first line imports the package `local_ci_act` and pulls `mcp_server` out of it, so the entry `"local_ci_act.mcp_server"` never matches. Listing `"local_ci_act"` instead made `mcp_server` lazy and left the dashboard eager. Listing both worked:

```python
__lazy_modules__ = ["local_ci_act", "local_ci_act.server"]
```

<img src="/blog/lazy-imports-python-3-15-match.svg" alt="How __lazy_modules__ matches: the entry local_ci_act.server matches from local_ci_act.server import serve, but the entry local_ci_act.mcp_server does not match from local_ci_act import mcp_server, because that statement's module is local_ci_act; listing both local_ci_act and local_ci_act.server makes both lazy">

*Three attempts on lci's `cli.py`. Only the `from` clause counts.*

The cleaner fix is to change the import so the module you want lazy is the one named, like `from local_ci_act.mcp_server import build_server`, and list that. Either way, check with `-X importtime` after the change. The list fails silently when it doesn't match.

### Turning it on everywhere

There's also a global switch. `-X lazy_imports=all` or `PYTHON_LAZY_IMPORTS=all` makes every eligible module-scope import lazy. `normal`, the default, only respects `lazy` and `__lazy_modules__`. You can narrow `all` with a filter that decides per import:

```python
import sys

def only_mine(importing, imported, fromlist):
    return imported.startswith("myapp.")

sys.set_lazy_imports_filter(only_mine)
sys.set_lazy_imports("all")
```

I'd use `all` as an experiment, not a setting to ship. Run your test suite with `PYTHON_LAZY_IMPORTS=all`, and anything that breaks is something that depended on an import happening early. That's useful to know before you mark imports lazy one at a time.

### What can break

The PEP is direct about the main risk: modules with import-time side effects. The usual case is a registry. Plugins register themselves through a decorator or `__init_subclass__` when their module is imported, and some other code later reads the registry. If the import is lazy and nothing touches the name, the module never runs and the registry is empty. The PEP's recommended fix is an explicit discovery function that does the imports on purpose.

Two smaller things. `globals()` and a module's `__dict__` return the raw proxies without resolving them, so code that walks a namespace will see them. The proxy type is `types.LazyImportType` if you need to detect one. And annotations don't trigger loading: with `lazy from decimal import Decimal` and a function annotated with `Decimal`, `decimal` stayed out of `sys.modules` until something actually used it.

### What I haven't done

I haven't committed any of this to lci. The experiments above ran on a clone with Python 3.15.3, and they changed which modules load, which I checked with `-X importtime`. I didn't benchmark the result, so I'm not claiming a startup number. PEP 810 says lazy imports "can reduce startup time by 50-70% in practice", but doesn't say whose practice, so I wouldn't plan around that figure either. Measure your own CLI before and after.

The lazy keyword is the easy part. Knowing which name `__lazy_modules__` is matching is the part worth testing.
