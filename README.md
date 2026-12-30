<img src=".github/brand/banner.jpg" width="100%" alt="A plug seated in its socket, with a line of seals running on from it.">

<img src=".github/brand/icon.png" align="right" width="112" alt="mcp-proof icon">

# mcp-proof

[![CI](https://github.com/voyageurworks/mcp-proof/actions/workflows/ci.yml/badge.svg)](https://github.com/voyageurworks/mcp-proof/actions/workflows/ci.yml)
[![macOS](https://github.com/voyageurworks/mcp-proof/actions/workflows/macos.yml/badge.svg)](https://github.com/voyageurworks/mcp-proof/actions/workflows/macos.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

**Prove that your MCP server really starts in real clients, with dated, labelled evidence you can paste into your README.**

```sh
npx -y @voyageurworks/mcp-proof run -- npx -y your-mcp-server
```

You need Node 22 or newer. In PowerShell, write the first `--` in quotes (`"--"`): with npm 10, and with an installed mcp-proof, PowerShell drops a bare one. cmd and bash take the quoted form too. mcp-proof starts each client it finds in a fresh throwaway home folder, tells the client to run your server, watches the conversation, and records what actually happened. It never installs a client and never touches your real client settings.

**Your server shows `Failed to connect`, `CONNECTION_CLOSED` or `connection timed out after 30000ms`?** Run the command above: the result says whether the server never started, exited early, or ran without answering. Add `--show-stderr` before the `--` to also see the server's own last error lines, which clients hide. The common causes, each with a check, are in [why your MCP server does not start in a client](docs/why-your-mcp-server-wont-start.md).

## What it looks like

<img src=".github/brand/demo.gif" width="100%" alt="A terminal: mcp-proof checks a server that works and prints verified, then one that stops at once and prints failed, with the server's own last line, Missing DEMO_API_KEY.">

A real run on Windows 11 against the published `@voyageurworks/handoff-desk` server, version 1.2.6 (mcp-proof 0.2.0, 2026-12-29):

```text
Claude Code                verified 2.1.358
Grok Build                 verified 2.0.25
mcp-proof stand-in client  verified built-in
```

`--out ./proof` also writes a README-ready table, a machine-readable `compat.json` and static badges:

| Client | Version | System | Handshake | Result | Date |
| --- | --- | --- | --- | --- | --- |
| Claude Code | 2.1.358 | win32 x64, Node 24.22.3 | server/discover, initialize | verified | 2026-12-29 |
| Grok Build | 2.0.25 | win32 x64, Node 24.22.3 | initialize | verified | 2026-12-29 |
| mcp-proof stand-in client (stand-in, not a real product) | built-in | win32 x64, Node 24.22.3 | initialize | verified | 2026-12-29 |

## Why

"Works with Claude Code, Cursor, Codex" usually means "I tried it once on my machine" or "the documentation says so". The failures people hit are client specific: some clients cannot start a bare `npx` on Windows, config keys differ between clients, a trust prompt leaves a server "Disabled". mcp-proof gives a claim a date, a client version, an operating system and the exact commands behind it, so a reader can tell what ran.

## What the labels mean

| Label | Meaning |
| --- | --- |
| `verified` | The client started the server. The log shows the handshake answered (`initialize` with `notifications/initialized` sent, or the newer `server/discover`) and `tools/list` answered. |
| `started` | The client started the server and the handshake was answered, but `tools/list` was not. |
| `failed` | The client ran, but the server never completed the handshake (`initialize` or `server/discover`), or the client could not be driven. |
| `not-installed` | No working command for the client was found, so nothing was run. mcp-proof prints where to install it by hand; if you just did, open a new terminal. In WSL a client that is only installed on Windows counts as not installed, and the clients get a `PATH` without Windows folders. |

`read` and `documented` exist in the file format for claims that did not start a server; mcp-proof itself never produces them.

## Clients in this version

| Client | How it is driven | Checked |
| --- | --- | --- |
| Claude Code | `claude mcp add` then `claude mcp list` in a throwaway home (`CLAUDE_CONFIG_DIR` and all home variables redirected). Claude Code's health check starts the server and sends `initialize`, `notifications/initialized` and `tools/list`; Claude Code 2.1.322 first tries `server/discover` and skips `initialize` when the server answers it. No login is needed. | Claude Code 2.1.358, by hand on Windows 11 on 2026-12-29 with the packed 0.2.0 (the run shown above: `server/discover` first, then `initialize`); Claude Code 2.1.322, by hand on Windows 11 on 2026-11-11 (a server that answers `server/discover` and one that does not); Claude Code 2.1.317, by hand on Windows 11 and in GitHub Actions on Ubuntu and Windows runners (installed from its official npm package), and on macOS in the same way on the release commit `2dd6e91` (the `v0.1.0` tag) and on `33f90fa`, 2026-11-03. |
| Grok Build | `grok mcp add` then `grok mcp list-tools` in a throwaway home. Grok Build starts the server and sends `initialize`, `notifications/initialized` and `tools/list`. No login is needed. | Grok Build 2.0.25, by hand on Windows 11 on 2026-12-29 with the packed 0.2.0 (the run shown above), and on 2026-12-24 with a build from before the last changes (a server that works, one that needs 38 seconds to answer, one that exits, one that stays silent and a mistyped program name). Not run on macOS or Linux yet. |
| Built-in stand-in | A minimal client inside mcp-proof: `initialize`, `notifications/initialized`, `tools/list`. It is **not a real client product** and is labelled that way everywhere. | GitHub Actions on Ubuntu and Windows with Node 22 and 24 (the `CI` badge), on macOS in a separate workflow (the `macOS` badge; passed on the release commit `2dd6e91` and on `33f90fa`), and by hand on Windows 11 and on Ubuntu under WSL. A timeout or Ctrl-C stops the server and removes the throwaway folders (tested on Linux and macOS in CI). |

More clients are added as recipes, each tested against the real client before it is listed. mcp-proof does not claim support for a client it has not run.

## Guided first run

New here? `npx -y @voyageurworks/mcp-proof setup` asks which server you want to prove (it suggests `npx -y <name>` from a `package.json` beside you), prints every step with your server filled in and tells you how to paste the result into your README. It writes nothing and runs nothing itself. Or paste [a ready-made prompt](docs/setup-prompt.md) into an AI assistant that can run commands.

After every `run` it also says, on the error stream, what to do next. The most common surprise is a cold start: a server started with `npx` that is not cached yet can take longer than a client waits, and the client shows `failed`. Run the server once first, then run mcp-proof again.

## Use

```sh
mcp-proof run [options] -- <server command> [args...]
mcp-proof clients                    # which clients are installed here
mcp-proof tools --save tools.json -- <server command>      # keep what the server tells the model
mcp-proof tools --compare tools.json -- <server command>   # after an update: what is new, gone or reworded?
mcp-proof table compat.json          # Markdown table
mcp-proof badge compat.json --out badges
mcp-proof validate compat.json
```

Options for `run`: `--client <id>` (repeatable; default every client), `--env NAME[=VALUE]` (give the server a variable; `NAME` alone copies it from your shell), `--out <dir>`, `--json`, `--timeout <seconds>`, `--cwd <dir>` (the server's working folder; default the current folder), `--scratch <dir>`, `--keep`, `--show-stderr`.

**Stuck on `failed`?** Clients usually show only "connection closed". Add `--show-stderr` and mcp-proof prints the last lines your server wrote to standard error, for example a missing setting. They are shown in your terminal only and never enter the record. Your home folder is shortened to `~`. The values you gave with `--env` (three characters or longer), and what the record would hide in the server command, are hidden when they appear as given, not when the server encodes them in its own way, and a server can print other secrets, so read the lines before you share them.

Exit codes: `0` every client that ran was verified (and at least one ran), `1` a client ran but did not verify or a client you named is missing, `2` a usage problem.

**Coming from 0.1.x?** Since 0.2.0 a `run` without `--client` also tests Grok Build when it is installed, so a server that does not verify there now makes the exit code `1`. In a script, name the clients you want to rely on, for example `--client claude-code`.

### Did an update change what the server tells the model?

A server's tool descriptions and instructions are read by the AI model, and they can change with any update. `tools --save` keeps them in a file; `tools --compare` starts the server again and lists what changed:

```
New: delete_file, delete_directory
Description changed: read_file, read_text_file, read_media_file, edit_file, list_directory, list_directory_with_sizes
```

(Real output: the reference filesystem server, 2.4.2 compared with 2.5.0.) Exit codes: `0` saved or no change, `1` something changed, `2` it could not be checked. Only names are printed. It checks the instructions and the tools (description, inputs, title, hints, output); prompts, resources and a plain `additionalProperties` switch are not checked. The saved file holds the server's own words, so treat it as text from a stranger. It shows what a server says about itself, not what its code does, and a server could answer differently elsewhere. To be told every week, see [watch a server](docs/watch-a-server.md).

### JSON output

`--json` prints the same record that `--out` writes to `compat.json`, on standard output, and the progress lines still go to standard error. Real output, trimmed to the parts a script can rely on. It was run on 2026-11-22 with mcp-proof 0.1.6, Claude Code 2.1.330, Windows 11 (win32 x64) and Node 24.20.0, against the published `@modelcontextprotocol/server-everything`:

```json
{
  "schema": 1,
  "tool": "mcp-proof",
  "version": "0.1.6",
  "generatedAt": "2026-11-22T04:49:07.895Z",
  "system": { "os": "win32", "arch": "x64", "release": "10.0.26300", "node": "v24.20.0" },
  "server": { "command": "npx", "args": ["-y", "@modelcontextprotocol/server-everything"], "envNames": [] },
  "results": [
    {
      "client": "claude-code", "clientName": "Claude Code", "standin": false, "clientVersion": "2.1.330",
      "label": "verified",
      "methods": ["server/discover", "initialize", "notifications/initialized", "notifications/tools/list_changed", "tools/list"],
      "realHome": "unchanged", "notes": []
    },
    {
      "client": "standin", "clientName": "mcp-proof stand-in client", "standin": true, "clientVersion": "built-in",
      "label": "verified",
      "methods": ["initialize", "notifications/initialized", "tools/list"],
      "realHome": "unknown", "notes": []
    }
  ]
}
```

A CI script can rely on `schema` (a whole number, currently `1`), `results[].client`, `results[].label` (`verified`, `started`, `failed` or `not-installed`), `results[].standin` and `results[].notes` (plain-language reasons when a result is not verified, and warnings when it is). `commands`, `startedAt`, `durationMs` and the other fields are also in the file; see [how it works](docs/how-it-works.md) for the whole schema. The process exit code is the simplest gate: `0` only when every client that ran verified.

### In GitHub Actions

```yaml
- uses: voyageurworks/mcp-proof@v0
  with:
    server: npx -y your-mcp-server
    out: proof
```

Guides: [why your MCP server does not start in a client](docs/why-your-mcp-server-wont-start.md) and [putting a verified table and badge in your README](docs/badge.md). A dated example of what it finds: twelve well-known MCP servers on Windows, [in Claude Code](survey/2026-11/README.md) and [in Grok Build](survey/2026-12-grok-build/README.md).

The Action runs on the runner you choose, so it only finds clients you installed in an earlier step. It never installs clients. See [docs/how-it-works.md](docs/how-it-works.md).

## Use it from Claude Code

Two commands add a small plugin, so your assistant can run mcp-proof when you ask whether your MCP server really starts:

```text
/plugin marketplace add voyageurworks/mcp-proof
/plugin install mcp-proof@voyageurworks-mcp-proof
```

What was run and what was not is on [the plugin page](docs/claude-code-plugin.md).

## What it records, and what it never does

- **`tools --save` is the exception.** It writes the server's own instructions, tool names and descriptions into the file you name, because that is its purpose. The points below are about `run`.
- **The log holds method names only.** For every message it stores the direction, the kind (request, notification, response, error), the method name and a small integer that pairs a request with its answer (the id the client chose, which may be any string or number, is never written). Parameters, results, tool names, tool output and every other field are dropped before anything is written. It also records what the server process itself did, so a failure can say why: whether the command could be started (a short error code such as ENOENT), its exit code and how long it ran. No output, text or path is recorded.
- **Server error output is read only when you ask.** With `--show-stderr` it is copied to a file in the throwaway home (the end of it, up to about 512 KB), the last lines are shown in your terminal, and the file is deleted with the home (unless you also pass `--keep`). Without the option mcp-proof does not read it.
- **Credentials do not reach the client.** The client's environment is built from an allow-list (path, temp folder, proxy settings, locale). Anything that looks like a login (`*KEY*`, `*TOKEN*`, `*SECRET*`, `ANTHROPIC_*` and so on) is not passed on. A variable your server needs is given with `--env`; only its name is recorded, and its value is also removed from the recorded server command and from notes. The value does have to reach the client, so it is written into the client's config inside the throwaway home; that home is deleted when the run ends, but a home you keep with `--keep` (or one left by a run that was killed) holds those values until you delete it.
- **The server command is recorded, and scrubbed by rules.** No rule finds every secret, so give secrets with `--env` and read `compat.json` before you publish it.
  - Replaced because mcp-proof knows them: values you passed with `--env`, as you typed them or URL-encoded (`<env value>`; one of one or two characters only when it is a whole argument or all that follows a `=`), and home folders (`~`): your own, and any that is written like `C:\Users\name`, `/home/name`, `/Users/name`, `/mnt/c/Users/name` or `\\host\Users\name`, with either kind of slash or URL-encoded. Throwaway paths in notes are shown as `<home>`.
  - Replaced with `<redacted>` because of the name before it: the value of a flag, a `NAME=`, a `"name":` or a URL parameter whose name says so (`token`, `key`, `secret`, `password`, `auth`, `cookie`, `session`, `dsn`, `pat` and the like); header values (`--header`, `-H`, `Bearer ...`); and `name:password` after `-u` or `--user`. Inside a longer command line or JSON the rest of the text may be hidden with it. Numbers after a name such as `--max-tokens`, and two numbers after `-u`, stay.
  - Replaced with `<redacted>` because of how it looks: a `name:password@` or `token@` in a URL; words that start like a known token (`sk-`, `ghp_`) and look random; and other random-looking words with letters and digits (32 or more characters; 20 in the path and 16 in a parameter of a URL). Names of packages and `sha256:` digests stay.
  - **Not recognised:** a secret after an ordinary name (`--tenant blue42`) or on its own (`-u blue42`), one that is encoded in another way, your name outside a home folder, and names of hosts, folders and files. These are recorded as you typed them.
- **No installs, no network of its own.** mcp-proof never downloads or installs a client. It makes no network calls itself (your server and the client may). A server started with `npx` uses your real npm download cache and adds to it, as it does in your client.
- **Real-home check.** For clients with a known settings folder it compares that folder before and after the run (for Grok Build, only its `config.toml`) and records `unchanged` or `changed`. If a copy of that client was already running, `changed` can be a false alarm; mcp-proof says so in the notes.

## Next to similar tools

Claims below come from each project's own README or description, read on 2026-11-03, and may be out of date.

| | mcp-proof | [MCP Inspector](https://github.com/modelcontextprotocol/inspector) CLI | Conformance Actions (for example [mcp-use/mcp-conformance-action](https://github.com/mcp-use/mcp-conformance-action)) | [canimcp](https://github.com/blues/canimcp) |
| --- | --- | --- | --- | --- |
| Runs your server through real client products | Yes (Claude Code and Grok Build in this version) | No: it is its own client | No: protocol checks against a server | No: a static compatibility table |
| Dated evidence per client version and OS | Yes | No | No | A table, not generated from your server |
| Debug a server interactively | No | Yes | No | No |
| Protocol conformance | No | Partly | Yes | No |

They solve different problems and work well together: use Inspector to debug and a conformance suite to check the protocol, then mcp-proof to show which real clients start your server.

## Limits

- Two real clients in this version: Claude Code and Grok Build (Grok Build on Windows only so far). A claim for any other client needs that client's recipe, tested on the real product.
- `verified` is the handshake plus `tools/list`. It does not call a tool or test what a tool returns.
- A client that needs a login or an interactive approval before it will start a server cannot be driven and will show `failed` or `started`, with a note.
- macOS has its own workflows and badge because GitHub's free macOS runners are often not assigned at all. The Mac checks run in `macOS jobs` on every pull request, on release tags, weekly and by hand (not on pushes to `main`), on Intel and Apple silicon, and each job starts the real Claude Code client. The `macOS` workflow is the badge and the required check `macOS result`: it blocks a merge when a macOS job ran and failed, and it passes with a visible warning that names every job GitHub never gave a runner. A job cancelled with no runner and no step is a runner shortage, not a failing test; it says nothing about the code either way. The commits whose macOS jobs passed are named above.
- Claude Code waits for a server to start for a limited time. mcp-proof sets that wait from `--timeout` (90 seconds by default, minus a small margin), so a server that first has to be downloaded is fine up to that; beyond it the result is `failed`, and a second run goes faster once the download is cached. (0.1.0 used Claude Code's own default of about 30 seconds, which a cold download could exceed; 0.1.1 sets the wait.)
- Client command lines change between versions. Every result records the client version and the exact commands.

## More from Voyageur Works

Separate tools from the same studio; each works without the others.

- [handoff-desk](https://github.com/voyageurworks/handoff-desk): hand tasks from Claude Code, Cursor or Codex to a personal agent that reads a folder of markdown notes.
- [launch-guard-pack](https://github.com/voyageurworks/launch-guard-pack): check a private git repository, or the npm package you are about to publish, before it goes public, without printing what it finds.

## Development

```sh
pnpm install
pnpm test      # builds first, then runs the tests
pnpm check
```

MIT licence. By [Voyageur Works](https://github.com/voyageurworks).
