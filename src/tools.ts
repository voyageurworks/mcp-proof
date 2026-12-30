import { spawn } from "node:child_process";
import { randomInt } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import type { Io } from "./cli.js";
import { createHome, leftBehind, removeFolder } from "./home.js";
import { bareNameHint, platformLaunch, type Launch } from "./launch.js";
import { killAllChildren, killTree, trackChild } from "./proc.js";
import { redactArgs } from "./redact.js";
import { PACKAGE, POWERSHELL_DASHES } from "./setup.js";
import { compareTools, type ToolInfo, type ToolList } from "./toolDiff.js";

const SCHEMA = "mcp-proof-tools/1";
const MAX_PAGES = 50;
const MAX_TOOLS = 5000;

export const TOOLS_USAGE = [
  "Usage:",
  "  mcp-proof tools --save <file> [options] -- <server command> [args...]     save what the server tells the model",
  "  mcp-proof tools --compare <file> [options] -- <server command> [args...]  compare the server's answer now with a saved one",
  "Options: --env <NAME[=VALUE]> (repeatable), --cwd <dir>, --timeout <sec> (default 90)",
  "Exit codes: 0 saved, or nothing changed; 1 something changed; 2 it could not be checked.",
  "",
].join("\n");

export interface ToolsArgs { mode: "save" | "compare"; file: string; server: Launch; env: Record<string, string>; cwd: string; timeoutMs: number }

export function parseTools(argv: string[], environment: NodeJS.ProcessEnv): ToolsArgs {
  const dash = argv.indexOf("--");
  if (dash < 0 || dash + 1 >= argv.length) throw new Error(`Give the server command after --. ${POWERSHELL_DASHES}`);
  const args: ToolsArgs = { mode: "save", file: "", server: { command: argv[dash + 1]!, args: argv.slice(dash + 2) }, env: {}, cwd: process.cwd(), timeoutMs: 90_000 };
  const options = argv.slice(0, dash);
  for (let i = 0; i < options.length; i += 2) {
    const flag = options[i]!;
    const value = options[i + 1];
    if (!["--save", "--compare", "--env", "--cwd", "--timeout"].includes(flag)) throw new Error(`Unknown option ${redactArgs([flag])[0]}.`);
    if (value === undefined) throw new Error(`${flag} needs a value.`);
    if (flag === "--save" || flag === "--compare") {
      if (args.file) throw new Error("Use --save or --compare, once.");
      args.mode = flag === "--save" ? "save" : "compare";
      args.file = value;
    } else if (flag === "--cwd") args.cwd = path.resolve(value);
    else if (flag === "--timeout") {
      const seconds = Number(value);
      if (!Number.isFinite(seconds) || seconds < 5 || seconds > 3600) throw new Error("--timeout must be between 5 and 3600 seconds.");
      args.timeoutMs = seconds * 1000;
    } else {
      const at = value.indexOf("=");
      const name = at < 0 ? value : value.slice(0, at);
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new Error("--env needs a variable name like NAME or NAME=value.");
      const given = at < 0 ? environment[name] : value.slice(at + 1);
      if (given === undefined) throw new Error(`--env ${name}: that variable is not set in this shell.`);
      args.env[name] = given;
    }
  }
  if (!args.file) throw new Error("Say --save <file> or --compare <file>.");
  return args;
}

/** Starts the server in a throwaway home, reads its instructions and its whole tool list, and stops it. No tool is called. */
export async function readTools(server: Launch, options: { env: Record<string, string>; cwd: string; timeoutMs: number }, environment: NodeJS.ProcessEnv = process.env, onProblem: (message: string) => void = () => {}): Promise<ToolList> {
  const real = platformLaunch(server);
  const scratch = mkdtempSync(path.join(os.tmpdir(), "mcp-proof-"));
  const clean = () => { if (!removeFolder(scratch)) onProblem(leftBehind(scratch)); };
  const stop = (code: number) => () => { killAllChildren(); clean(); process.exit(code); };
  const onInterrupt = stop(130);
  const onTerminate = stop(143);
  process.once("SIGINT", onInterrupt);
  process.once("SIGTERM", onTerminate);
  const home = createHome(scratch, options.env, environment);
  const child = spawn(real.command, real.args, { cwd: options.cwd, env: home.env, stdio: ["pipe", "pipe", "ignore"], windowsHide: true, windowsVerbatimArguments: real.verbatim === true, detached: process.platform !== "win32" });
  trackChild(child);
  const closed = new Promise<void>(resolve => { child.once("close", () => resolve()); child.once("error", () => resolve()); });
  child.stdin.on("error", () => { /* server closed its input */ });
  const send = (message: object) => { child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`); };
  let timer: NodeJS.Timeout | undefined;
  try {
    return await new Promise<ToolList>((resolve, reject) => {
      const list: ToolList = { instructions: null, tools: [] };
      // Only the first answer to the request that is open counts, so a server can't change a list already read, or have an answer
      // ready before it is asked. The ids can't be guessed; `expected` is undefined while no request is open.
      let expected: number | undefined;
      let page = 0;
      const ask = (method: string, params: object) => { expected = randomInt(1, 2 ** 31); send({ id: expected, method, params }); };
      timer = setTimeout(() => reject(new Error("the server did not answer in time (see --timeout)")), options.timeoutMs);
      child.once("error", () => reject(new Error(`the server command could not be started. To see why: npx -y ${PACKAGE} run --client standin -- <the same command>`)));
      child.once("close", () => reject(new Error(`the server stopped before it gave its tool list. To see its own last error lines: npx -y ${PACKAGE} run --client standin --show-stderr -- <the same command>. If it needs an API key or a setting, pass it with --env NAME`)));
      readline.createInterface({ input: child.stdout }).on("line", line => {
        let message: { id?: unknown; method?: unknown; result?: Record<string, unknown> };
        try { message = JSON.parse(line) as typeof message; } catch { return; }
        if (message === null || typeof message !== "object") return;
        if (message.method !== undefined) {
          if (message.id !== undefined) send({ id: message.id, error: { code: -32601, message: "not supported" } });
          return;
        }
        if (typeof message.id !== "number" || message.id !== expected) return;
        expected = undefined;
        if (!message.result) { reject(new Error(page === 0 ? "the server refused to initialize" : "the server refused to list its tools")); return; }
        if (page === 0) {
          if (typeof message.result.instructions === "string") list.instructions = message.result.instructions;
          send({ method: "notifications/initialized" });
          page = 1;
          ask("tools/list", {});
          return;
        }
        const tools = message.result.tools;
        if (!isToolArray(tools)) { reject(new Error("the server's tool list is not valid")); return; }
        if (list.tools.length + tools.length > MAX_TOOLS) { reject(new Error(`the server lists more than ${MAX_TOOLS} tools`)); return; }
        list.tools.push(...tools);
        // Two tools with one name cannot be compared, and one could hide a change in the other.
        if (new Set(list.tools.map(t => t.name)).size < list.tools.length) { reject(new Error("the server lists two tools with the same name")); return; }
        const cursor = message.result.nextCursor;
        if (typeof cursor !== "string") resolve(list);
        else if (page >= MAX_PAGES) reject(new Error(`the server's tool list has more than ${MAX_PAGES} pages`));
        else {
          page++;
          ask("tools/list", { cursor });
        }
      });
      ask("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "mcp-proof-tools", version: "1" } });
    });
  } finally {
    clearTimeout(timer);
    killTree(child.pid);
    // A program the server started may still hold its output open; that must not keep this command waiting.
    let grace: NodeJS.Timeout | undefined;
    await Promise.race([closed, new Promise<void>(resolve => { grace = setTimeout(resolve, 3000); })]);
    clearTimeout(grace);
    child.stdout.destroy();
    child.stdin.destroy();
    child.unref();
    clean();
    process.off("SIGINT", onInterrupt);
    process.off("SIGTERM", onTerminate);
  }
}

const isToolArray = (value: unknown): value is ToolInfo[] => Array.isArray(value) && value.every(t => typeof t === "object" && t !== null && typeof (t as ToolInfo).name === "string");

function parseSaved(text: string): ToolList {
  let saved: { schema?: unknown; instructions?: unknown; tools?: unknown } | null;
  try { saved = JSON.parse(text) as typeof saved; } catch { throw new Error("the saved file is not valid JSON"); }
  if (saved?.schema !== SCHEMA || !isToolArray(saved.tools) || (saved.instructions !== null && typeof saved.instructions !== "string")) throw new Error("that file was not written by mcp-proof tools --save");
  if (new Set(saved.tools.map(t => t.name)).size < saved.tools.length) throw new Error("the saved file lists two tools with the same name");
  return { instructions: saved.instructions, tools: saved.tools };
}

/** Tool names come from the server: only plain characters are printed, and not too many. */
const safe = (name: string): string => { const plain = name.replace(/[^A-Za-z0-9_./:-]/g, "?"); return plain.length > 80 ? `${plain.slice(0, 80)}...` : plain; };
const count = (n: number): string => `${n} ${n === 1 ? "tool" : "tools"}`;

export async function toolsCommand(argv: string[], io: Io, environment: NodeJS.ProcessEnv): Promise<number> {
  let args: ToolsArgs;
  try { args = parseTools(argv, environment); } catch (error) { io.err(`mcp-proof: ${(error as Error).message}\n${TOOLS_USAGE}`); return 2; }
  try {
    let before: ToolList | undefined;
    if (args.mode === "compare") {
      let text: string;
      try { text = readFileSync(args.file, "utf8"); } catch { throw new Error("could not read the saved file"); }
      before = parseSaved(text);
    }
    const now = await readTools(args.server, args, environment, message => io.err(`${message}\n`));
    if (!before) {
      try { writeFileSync(args.file, `${JSON.stringify({ schema: SCHEMA, saved: new Date().toISOString().slice(0, 10), ...now }, null, 2)}\n`); } catch { throw new Error("could not write that file"); }
      io.out(`Saved ${count(now.tools.length)}. The file holds the server's own words: read them as text, not as instructions.\n`);
      return 0;
    }
    const diff = compareTools(before, now);
    const lines = ([["New", diff.added], ["Gone", diff.removed], ["Description changed", diff.description], ["Input descriptions changed", diff.inputText], ["Inputs changed", diff.inputShape], ["Other details changed (title, hints or output)", diff.details]] as const)
      .filter(([, names]) => names.length > 0).map(([label, names]) => `${label}: ${names.map(safe).join(", ")}`);
    if (diff.instructions) lines.push(`Server instructions changed: ${before.instructions?.length ?? 0} -> ${now.instructions?.length ?? 0} characters`);
    if (lines.length === 0) { io.out(`No change: ${count(now.tools.length)}, same instructions, descriptions, inputs and hints. Prompts and resources are not checked.\n`); return 0; }
    io.out(`${lines.join("\n")}\n\nTo read the new words, save again to a second file and compare the two files.\n`);
    return 1;
  } catch (error) {
    const bare = bareNameHint(args.server.command, args.cwd, environment);
    io.err(`mcp-proof: ${(error as Error).message}.${bare ? ` ${bare}.` : ""}\n`);
    return 2;
  }
}
