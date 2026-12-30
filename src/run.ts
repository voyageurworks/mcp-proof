import { existsSync, mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SCHEMA, systemInfo, type ClientResult, type CompatRecord } from "./compat.js";
import { labelFor } from "./evidence.js";
import { compareSnapshots, createHome, leftBehind, realHome, removeFolder, snapshot } from "./home.js";
import { bareNameHint, LineBreakError, type Launch } from "./launch.js";
import { parseLog, summarize } from "./log.js";
import { killAllChildren } from "./proc.js";
import { ownPackage, ownPackageNote } from "./ownPackage.js";
import { explainFailure, parseProcess, stdoutNoiseNote } from "./why.js";
import { hiddenValues, redactArgs, scrubPaths } from "./redact.js";
import { stderrTail } from "./stderrTail.js";
import type { Recipe, RunResult } from "./types.js";

// One source of truth: package.json sits one folder above both src/ and dist/.
export const VERSION: string = (JSON.parse(readFileSync(fileURLToPath(new URL("../package.json", import.meta.url)), "utf8")) as { version: string }).version;
/** The compiled entry point of this program, used to build the command a client runs (mcp-proof wraps the server). */
const SIBLING = fileURLToPath(new URL("./main.js", import.meta.url));
// Loaded from TypeScript source (tests), there is no main.js next to this file; use the compiled one in dist.
export const SELF = existsSync(SIBLING) ? SIBLING : fileURLToPath(new URL("../dist/main.js", import.meta.url));

export interface RunOptions {
  server: Launch;
  recipes: Recipe[];
  /** Variables the server needs: name to value. Values go to the client's server entry only; the record keeps names. */
  serverEnv: Record<string, string>;
  timeoutMs: number;
  /** Where throwaway homes are made. Defaults to a fresh folder in the system temp directory. */
  scratchRoot?: string;
  /** Working folder of the server (so relative paths in its command work). The client itself always runs in the throwaway home. */
  serverCwd?: string;
  /** Path of the compiled mcp-proof entry point that clients are told to run. Defaults to this program's own main.js. */
  self?: string;
  /** Keep the throwaway homes after the run (default: remove them). */
  keep?: boolean;
  onProgress?: (message: string) => void;
  /** Given only for --show-stderr: receives the last error lines of a server that did not verify. They never enter the record. */
  onServerStderr?: (clientName: string, lines: string[]) => void;
}

export async function runAll(options: RunOptions): Promise<CompatRecord> {
  const base = options.scratchRoot ?? os.tmpdir();
  mkdirSync(base, { recursive: true });
  // Everything this run creates lives in one folder of its own, so a run that is interrupted can be cleaned up completely.
  const scratch = mkdtempSync(path.join(base, "mcp-proof-run-"));
  const clean = () => { if (!removeFolder(scratch)) options.onProgress?.(leftBehind(scratch)); };
  const stop = (code: number) => () => {
    killAllChildren();
    if (!options.keep) clean();
    process.exit(code);
  };
  const onInterrupt = stop(130);
  const onTerminate = stop(143);
  process.once("SIGINT", onInterrupt);
  process.once("SIGTERM", onTerminate);
  const results: ClientResult[] = [];
  const known = { envValues: Object.values(options.serverEnv), home: realHome() };
  const secrets = hiddenValues([options.server.command, ...options.server.args], known);
  for (const recipe of options.recipes) {
    options.onProgress?.(`${recipe.name}: checking`);
    const started = Date.now();
    const startedAt = new Date(started).toISOString();
    const probe = createHome(scratch, {});
    const found = await recipe.detect(probe.env).catch(() => ({ installed: false, version: undefined as string | undefined, hint: undefined as string | undefined }));
    removeFolder(probe.root, 1);
    if (!found.installed) {
      results.push({ client: recipe.id, clientName: recipe.name, standin: !!recipe.standin, clientVersion: null, label: "not-installed", commands: [], startedAt, durationMs: Date.now() - started, methods: [], realHome: "unknown", notes: [], installHint: found.hint ?? recipe.installHint });
      continue;
    }
    options.onProgress?.(`${recipe.name}${found.version ? ` ${found.version}` : ""}: running`);
    const home = createHome(scratch, {});
    const workDir = path.join(home.root, "work");
    mkdirSync(workDir, { recursive: true });
    const logFile = path.join(home.root, "proof.log");
    const stderrFile = options.onServerStderr ? path.join(home.root, "server-stderr.txt") : undefined;
    const stderrArgs = stderrFile ? ["--stderr", stderrFile] : [];
    const cwdArgs = options.serverCwd ? ["--cwd", options.serverCwd] : [];
    const wrapped: Launch = { command: process.execPath, args: [options.self ?? SELF, "wrap", "--log", logFile, ...cwdArgs, ...stderrArgs, "--", options.server.command, ...options.server.args] };
    const before = recipe.realHomePaths.length > 0 ? snapshot(realHome(), recipe.realHomePaths) : null;
    const run: RunResult = await recipe.run({ home, workDir, wrapped, logFile, serverEnv: options.serverEnv, timeoutMs: options.timeoutMs })
      .catch((error: NodeJS.ErrnoException) => ({ commands: [], exitCode: null, timedOut: false, notes: [error instanceof LineBreakError ? `${error.message}.` : `The recipe failed to run: ${error.code ?? "error"}`] }));
    const after = before === null ? null : snapshot(realHome(), recipe.realHomePaths);
    const logText = existsSync(logFile) ? readFileSync(logFile, "utf8") : "";
    const handshake = summarize(parseLog(logText));
    const envValues = Object.values(options.serverEnv).filter(value => value.length >= 3);
    const replacements: Array<[string, string]> = [...secrets.map((value): [string, string] => [value, "<redacted>"]), ...envValues.map((value): [string, string] => [value, "<env value>"]), [home.root, "<home>"], [options.self ?? SELF, "<mcp-proof>"], [process.execPath, "node"], [realHome(), "~"]];
    const scrub = (text: string) => scrubPaths(text, replacements);
    const realHomeState = before === null || after === null ? "unknown" : compareSnapshots(before, after);
    // Cut only after scrubbing: half a value would no longer be recognised.
    const notes = run.notes.map(scrub).map(note => note.length > 400 ? `${note.slice(0, 400)}...` : note);
    const label = labelFor(handshake);
    // A result that is not verified must say, in plain words, where it stopped.
    const seen = parseProcess(logText);
    // A command that could not be started is always said, even when the recipe left a vaguer note of its own.
    if (label === "failed" && (notes.length === 0 || seen.spawnError)) notes.push(explainFailure({ methods: handshake.methods, process: seen, command: options.server.command }));
    // The command line from setup fails in the package folder itself (npx runs the local copy); say so.
    const own = label === "verified" ? undefined : ownPackage(options.server.command, options.server.args, options.serverCwd ?? process.cwd());
    if (own) notes.push(ownPackageNote(own));
    const bare = label === "verified" ? undefined : bareNameHint(options.server.command, options.serverCwd ?? process.cwd());
    if (bare) notes.push(scrub(`${bare}.`));
    const noise = seen.stdoutNoiseLines;
    if (noise) notes.push(stdoutNoiseNote(noise));
    if (label === "started" && notes.length === 0) notes.push("The server answered the handshake (initialize or server/discover), but tools/list was not answered.");
    if (realHomeState === "changed") notes.push("Files in your real home folder for this client changed during the run. mcp-proof only writes inside its throwaway home, so a copy of this client that was already running is the likely cause.");
    results.push({
      client: recipe.id, clientName: recipe.name, standin: !!recipe.standin, clientVersion: found.version ?? null,
      label, commands: run.commands.map(scrub), startedAt, durationMs: Date.now() - started,
      methods: handshake.methods, realHome: realHomeState, notes,
    });
    if (stderrFile && label !== "verified") options.onServerStderr!(recipe.name, stderrTail(existsSync(stderrFile) ? readFileSync(stderrFile, "utf8") : "", replacements));
    if (!options.keep) removeFolder(home.root, 1);
  }
  process.off("SIGINT", onInterrupt);
  process.off("SIGTERM", onTerminate);
  const stderrFileKept = options.onServerStderr !== undefined;
  if (options.keep) options.onProgress?.(`Kept the throwaway homes in ${scratch}. They hold the --env values and server arguments you passed${stderrFileKept ? " and what the server wrote to standard error" : ""}; delete the folder when you are done.`);
  else clean();
  const [command, ...serverArgs] = redactArgs([path.win32.basename(options.server.command), ...options.server.args], known);
  return {
    schema: SCHEMA, tool: "mcp-proof", version: VERSION, generatedAt: new Date().toISOString(), system: systemInfo(),
    server: { command: command!, args: serverArgs, envNames: Object.keys(options.serverEnv) },
    results,
  };
}
