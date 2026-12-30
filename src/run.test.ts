import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { renderBadges } from "./badge.js";
import { validate } from "./compat.js";
import { standin } from "./recipes/standin.js";
import { runAll } from "./run.js";
import { renderNotes, renderSummary, renderTable } from "./table.js";
import type { Recipe } from "./types.js";

const ROOT = path.resolve(import.meta.dirname, "..");
const SELF = path.join(ROOT, "dist", "main.js");
const FIXTURE = path.join(ROOT, "test", "fixtures", "echo-server.mjs");
const scratch = () => mkdtempSync(path.join(process.env.MCP_PROOF_TEST_TMP ?? os.tmpdir(), "mcp-proof-run-"));
const server = { command: process.execPath, args: [FIXTURE] };

describe("runAll with the stand-in client", () => {
  it("labels a working server verified and records only method names", async () => {
    const root = scratch();
    const record = await runAll({ server, recipes: [standin], serverEnv: {}, timeoutMs: 30_000, scratchRoot: root, self: SELF });
    expect(validate(record)).toEqual([]);
    const result = record.results[0]!;
    expect(result.label).toBe("verified");
    expect(result.standin).toBe(true);
    expect(result.methods).toEqual(["initialize", "notifications/initialized", "tools/list"]);
    expect(result.realHome).toBe("unknown");
    // The throwaway homes are removed, and no private path reaches the record.
    expect(readdirSync(root).filter(name => name.startsWith("home-"))).toEqual([]);
    expect(JSON.stringify(record)).not.toContain(root);
  });

  it("labels a server whose tools/list fails as started", async () => {
    const record = await runAll({ server, recipes: [standin], serverEnv: { ECHO_SERVER_MODE: "no-tools" }, timeoutMs: 30_000, scratchRoot: scratch(), self: SELF });
    expect(record.results[0]!.label).toBe("started");
  });

  it("labels a server that exits at once as failed, and gives the same help as for a real client", async () => {
    const record = await runAll({ server, recipes: [standin], serverEnv: { ECHO_SERVER_MODE: "exit-early" }, timeoutMs: 30_000, scratchRoot: scratch(), self: SELF });
    expect(record.results[0]!.label).toBe("failed");
    const notes = record.results[0]!.notes.join(" ");
    expect(notes).toMatch(/exited by itself \(exit code 3\).*Run the command on its own.*--env NAME/);
    expect(notes).not.toMatch(/exited or timed out/);
  });

  it("labels a server that does not exist as failed", async () => {
    const record = await runAll({ server: { command: path.join(ROOT, "no-such-server.exe"), args: [] }, recipes: [standin], serverEnv: {}, timeoutMs: 30_000, scratchRoot: scratch(), self: SELF });
    expect(record.results[0]!.label).toBe("failed");
    expect(record.results[0]!.notes.join(" ")).toMatch(/could not be started/);
  });

  it("times out a server that never answers", async () => {
    const silent = { command: process.execPath, args: ["-e", "setInterval(() => {}, 1000)"] };
    const started = Date.now();
    const record = await runAll({ server: silent, recipes: [standin], serverEnv: {}, timeoutMs: 5_000, scratchRoot: scratch(), self: SELF });
    expect(record.results[0]!.label).toBe("failed");
    expect(record.results[0]!.notes.join(" ")).toMatch(/still running when the client gave up/);
    expect(Date.now() - started).toBeLessThan(30_000);
  });

  it("records the names of server variables but never their values, and hides login-looking arguments", async () => {
    const value = "FAKE-value-" + "q".repeat(20);
    const record = await runAll({ server: { command: process.execPath, args: [FIXTURE, "--api-key", value] }, recipes: [standin], serverEnv: { MY_SERVER_VAR: value }, timeoutMs: 30_000, scratchRoot: scratch(), self: SELF });
    const text = JSON.stringify(record);
    expect(text).not.toContain(value);
    expect(record.server.envNames).toEqual(["MY_SERVER_VAR"]);
    expect(record.server.args[1]).toBe("--api-key");
    expect(record.server.args[2]).toBe("<redacted>");
  });
});

describe("no secret and no user name in anything that is written or printed", () => {
  it("holds for the record, the table, the badges, the summary and the notes", async () => {
    const dsn = "postgres://user:FAKEpw@private-host/db";
    const args = ["C:\\Users\\someone\\srv.mjs", "/home/someone/srv.mjs", "--dsn2", dsn, "--header", "Authorization: Bearer FAKEheader", "--pat", "FAKEpat", "--token=FAKEtoken", "https://h/?token=FAKEparam", "https://user:FAKEuser@h/", "-y", "@scope/pkg@1.2.3"];
    // A client that repeats the whole server entry in its own error, far enough along that a cut would fall inside a value.
    const chatty: Recipe = { id: "chatty", name: "Chatty", realHomePaths: [], installHint: "", detect: async () => ({ installed: true, version: "1.0.0" }), run: async context => ({ commands: [`chatty add ${context.wrapped.args.join(" ")}`], exitCode: 1, timedOut: false, notes: [`could not add: ${context.wrapped.args.slice(-args.length).join(" ")}`] }) };
    const record = await runAll({ server: { command: "C:\\Users\\someone\\bin\\npx.cmd", args }, recipes: [chatty], serverEnv: { MYDSN: dsn }, timeoutMs: 5_000, scratchRoot: scratch(), self: SELF });
    const everything = [JSON.stringify(record), renderTable(record), renderSummary(record), ...renderNotes(record), ...renderBadges(record).map(file => file.content)].join("\n");
    expect(everything).not.toMatch(/FAKE|someone|private-host/);
    expect(record.server.args.slice(-2)).toEqual(["-y", "@scope/pkg@1.2.3"]);
    expect(record.server.args.slice(0, 4)).toEqual(["~\\srv.mjs", "~/srv.mjs", "--dsn2", "<redacted>"]);
  });
});

// Windows does not delete a folder that is the current folder of a running program.
describe.skipIf(process.platform !== "win32")("a server that leaves a program running in the throwaway home", () => {
  const run = (lives: number) => {
    const root = scratch();
    const pidFile = path.join(root, "pid.txt");
    const left = `const c=require("node:child_process").spawn(process.execPath,["-e","setTimeout(()=>{},${lives})"],{cwd:require("node:os").homedir(),stdio:"ignore",detached:true,windowsHide:true});require("node:fs").writeFileSync(${JSON.stringify(pidFile)},String(c.pid));c.unref();import(${JSON.stringify(pathToFileURL(FIXTURE).href)})`;
    const out = path.join(root, "proof");
    const result = spawnSync(process.execPath, [SELF, "run", "--client", "standin", "--scratch", path.join(root, "s"), "--out", out, "--", process.execPath, "-e", left], { encoding: "utf8" });
    return { result, out, root, stop: () => { try { process.kill(Number(readFileSync(pidFile, "utf8"))); } catch { /* gone */ } } };
  };
  it("keeps the result and the exit code, and names the folder that stays behind", () => {
    const { result, out, root, stop } = run(60_000);
    try {
      expect(result.stderr).not.toMatch(/\n\s+at /);
      expect(result.status).toBe(0);
      expect(JSON.parse(readFileSync(path.join(out, "compat.json"), "utf8")).results[0].label).toBe("verified");
      const [left] = readdirSync(path.join(root, "s"));
      expect(result.stderr.split("\n").filter(line => line.includes(path.join(root, "s", left!)) && line.includes("--env"))).toHaveLength(1);
    } finally { stop(); }
  }, 60_000);
  it("waits for a program that ends soon, and says nothing", () => {
    const { result, root, stop } = run(2_500);
    try {
      expect(result.status).toBe(0);
      expect(readdirSync(path.join(root, "s"))).toEqual([]);
      expect(result.stderr).not.toContain("Could not delete");
    } finally { stop(); }
  }, 60_000);
});

describe("runAll with a missing client", () => {
  it("reports not-installed with the install hint and runs nothing", async () => {
    const missing: Recipe = { id: "ghost", name: "Ghost Client", realHomePaths: [], installHint: "Install Ghost by hand.", detect: async () => ({ installed: false }), run: async () => { throw new Error("must not run"); } };
    const record = await runAll({ server, recipes: [missing], serverEnv: {}, timeoutMs: 5_000, scratchRoot: scratch(), self: SELF });
    expect(record.results[0]).toMatchObject({ label: "not-installed", commands: [], installHint: "Install Ghost by hand." });
    expect(existsSync(SELF)).toBe(true);
  });

  it("explains a failure in plain words even when the client gave no reason", async () => {
    const silent: Recipe = { id: "silent", name: "Silent", realHomePaths: [], installHint: "", detect: async () => ({ installed: true, version: "1.0.0" }), run: async () => ({ commands: [], exitCode: 0, timedOut: false, notes: [] }) };
    const record = await runAll({ server, recipes: [silent], serverEnv: {}, timeoutMs: 5_000, scratchRoot: scratch(), self: SELF });
    expect(record.results[0]!.label).toBe("failed");
    expect(record.results[0]!.notes[0]).toMatch(/never reached the server/);
  });

  it("says where a started-but-not-verified server stopped", async () => {
    const record = await runAll({ server, recipes: [standin], serverEnv: { ECHO_SERVER_MODE: "no-tools" }, timeoutMs: 30_000, scratchRoot: scratch(), self: SELF });
    expect(record.results[0]!.label).toBe("started");
    expect(record.results[0]!.notes.join(" ")).toMatch(/tools\/list was not answered/);
  });

  it("reports a recipe that throws as failed instead of crashing", async () => {
    const broken: Recipe = { id: "broken", name: "Broken", realHomePaths: [], installHint: "", detect: async () => ({ installed: true, version: "1.0.0" }), run: async () => { throw Object.assign(new Error("boom"), { code: "EBOOM" }); } };
    const record = await runAll({ server, recipes: [broken], serverEnv: {}, timeoutMs: 5_000, scratchRoot: scratch(), self: SELF });
    expect(record.results[0]!.label).toBe("failed");
    expect(record.results[0]!.notes[0]).toContain("EBOOM");
  });
});
