# Do well-known MCP servers start in Grok Build on Windows? A dated survey (2026-12-24)

The same twelve MCP servers as the [November survey in Claude Code](../2026-11/README.md), each started by the real Grok Build 2.0.25 (xAI's `grok` command) on Windows 11 in a throwaway home folder. All twelve were `verified`: Grok Build started the server, the handshake was answered and `tools/list` was answered.

## What "verified" means here, and what it does not

`verified` is the handshake plus `tools/list`, as recorded by [mcp-proof](../../README.md). It does **not** mean a tool was called, that a tool returns the right thing, or that the server works on macOS or Linux, in another client, or with a login. It is a sample, not a ranking or a review of these projects.

## Results

| Server (npm package and version) | Handshake used | Grok Build 2.0.25 | mcp-proof stand-in client |
| --- | --- | --- | --- |
| `@modelcontextprotocol/server-everything` 2.5.0 | `initialize` | verified | verified |
| `@modelcontextprotocol/server-filesystem` 2.5.0 | `initialize` | verified | verified |
| `@modelcontextprotocol/server-memory` 2.2.4 | `initialize` | verified | verified |
| `@modelcontextprotocol/server-sequential-thinking` 2.2.2 | `initialize` | verified | verified |
| `@notionhq/notion-mcp-server` 2.7.0 | `initialize` | verified | verified |
| `@playwright/mcp` 0.0.88 | `initialize` | verified | verified |
| `@upstash/context7-mcp` 4.9.19 | `initialize` | verified | verified |
| `chrome-devtools-mcp` 1.17.0 | `initialize` | verified | verified |
| `exa-mcp-server` 3.7.0 | `initialize` | verified | verified |
| `firecrawl-mcp` 3.47.0 | `initialize` | verified | verified |
| `mongodb-mcp-server` 3.6.0 | `initialize` | verified | verified |
| `shadcn` 4.24.1 | `initialize` | verified | verified |

Each row has its own record in this folder (`<name>.compat.json`, schema 1, checked with `mcp-proof validate`). The system was win32 x64, Node 24.22.3. The real-home check said `unchanged` for every Grok Build run; for this client it covers only Grok Build's `config.toml`.

## What we noticed: two clients, two ways to start the conversation

Grok Build 2.0.25 opened every conversation with the classic `initialize`, then `notifications/initialized` and `tools/list`. The Claude Code versions we ran (2.1.322 and 2.1.358) send `server/discover` first and skip `initialize` when the server answers it (see the November survey). So answering only one of the two is not enough: keep `initialize` working, and answer `server/discover` or return an error for it, which made Claude Code fall back to `initialize`. What either client does when a server leaves a request unanswered was not part of this survey.

If your server is slow to start, note that Grok Build waits 30 seconds by default. Its documentation gives two ways to raise that: `startup_timeout_sec` for one server in `config.toml`, or the `MCP_TIMEOUT` environment variable (milliseconds) for all of them.

## How it was run, exactly

Each server was installed at its latest version into its own scratch folder with install scripts turned off, then started with `node` on its entry file. This is **not** the same as `npx -y <package>`.

```sh
node scripts/survey.mjs --client grok-build --servers survey/servers.json --work <dir> --out <dir>
```

- The Grok Build recipe was added after mcp-proof 0.1.7, so this ran from the source on that branch. The records say 0.1.7 because the version number had not been raised yet.
- The list was split in three and the three parts ran at the same time.
- No credentials were given to any server, and no login to Grok Build was used. Usage statistics were switched off for `chrome-devtools-mcp` and `mongodb-mcp-server` with their own documented switches.
- The throwaway homes were deleted after each run.
