# Why your MCP server does not start in a client (and how to prove it does)

"It works on my machine" is the usual state of an MCP server's compatibility claim. These are the failures that are specific to the client or the operating system, and the check that tells you which one you have. Everything here comes from what mcp-proof itself runs into, or from a failure we reproduced (the text says where and when); see [how it works](how-it-works.md).

## Common causes

- **`npx` on Windows, in some clients.** `npx`, `npm`, `pnpm` and `yarn` are `.cmd` shims on Windows, and a client that starts a server without a shell cannot run them. Such a client needs `"command": "cmd"` with `"args": ["/c", "npx", "-y", "your-mcp-server"]`. Not every client does: Claude Code 2.1.322 on Windows 11 connected to both `npx -y <server>` and `cmd /c npx -y <server>` (checked 2026-11-11), so do not assume this is your problem when Claude Code shows `failed`. mcp-proof does the same thing for you when it runs a command on Windows.
- **A different config shape per client.** The file name, the top-level key and the field names differ between clients, so a block that works in one is silently ignored in another. Copy the shape from that client's own documentation.
- **A trust or approval prompt.** Some clients mark a server "Disabled" or untrusted until a person approves it. That is not a crash: nothing started, and a log will show no `initialize` and no answered `server/discover`.
- **A cold `npx` cache.** The first run has to download your package, which can take longer than the client waits. A second run goes faster once the download is cached. mcp-proof waits up to 90 seconds by default (`--timeout`) so a first download is fine up to that.
- **Running it inside your own package's folder.** In a package's own folder, `npx -y your-package` runs the copy in that folder (usually not installed or built), not the published package, and the client shows `'your-package' is not recognized`. mcp-proof says so when it happens; run it with `--cwd ..` so the server starts from the parent folder.
- **The server exits early.** If the process dies, the client sees a disconnect. mcp-proof's wrapper makes this visible as `failed` instead of a hang.
- **A Python server that `uv` runs on a newer Python than its packages support.** `uv run` and `uvx` may pick a Python newer than the packages support (uv prefers the newest among the Pythons it manages itself), and many packages set no upper limit. If a dependency has no ready-made wheel for that Python, uv tries to build it from source, and the process ends before the handshake. Reproduced on Linux on 2026-12-24 with uv 0.13.8: once Python 3.15 was installed, a server with a locked `rpds-py` 0.30.0 stopped with `the configured Python version (3.15) is newer than PyO3's maximum supported version (3.14)`. To check, run the server with an older Python, for example `uvx --python 3.13 your-server`. For a server you maintain, a `.python-version` file containing `3.14` next to `pyproject.toml` fixed it; raising only `rpds-py` did not, because the next locked package failed the same way.
- **The server downloads something before it connects.** A server that fetches a list or a config first, and exits when that fails, never answers when you are offline, behind a proxy, or when the address is empty. Reproduced on Linux on 2026-12-24: the same server listed 37 tools online and exited with code 1 before the handshake without a network. Authors: connect first and load after, or fall back to a copy shipped with the package.
- **The server's environment differs from your terminal's.** Public problem reports from September to November 2026 describe a server that worked in a terminal or an IDE and failed in a command-line client because the child process got a different environment: for example a Windows wrapper script without `PATHEXT`, or a proxy bypass list that a Python HTTP library rejected before the server could answer. mcp-proof did not reproduce these; they are reported causes to rule out, by comparing the environment variable *names* the two launches see (never the values).
- **A different working directory or an unresolved placeholder.** The same reports include a remote or WSL setup where the launch directory was converted to a path the server could not use, and a config whose input placeholders reached the server unresolved. The error can name the command even when the directory or a variable is the real cause.
- **Text on standard output before the first message.** The MCP SDK documentation warns that anything other than protocol messages on stdout can break the stdio framing in some clients. In a test on 2026-11-22, a server that printed one banner line still verified in Claude Code 2.1.330 and in the stand-in client, so this is a risk to check for, not a certain cause. Send logs to standard error. The line often comes from a library, not from your code. Two known ones (from their own changelog and a public report, not tested here):
  - **dotenv 17** (Node) prints `injected env (0) from .env` to standard output. Use `dotenv.config({ quiet: true })`, or dotenv 18.0.0 or newer, which writes it to standard error ([changelog](https://github.com/motdotla/dotenv/blob/master/CHANGELOG.md)).
  - **kotlin-logging 8** (Kotlin) prints `kotlin-logging: initializing... active logger factory` when the first logger is created. Start Java with `-Dkotlin-logging.logStartupMessage=false`. In the [public report](https://github.com/modelcontextprotocol/kotlin-sdk/issues/1289), a client built on the Go SDK could not connect because of it, while three others did.
- **The server answers only after its input is closed.** A client keeps standard input open for the whole session, so a server that reads until the end of input never answers, and the client reports `connection timed out after 30000ms`. A hand test such as `echo '...' | your-server` hides this, because the pipe closes at once. Read line by line and flush each answer. ([A public report](https://github.com/xiaolai/faber/issues/1) shows the pattern.)

## What the message in `claude mcp list` means

Each of these was reproduced with the real Claude Code 2.1.322 on Windows 11 on 2026-11-11, in a throwaway home, using `claude mcp add` and `claude mcp list`:

| What the command did | What Claude Code printed |
| --- | --- |
| The command does not exist (for example a typo in the program name) | `Failed to connect — CONNECTION_CLOSED: Connection closed` |
| The command started and exited at once | `Failed to connect — CONNECTION_CLOSED: Connection closed` |
| The command started and kept running but never spoke MCP | `Failed to connect — MCP server "<name>" connection timed out after 30000ms` |
| The command printed a plain line of text to standard output, then kept running | `Failed to connect — MCP server "<name>" connection timed out after 30000ms` |

So `CONNECTION_CLOSED` means the process was not there to talk to (it never started, or it ended), and "timed out" means a process was running but did not answer the handshake in time. The last row does not prove that the line itself was the cause: our record of that test does not say whether the program went on to speak MCP, and a server that printed one line and then did speak MCP connected in Claude Code 2.1.330 (2026-11-22). Still, on standard output an MCP server may write only protocol messages; send logs to standard error. Two different causes share each message, so the message alone does not say which one you have; run the command by itself in a terminal first, and use mcp-proof to run it in the real client and record what happened.

## What Grok Build prints when an MCP server fails

Each of these was reproduced with the real Grok Build 2.0.25 on Windows 11 on 2026-12-24, in a throwaway home, using `grok mcp add <name> -- <command>` and then `grok mcp list-tools <name>`:

| What the command did | What `grok mcp list-tools` printed |
| --- | --- |
| The command does not exist (for example a typo in the program name) | `MCP server '<name>' is not started: command not found (<command>)` |
| The command started and exited at once | `MCP server '<name>' handshake failed: connection closed: initialize response` |
| `npx` was asked for a package that does not exist | `MCP server '<name>' handshake failed: connection closed: initialize response` |
| The command started and kept running but never spoke MCP | `MCP server '<name>' timed out after 30s` |
| The command printed a plain line of text to standard output, then spoke MCP normally | No error: the tools were listed |

- **`grok mcp doctor <name>` shows the step that failed** (command found, server started, handshake, tools) and which config files Grok Build looked at.
- **"timed out after 30s" can also be a slow first download.** Raise the limit with `startup_timeout_sec = 90` under that server in `~/.grok/config.toml`, or set `MCP_TIMEOUT=90000` for all servers.
- **"connection closed" does not say why.** Grok Build did not show what the server wrote to standard error, in our case a line naming the missing API key. Run the command by itself in a terminal to see it, or use `mcp-proof run --show-stderr`.
- **`npx` needs no `cmd /c` here.** `npx -y <server>` and `cmd /c npx -y <server>` both connected on Windows.

## Find out which one you have

```sh
npx -y @voyageurworks/mcp-proof run -- npx -y your-mcp-server
```

It starts each client it finds in a throwaway home, makes the client run your server, and labels the result:

| Label | Meaning |
| --- | --- |
| `verified` | The log shows the handshake answered (`initialize` with `notifications/initialized` sent, or the newer `server/discover`) and `tools/list` answered. |
| `started` | The handshake was answered but `tools/list` was not. |
| `failed` | The server never completed the handshake, or the client could not be driven. |
| `not-installed` | No working command for the client was found, so nothing was run. If you just installed it, open a new terminal. |

The log keeps method names (and the process facts: could it start, its exit code, how long it ran), never parameters or tool output, so you can paste it into an issue or show it to an AI assistant. mcp-proof never installs a client and never touches your real client settings.

## Then show the result

Put the table in your README so a reader can see what ran, on which version and system: [Put a verified table and badge in your README](badge.md).
