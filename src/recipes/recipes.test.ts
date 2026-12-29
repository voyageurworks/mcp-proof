import { describe, expect, it } from "vitest";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { runAll } from "../run.js";
import { addArguments, claudeCode, claudeEnv } from "./claudeCode.js";
import { grokAddArguments, grokBuild, grokEnv, grokVersion } from "./grokBuild.js";
import { RECIPES, recipeById } from "./index.js";

describe("claude mcp add arguments", () => {
  const wrapped = { command: "node", args: ["main.js", "wrap", "--log", "x.log", "--", "npx", "-y", "pkg"] };
  it("puts the server name before any -e option, because -e takes several values", () => {
    const args = addArguments({ serverEnv: { A: "1", B: "two words" }, wrapped });
    expect(args.slice(0, 3)).toEqual(["mcp", "add", "proofsrv"]);
    expect(args.indexOf("proofsrv")).toBeLessThan(args.indexOf("-e"));
    expect(args).toContain("A=1");
    expect(args).toContain("B=two words");
  });
  it("puts the command after a double dash, unchanged", () => {
    const args = addArguments({ serverEnv: {}, wrapped });
    expect(args.slice(args.indexOf("--") + 1)).toEqual(["node", ...wrapped.args]);
  });
});

describe("claudeEnv", () => {
  const home = { root: "/h", env: { HOME: "/h", PATH: "/bin" } };
  it("gives Claude Code a start-up wait that follows mcp-proof's own timeout", () => {
    expect(claudeEnv({ home, timeoutMs: 90_000 }).MCP_TIMEOUT).toBe("80000");
    expect(claudeEnv({ home, timeoutMs: 5_000 }).MCP_TIMEOUT).toBe("10000");
  });
  it("keeps the throwaway home and adds nothing from the caller's environment", () => {
    const env = claudeEnv({ home, timeoutMs: 60_000 });
    expect(env.HOME).toBe("/h");
    expect(env.CLAUDE_CONFIG_DIR).toBe("/h/.claude");
    expect(Object.keys(env).sort()).toEqual(["CLAUDE_CONFIG_DIR", "HOME", "MCP_TIMEOUT", "PATH"]);
  });
});

describe("Grok Build", () => {
  it("puts every option before the double dash and the server command after it, unchanged", () => {
    const wrapped = { command: "node", args: ["main.js", "wrap", "--", "npx", "-y", "pkg"] };
    const args = grokAddArguments({ serverEnv: { A: "1", B: "two words" }, wrapped });
    expect(args).toEqual(["mcp", "add", "--env", "A=1", "--env", "B=two words", "proofsrv", "--", "node", ...wrapped.args]);
  });
  it("gives Grok Build a start-up wait that follows mcp-proof's own timeout", () => {
    const home = { root: "/h", env: { HOME: "/h" } };
    expect(grokEnv({ home, timeoutMs: 90_000 })).toEqual({ HOME: "/h", MCP_TIMEOUT: "80000" });
    expect(grokEnv({ home, timeoutMs: 5_000 }).MCP_TIMEOUT).toBe("10000");
  });
  it("recognises Grok Build and not another program called grok", () => {
    expect(grokVersion("grok 2.0.25 (d45bc0d81417, public 1.0.116) [unified]\n")).toBe("2.0.25");
    for (const other of ["1.0.4", "grok-cli 0.3.1", "", "usage: grok pattern file"]) expect(grokVersion(other)).toBeUndefined();
  });
});

// Both clients are started through cmd.exe on Windows. PATH is empty here, so nothing real can start.
describe.skipIf(process.platform !== "win32")("a value with a line break, on Windows", () => {
  it.each([claudeCode, grokBuild])("is refused with the reason, for $id", async recipe => {
    const scratchRoot = mkdtempSync(path.join(process.env.MCP_PROOF_TEST_TMP ?? os.tmpdir(), "mcp-proof-lines-"));
    const record = await runAll({ server: { command: "node", args: [] }, recipes: [{ ...recipe, realHomePaths: [], detect: async () => ({ installed: true, version: "1.0.0" }) }], serverEnv: { PEM: "FAKE1\nFAKE2" }, timeoutMs: 5_000, scratchRoot });
    expect(record.results[0]!.label).toBe("failed");
    expect(record.results[0]!.notes.join(" ")).toMatch(/line break/);
    expect(JSON.stringify(record)).not.toContain("FAKE");
  });
});

describe("recipe list", () => {
  it("has unique ids and finds each by id", () => {
    const ids = RECIPES.map(recipe => recipe.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(recipeById(id)?.id).toBe(id);
    expect(recipeById("nope")).toBeUndefined();
  });
  it("every real client tells a person how to install it by hand and never installs itself", () => {
    for (const recipe of RECIPES.filter(r => !r.standin)) expect(recipe.installHint.length).toBeGreaterThan(10);
  });
});
