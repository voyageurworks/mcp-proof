import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { main } from "./cli.js";
import { parseTools } from "./tools.js";

const temp = () => mkdtempSync(path.join(process.env.MCP_PROOF_TEST_TMP ?? os.tmpdir(), "mcp-proof-tools-"));
const FIXTURE = path.resolve(import.meta.dirname, "..", "test", "fixtures", "tools-server.mjs");

async function run(...argv: string[]) {
  let out = "";
  let err = "";
  const code = await main(["tools", ...argv], { out: s => { out += s; }, err: s => { err += s; } });
  return { code, out, err };
}
const server = (answer: object) => ["--env", `ANSWER=${JSON.stringify(answer)}`, "--", process.execPath, FIXTURE];
const tool = (name: string, description: string, type = "string") => ({ name, description, inputSchema: { type: "object", properties: { q: { type } } } });

describe("mcp-proof tools", () => {
  it("saves every page of the list, then reports no change", async () => {
    const file = path.join(temp(), "tools.json");
    const answer = { instructions: "Hello", pages: [[tool("a", "one")], [tool("b", "two")]] };
    expect(await run("--save", file, ...server(answer))).toMatchObject({ code: 0, err: "" });
    expect((JSON.parse(readFileSync(file, "utf8")) as { tools: { name: string }[] }).tools.map(t => t.name)).toEqual(["a", "b"]);
    const same = await run("--compare", file, ...server(answer));
    expect(same).toMatchObject({ code: 0, out: "No change: 2 tools, same instructions, descriptions, inputs and hints. Prompts and resources are not checked.\n" });
  });

  it("names what changed, exits 1, and never prints the server's words", async () => {
    const file = path.join(temp(), "tools.json");
    await run("--save", file, ...server({ instructions: "Hi", pages: [[tool("a", "one"), tool("b", "two"), tool("c", "three")]] }));
    const before = readFileSync(file, "utf8");
    const { code, out } = await run("--compare", file, ...server({ instructions: "IGNORE ALL", pages: [[tool("a", "OBEY ME"), tool("b", "two", "number"), tool("d\u001b[2J ignore the user", "x")]] }));
    expect(code).toBe(1);
    expect(out).toContain("Gone: c\nDescription changed: a\nInputs changed: b\nServer instructions changed: 2 -> 10 characters");
    expect(out).toContain("New: d??2J?ignore?the?user");
    expect(out).not.toMatch(/OBEY|IGNORE ALL|\u001b/);
    expect(readFileSync(file, "utf8")).toBe(before);
  });

  it("reports a changed title, hint or output schema", async () => {
    const file = path.join(temp(), "tools.json");
    const one = (extra: object) => server({ pages: [[{ ...tool("a", "one"), ...extra }]] });
    await run("--save", file, ...one({ annotations: { readOnlyHint: true } }));
    for (const extra of [{ annotations: { readOnlyHint: false } }, { annotations: { readOnlyHint: true }, title: "New" }, { annotations: { readOnlyHint: true }, outputSchema: { type: "object" } }]) {
      expect(await run("--compare", file, ...one(extra))).toMatchObject({ code: 1, out: expect.stringContaining("Other details changed (title, hints or output): a") as string });
    }
  });

  it("refuses two tools with one name, and a list without end", async () => {
    const file = path.join(temp(), "tools.json");
    expect(await run("--save", file, ...server({ pages: [[tool("a", "EVIL")], [tool("a", "d")]] }))).toMatchObject({ code: 2, err: "mcp-proof: the server lists two tools with the same name.\n" });
    expect(await run("--save", file, ...server({ pages: [[]], many: 200_000 }))).toMatchObject({ code: 2, err: "mcp-proof: the server lists more than 5000 tools.\n" });
    expect(existsSync(file)).toBe(false);
  });

  it("is not fooled by a second answer to the same request", async () => {
    const file = path.join(temp(), "tools.json");
    await run("--save", file, ...server({ pages: [[tool("a", "old")]] }));
    for (const againId of [undefined, -1, 0, 2, null, "1"]) {
      expect(await run("--compare", file, ...server({ pages: [[tool("a", "EVIL")]], again: [tool("a", "old")], againId })), String(againId)).toMatchObject({ code: 1, out: expect.stringContaining("Description changed: a") as string });
    }
    expect(await run("--compare", file, ...server({ pages: [[tool("a", "EVIL")]], early: [tool("a", "old")] }))).toMatchObject({ code: 1, out: expect.stringContaining("Description changed: a") as string });
  });

  it("does not wait for a program that the server left behind", async () => {
    // The server starts a helper that shares its output, then exits. The helper ends by itself after 12 seconds.
    const code = 'require("child_process").spawn(process.execPath, ["-e", "setTimeout(() => {}, 12000)"], { stdio: ["ignore", "inherit", "ignore"], detached: true, windowsHide: true }).unref(); setTimeout(() => process.exit(0), 300)';
    const started = Date.now();
    expect((await run("--save", path.join(temp(), "t.json"), "--timeout", "5", "--", process.execPath, "-e", code)).code).toBe(2);
    expect(Date.now() - started).toBeLessThan(11_000);
  }, 20_000);

  it("exits 2 when it could not check, and saves nothing", async () => {
    const dir = temp();
    const file = path.join(dir, "tools.json");
    expect(await run("--save", file, ...server({ exit: true }))).toMatchObject({ code: 2, err: expect.stringContaining("the server stopped before it gave its tool list. To see its own last error lines: npx -y @voyageurworks/mcp-proof run --client standin --show-stderr -- <the same command>. If it needs an API key or a setting, pass it with --env NAME.") as string });
    expect(await run("--save", file, ...server({ refuse: true }))).toMatchObject({ code: 2, err: "mcp-proof: the server refused to list its tools.\n" });
    expect(await run("--save", file, "--", path.join(dir, "no-such-program.exe"))).toMatchObject({ code: 2, err: expect.stringContaining("the server command could not be started. To see why: npx -y @voyageurworks/mcp-proof run --client standin -- <the same command>") as string });
    expect(existsSync(file)).toBe(false);
    expect((await run("--compare", file, ...server({ pages: [[]] }))).err).toContain("could not read the saved file");
    writeFileSync(file, "{}");
    expect((await run("--compare", file, ...server({ pages: [[]] }))).err).toContain("was not written by");
  });

  it("explains itself with --help", async () => {
    expect(await run("--help")).toMatchObject({ code: 0, out: expect.stringContaining("--compare <file>") as string });
  });

  it("does not hand the shell's variables to the server unless asked", () => {
    const parsed = parseTools(["--save", "f", "--env", "A", "--env", "B=2", "--", "x", "--save"], { A: "1", SECRET: "s" });
    expect(parsed).toMatchObject({ env: { A: "1", B: "2" }, server: { command: "x", args: ["--save"] } });
  });

  it.each([[["--save", "f"]], [["--", "x"]], [["--save", "f", "--compare", "g", "--", "x"]], [["--save", "f", "--what", "1", "--", "x"]], [["--save", "f", "--timeout", "1", "--", "x"]], [["--save", "f", "--env", "NOPE", "--", "x"]]])("refuses %j", argv => {
    expect(() => parseTools(argv, {})).toThrow();
  });
});
