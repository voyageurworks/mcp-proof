import { runProcess } from "../proc.js";
import type { Recipe, RunContext, RunResult } from "../types.js";
import { windowsOnly } from "../wsl.js";

const NAME = "proofsrv";

/** The version in `grok --version`, or undefined. Other programs are called `grok` too; Grok Build answers "grok 2.0.25 (...)". */
export function grokVersion(stdout: string): string | undefined {
  return /^grok (\d+\.\d+\.\d+)\b/.exec(stdout.trim())?.[1];
}

/**
 * The environment Grok Build runs in. It waits 30 seconds for a server to start, which a cold `npx` download can exceed; MCP_TIMEOUT
 * (milliseconds) raises that. As for Claude Code, it follows mcp-proof's own --timeout, less 10 seconds, and is never below 10 seconds.
 */
export function grokEnv(context: Pick<RunContext, "home" | "timeoutMs">): Record<string, string> {
  return { ...context.home.env, MCP_TIMEOUT: String(Math.max(10_000, context.timeoutMs - 10_000)) };
}

/** The arguments of `grok mcp add`. The options come before `--`, so a flag such as `-y` goes to the server and not to Grok Build. */
export function grokAddArguments(context: Pick<RunContext, "serverEnv" | "wrapped">): string[] {
  const envArgs = Object.keys(context.serverEnv).flatMap(name => ["--env", `${name}=${context.serverEnv[name]}`]);
  return ["mcp", "add", ...envArgs, NAME, "--", context.wrapped.command, ...context.wrapped.args];
}

/**
 * Grok Build (xAI's `grok` command), driven by its own commands in a throwaway home: `grok mcp add` writes the server entry into the
 * throwaway `.grok/config.toml`, then `grok mcp list-tools` makes Grok Build start the server and ask for its tools.
 * Checked 2026-12-24 with Grok Build 2.0.25 on Windows 11: it sent initialize, notifications/initialized and tools/list. No login is
 * needed. Only the config file is fingerprinted in the real home, because a Grok Build session that is open writes logs beside it.
 */
export const grokBuild: Recipe = {
  id: "grok-build",
  name: "Grok Build",
  realHomePaths: [".grok/config.toml"],
  installHint: "Install Grok Build with xAI's official instructions (https://x.ai), then run mcp-proof again. Already installed? Open a new terminal: this one can't find a working grok command.",
  async detect(env) {
    const result = await runProcess({ command: "grok", args: ["--version"] }, { env, cwd: process.cwd(), timeoutMs: 30_000 });
    if (result.windowsOnly) return { installed: false, hint: windowsOnly("grok", "Grok Build") };
    const version = result.started && result.code === 0 ? grokVersion(result.stdout) : undefined;
    return version ? { installed: true, version } : { installed: false };
  },
  async run(context: RunContext): Promise<RunResult> {
    const env = grokEnv(context);
    const notes: string[] = [];
    const add = await runProcess({ command: "grok", args: grokAddArguments(context) }, { env, cwd: context.workDir, timeoutMs: 60_000 });
    let exitCode: number | null = null;
    let timedOut = false;
    if (!add.started || add.code !== 0) {
      // Only the exit code: the output repeats the server entry, which holds the values given with --env.
      notes.push(`\`grok mcp add\` did not succeed in the throwaway home (exit code ${add.code ?? "none"}).`);
    } else {
      const list = await runProcess({ command: "grok", args: ["mcp", "list-tools", NAME] }, { env, cwd: context.workDir, timeoutMs: context.timeoutMs });
      exitCode = list.code;
      timedOut = list.timedOut;
      if (timedOut) notes.push("`grok mcp list-tools` timed out.");
    }
    return { commands: [`grok mcp add ${NAME} -- <wrapped server>`, `grok mcp list-tools ${NAME}`], exitCode, timedOut, notes };
  },
};
