import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { explainFailure, parseProcess } from "./why.js";

const ROOT = path.resolve(import.meta.dirname, "..");
const MAIN = path.join(ROOT, "dist", "main.js");

describe("parseProcess: what the wrapper saw the server process do", () => {
  it("reads a spawn error code and an exit record, ignoring message lines and damage", () => {
    const text = [
      JSON.stringify({ t: 1, direction: "client-to-server", kind: "request", method: "initialize", id: 0 }),
      "not json",
      JSON.stringify({ t: 2, process: "spawn-error", code: "ENOENT" }),
      JSON.stringify({ t: 3, process: "exit", code: 3, afterMs: 80, clientClosed: false }),
    ].join("\n");
    expect(parseProcess(text)).toEqual({ spawnError: "ENOENT", exit: { code: 3, afterMs: 80, clientClosed: false } });
  });
  it("keeps only safe values: an errno-looking code, a number, a boolean", () => {
    const text = [
      JSON.stringify({ process: "spawn-error", code: "C:\\Users\\someone\\secret path" }),
      JSON.stringify({ process: "exit", code: "7; rm", afterMs: "x", clientClosed: "yes" }),
    ].join("\n");
    expect(parseProcess(text)).toEqual({});
  });
  it("is empty for an empty log", () => {
    expect(parseProcess("")).toEqual({});
  });
});

describe("explainFailure", () => {
  it("says an early exit can be a missing variable and how to pass one", () => {
    const text = explainFailure({ methods: [], process: { exit: { code: 1, afterMs: 50, clientClosed: false } } });
    expect(text).toContain("--env NAME");
    expect(text).toMatch(/only basic variables/);
  });
  it("names the Python version as a possible cause only for a uv or uvx server that exited by itself", () => {
    const exited = { exit: { code: 1, afterMs: 900, clientClosed: false } };
    for (const command of ["uvx", "uv", "C:\\tools\\uvx.exe", "/usr/local/bin/uv"]) {
      expect(explainFailure({ methods: [], process: exited, command })).toContain("--python 3.13");
    }
    for (const command of ["npx", "node", "uvicorn", "/opt/uv/run.sh", undefined]) {
      expect(explainFailure({ methods: [], process: exited, command })).not.toContain("--python");
    }
    expect(explainFailure({ methods: [], process: { spawnError: "ENOENT" }, command: "uvx" })).not.toContain("--python");
  });
  it("says that a whole command line in one string was read as one program name", () => {
    const notFound = { spawnError: "ENOENT" };
    // On Windows cmd.exe looks for a bare name, so the same mistake shows as exit code 1.
    const byCmd = { exit: { code: 1, afterMs: 50, clientClosed: false } };
    for (const [process, command] of [[notFound, "npx -y @scope/pkg"], [notFound, "node server.js"], [byCmd, "npx -y pkg"]] as const) {
      const text = explainFailure({ methods: [], process, command });
      expect(text).toMatch(/read as one program name.*remove the quotes.*--server "npx -y your-mcp-server"/i);
      expect(text).not.toMatch(/spelling/);
      expect(text).not.toContain(command);
    }
    // A program that did start and has a space in its folder, and a name without a space, are not this mistake.
    for (const command of ["C:\\Program Files\\x\\server.exe", "npx", undefined]) expect(explainFailure({ methods: [], process: byCmd, command })).not.toMatch(/one program name/);
    expect(explainFailure({ methods: [], process: notFound, command: "npx" })).toMatch(/spelling/);
  });
  it("does not suggest variables when the command was never found", () => {
    expect(explainFailure({ methods: [], process: { spawnError: "ENOENT" } })).not.toContain("--env");
  });
  const none = {};
  it("says the command was not found, and what to check, for ENOENT", () => {
    const text = explainFailure({ methods: [], process: { spawnError: "ENOENT" } });
    expect(text).toMatch(/could not be started/);
    expect(text).toMatch(/not found/);
    expect(text).toMatch(/PATH/);
  });
  it("names another start error by its code and nothing else", () => {
    expect(explainFailure({ methods: [], process: { spawnError: "EACCES" } })).toContain("EACCES");
  });
  it("says a server that ended by itself exited, with its code, and points at stdout versus stderr", () => {
    const text = explainFailure({ methods: ["server/discover"], process: { exit: { code: 3, afterMs: 120, clientClosed: false } } });
    expect(text).toMatch(/exited/);
    expect(text).toContain("code 3");
    expect(text).toMatch(/standard error/);
  });
  it("adds a spelling hint for the exit codes a shell gives a program it cannot find, and not for others", () => {
    const hint = (code: number) => explainFailure({ methods: [], process: { exit: { code, afterMs: 50, clientClosed: false } } });
    for (const code of [1, 127, 9009]) expect(hint(code)).toMatch(/check the spelling/);
    for (const code of [0, 3, 2]) expect(hint(code)).not.toMatch(/spelling/);
  });
  it("does not call an exit after the client had gone an early exit", () => {
    const text = explainFailure({ methods: ["server/discover"], process: { exit: { code: 0, afterMs: 31000, clientClosed: true } } });
    expect(text).not.toMatch(/exited by itself/);
    expect(text).toMatch(/never answered/);
  });
  it("says a server that kept running but stayed silent was still running", () => {
    const text = explainFailure({ methods: ["server/discover", "tools/list"], process: none });
    expect(text).toMatch(/still running/);
    expect(text).toMatch(/standard output/);
  });
  it("keeps the old words when the client never reached the server at all", () => {
    expect(explainFailure({ methods: [], process: none })).toMatch(/never reached the server/);
  });
});

/** Runs the real wrapper around a command and returns the log text, so the log lines are tested for real. */
function wrapLog(server: string[], stdin: "ended" | "hold"): Promise<string> {
  const dir = mkdtempSync(path.join(process.env.MCP_PROOF_TEST_TMP ?? os.tmpdir(), "mcp-proof-why-"));
  const log = path.join(dir, "proof.log");
  return new Promise(resolve => {
    const child = spawn(process.execPath, [MAIN, "wrap", "--log", log, "--", ...server], { stdio: ["pipe", "ignore", "ignore"] });
    const finish = () => { try { resolve(readFileSync(log, "utf8")); } catch { resolve(""); } };
    child.on("close", finish);
    if (stdin === "hold") { setTimeout(() => { child.kill(); }, 1500); return; }
    // "ended": the client stays connected until the wrapper has noted how the process ended, however slow the computer is.
    const began = Date.now();
    const look = setInterval(() => {
      let text = "";
      try { text = readFileSync(log, "utf8"); } catch { /* not there yet */ }
      const seen = parseProcess(text);
      if (!seen.exit && !seen.spawnError && Date.now() - began < 15_000) return;
      clearInterval(look);
      child.kill();
    }, 50);
  });
}

describe("the wrapper records what the server process did (names, codes and times only)", () => {
  it("records an exit by itself, with its code, while the client was still connected", async () => {
    const text = await wrapLog([process.execPath, "-e", "process.exit(3)"], "ended");
    expect(parseProcess(text).exit).toMatchObject({ code: 3, clientClosed: false });
  }, 20_000);
  it("records a start error for a command that does not exist", async () => {
    const text = await wrapLog(["mcp-proof-no-such-command-xyz"], "ended");
    const seen = parseProcess(text);
    // On Windows the command runs through cmd, which exits with a code instead of failing to spawn.
    expect(seen.spawnError === "ENOENT" || (seen.exit?.code ?? 0) !== 0).toBe(true);
  }, 20_000);
  it("records nothing about an exit for a server that keeps running until the client kills the wrapper", async () => {
    const text = await wrapLog([process.execPath, "-e", "setInterval(()=>{},1000)"], "hold");
    expect(parseProcess(text).exit).toBeUndefined();
  });
});
