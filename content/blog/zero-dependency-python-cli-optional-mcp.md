---
title: "A zero-dependency Python CLI with an optional MCP extra"
description: lci's core runs on the Python standard library alone, including its dashboard. The one feature that needs a third-party package, the MCP server, is an extra imported in exactly one function. Here's what that rule bought and what it cost.
path: /blog/zero-dependency-python-cli-optional-mcp
published: 2027-01-06T12:00:00.000Z
category: engineering
cover: /blog/zero-dependency-python-cli-optional-mcp.png
thumbnail: /blog/thumbnails/zero-dependency-python-cli-optional-mcp.png
---

<img src="/blog/zero-dependency-python-cli-optional-mcp.png" alt="dependencies = []: a Python CLI built on the standard library, with MCP as an optional extra">

This is the line in [lci](https://github.com/aksharahegde/local-act-ci)'s `pyproject.toml` that shaped most of the code:

```toml
dependencies = []
```

lci runs your GitHub Actions workflows locally through act in Docker, records every run to SQLite, and serves the history through a CLI, a local dashboard and an MCP server for coding agents. That's a CLI, a database, a subprocess pump, a web server and an agent integration. All of it except the MCP server is built on the Python standard library.

The rule is written down in the contributing guide: "Core imports the standard library only. `mcp` is imported lazily inside `mcp_server.py`." This post is about what that rule looked like in practice, and what it cost.

### Why no dependencies

lci isn't a neutral tool. The act container it starts mounts the Docker socket, which is root-equivalent on your machine. It reads a repository's `.secrets` file to redact logs. It stores every log your workflows produce. Anything lci imports runs with all of that in reach.

Every dependency is someone else's release process sitting in that position. With `dependencies = []`, installing lci pulls one wheel and nothing else. There's no transitive tree to audit, no lockfile to keep in step with users' environments, and no version conflict when someone installs it next to other tools. `uv tool install local-ci-act` gives you exactly the code in the repo.

The same thinking runs through the rest of the supply chain. The act binary is checked against pinned SHA-256 values and the base images are pinned by digest. Keeping the Python side empty is the cheapest part of that.

### What the standard library covered

More than I expected going in. Here's what each part of lci uses:

- **CLI:** `argparse`, with subcommands for `run`, `runs`, `show`, `logs`, `ui`, `mcp` and the rest.
- **Config:** `tomllib`. This is why lci needs Python 3.11 or newer. `tomllib` landed in 3.11, and reading TOML was not worth a dependency to support older versions.
- **Storage:** `sqlite3` in WAL mode, with a small `schema_version` table for migrations.
- **Running act:** `subprocess` to spawn `docker run`, and `selectors` to read stdout and stderr together without threads.
- **Dashboard:** `http.server.ThreadingHTTPServer`, with the HTML, CSS and JavaScript shipped inside the package and read with `importlib.resources`.
- **Auth:** `secrets.token_urlsafe` for the dashboard token, `hmac.compare_digest` to check it.
- **Locking:** `fcntl.flock`, so the MCP server allows only one active run per repository.

None of these is exciting, which is the point. They're all documented, they all ship with every Python install, and they change on Python's schedule, not a maintainer's.

### One import, in one function

The MCP server was the exception. Writing an MCP server by hand means implementing the protocol, and the official [`mcp`](https://pypi.org/project/mcp/) package exists for exactly that. So it's an optional extra:

```toml
[project.optional-dependencies]
mcp = ["mcp>=1.23.0,<2"]
```

The trick is keeping that optional at import time, not just at install time. If `cli.py` imported `mcp` at the top, every `lci run` would crash on a plain install. So the code is split in two:

- `mcp_tools.py` holds the six tools as plain functions: input validation, the run lock, log slicing, redaction. It never imports `mcp`, so the tests exercise all of it without the extra installed.
- `mcp_server.py` is the only file that touches `mcp`. The type import is behind `TYPE_CHECKING`, and the real import happens inside the function that builds the server.

```python
def main(root: Path) -> int:
    try:
        import mcp  # noqa: F401
    except ImportError:
        print(MISSING_EXTRA, file=sys.stderr)
        return 2
    ws = Workspace(root=root, paths=resolve_paths(), lci_argv=[sys.executable, "-m", "local_ci_act"])
    build_server(ws).run(transport="stdio")
    return 0
```

Run `lci mcp` without the extra and you get one line telling you how to install it: `uv tool install 'local-ci-act[mcp]'`. Everything else works as before.

There's a second detail that makes the extra painless for agent users. The configs that `lci setup --agent` prints don't call your installed `lci`. They call `uvx --from 'local-ci-act[mcp]' lci mcp`, so the agent gets an environment with the extra whether or not you installed it yourself.

<img src="/blog/zero-dependency-python-cli-optional-mcp-imports.svg" alt="Import graph: cli.py, recorder, parser, store, server and mcp_tools import only the standard library; mcp_server.py imports mcp lazily inside main and build_server; agent configs launch it through uvx with the mcp extra">

*Only one box imports anything outside the standard library, and only when `lci mcp` runs.*

### A dashboard on http.server

`http.server` has a reputation as a toy, and for public traffic it is one. For a dashboard that one person opens on their own machine, it's enough, with a few additions.

`ThreadingHTTPServer` starts a thread per connection and has no limit, so lci's subclass adds one: a bounded semaphore of 64 slots, and connections beyond that are closed instead of queued. Each handler has a 15-second timeout so an idle connection can't hold a thread forever. Every response sends a Content Security Policy, `nosniff` and `no-store`. The page itself is one static HTML file and one JavaScript file that polls the run list and the log tail.

The server runs as a detached background process, started by `lci ui` with `start_new_session=True`, and it writes its pid, port and token to files in lci's data directory. `lci ui` reads them to reuse a running server instead of starting a second one.

### 127.0.0.1 isn't a permission system

Before the token, the dashboard bound to `127.0.0.1` and checked two things: the `Host` header had to be `127.0.0.1:<port>` or `localhost:<port>`, which blocks DNS rebinding, and POST requests needed an `X-Act-UI: 1` header, which a cross-site form can't add.

That keeps out web pages. It doesn't keep out other processes on the same machine, or other users on a shared one. Anyone who could reach the port could read your logs, re-run a workflow or delete history. So 0.1.0 added a per-start bearer token:

1. The server generates `secrets.token_urlsafe(32)` when it starts, and writes it to `server.token` with mode `0600` before it writes the port file, so `lci ui` never finds a port without a token.
2. `lci ui` builds `http://127.0.0.1:<port>/#token=<token>`. The token is in the fragment, which browsers never send to the server, so it can't end up in a request log or a `Referer` header.
3. The page moves the token into `sessionStorage`, strips it from the address bar with `history.replaceState`, and sends `Authorization: Bearer <token>` on every API call.
4. The server checks it with `hmac.compare_digest` before routing any `/api/` path, including unknown ones, so `/api/nope` returns 401 rather than 404.

<img src="/blog/zero-dependency-python-cli-optional-mcp-token.svg" alt="Token flow: the server writes server.token with mode 0600, lci ui reads it and writes a private dashboard.html that redirects to the URL with the token in the fragment, the page moves it to sessionStorage and sends it as a bearer header that the server checks with hmac.compare_digest">

*The token travels by file and fragment. It never appears in a request line, a server log or a process list.*

The least obvious step is opening the browser. On Linux, Python's `webbrowser` passes the URL as a command-line argument, and any user can read other processes' arguments with `ps`. So `lci ui` doesn't open the tokenized URL directly. It writes a private `dashboard.html` (`0600`) that redirects to it, and opens that file instead.

The token is new on every start, so restarting the dashboard invalidates open tabs. A new tab or a bookmark without the fragment shows a message telling you to run `lci ui` again. Processes running as your own user can still read the token file, but they can read the database and logs directly too, so the token isn't meant to stop them.

### What it cost

Zero dependencies isn't free. The bill, as far as I can see it:

- **More plumbing by hand.** The connection cap, the timeout, the auth check, the static file routing and the JSON helpers are all code that a framework would have given me. It's not a lot of code, but it's code to maintain and review.
- **The type checker needs the extra anyway.** `mypy --strict` can't resolve `mcp` types if `mcp` isn't installed, so the CI type job installs `.[dev,mcp]`. One of the five commits in the repo is that fix: without it, mypy reported import-not-found and untyped-decorator errors.
- **MCP tests skip quietly without it.** `tests/test_mcp_server.py` starts with `pytest.importorskip("mcp")`. Run the suite without the extra and those tests are skipped, not failed. The tool logic is covered by `test_mcp_tools.py` regardless, but the wiring isn't. And the latest commit removed the test job from CI entirely, so right now the suite runs only where someone runs it locally.
- **POSIX only.** `fcntl` doesn't exist on Windows. That matched lci's scope (macOS and Linux, since it drives act in Docker), but it's a standard-library choice that closes a door.

What I haven't done is measure anything. I don't have install times or import times to compare against a version built on Click and FastAPI, and I'm not going to claim it's faster. The argument for `dependencies = []` here is about what runs next to your Docker socket, not about speed.

The `pyproject.toml` has one empty list in it, and it's doing more work than most of the full ones.
