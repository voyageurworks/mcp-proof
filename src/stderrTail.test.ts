import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { main } from "./cli.js";
import { SELF } from "./run.js";
import { stderrTail, tailFile } from "./stderrTail.js";

describe("stderrTail", () => {
  it("keeps the last lines, drops empty ones and cuts very long ones", () => {
    const text = Array.from({ length: 40 }, (_, i) => `line ${i}`).join("\r\n") + "\n\n" + "x".repeat(1000) + "\n";
    const lines = stderrTail(text);
    expect(lines).toHaveLength(15);
    expect(lines[0]).toBe("line 26");
    expect(lines.at(-1)).toBe(`${"x".repeat(300)}...`);
  });
  it("removes colour codes, window-title codes and control characters, so server text cannot drive the terminal", () => {
    expect(stderrTail("\u001b[31mred\u001b[0m \u001b]0;title\u0007plain\u0008\u0000\u009b2J")).toEqual(["red plain2J"]);
  });
  it("replaces given values and paths", () => {
    expect(stderrTail("bad key FAKE-1234 in /tmp/home-x/work", [["FAKE-1234", "<env value>"], ["/tmp/home-x", "<home>"]])).toEqual(["bad key <env value> in <home>/work"]);
  });
  it("replaces a value even when a colour code splits it", () => {
    expect(stderrTail("key FAKE-\u001b[1m1234\u001b[0m", [["FAKE-1234", "<env value>"]])).toEqual(["key <env value>"]);
  });
  it("replaces every line of a value with line breaks, also when its start is not among the lines shown", () => {
    const value = ["-----BEGIN-----", ...Array.from({ length: 30 }, (_, i) => `FAKEline${i}`), "zz9="].join("\n");
    const shown = stderrTail(`bad key:\r\n${value.replaceAll("\n", "\r\n")}\r\nend`, [[value, "<env value>"]]);
    expect(shown.join(" ")).not.toMatch(/FAKE|BEGIN|zz9/);
    expect(shown.at(-1)).toBe("end");
  });
  it("is quick for a very long line or very many lines", () => {
    for (const piece of ["/", "\\", " ", "\n", "/\n", "\u001b[", "\u001b]", "/home/"]) {
      const began = performance.now();
      stderrTail(piece.repeat(Math.ceil(512 * 1024 / piece.length)), [["some-value", "x"]]);
      expect(performance.now() - began, JSON.stringify(piece)).toBeLessThan(2000);
    }
  }, 60_000);
  it("is empty when nothing was written", () => { expect(stderrTail("\n \n")).toEqual([]); });
});

describe("tailFile", () => {
  it("keeps the end of a long output, starting at a whole line", () => {
    const file = path.join(mkdtempSync(path.join(os.tmpdir(), "mcp-proof-tail-")), "err.txt");
    const keep = tailFile(file, 100);
    for (let i = 0; i < 200; i++) keep(Buffer.from(`line number ${i}\n`));
    const text = readFileSync(file, "utf8");
    expect(text.endsWith("line number 199\n")).toBe(true);
    expect(text.length).toBeLessThanOrEqual(200);
    expect(text).toMatch(/^line number \d+\n/);
  });
});

describe("tailFile with one huge line", () => {
  it("drops the whole line, not only its start", () => {
    const file = path.join(mkdtempSync(path.join(os.tmpdir(), "mcp-proof-tail-")), "err.txt");
    const keep = tailFile(file, 100);
    keep(Buffer.from(`${"x".repeat(250)}FAKE-lo`));
    keep(Buffer.from("nger-value rest"));
    keep(Buffer.from(" of it\nnext line\n"));
    expect(readFileSync(file, "utf8")).toBe("next line\n");
  });
});

describe("run --show-stderr", () => {
  // The marker is made upper case at run time, so the command line itself (which is in the record) does not hold it.
  const boom = "process.stderr.write('server says'.toUpperCase()+': '+process.env.MY_VAR+' is not a valid key\\n');setTimeout(()=>process.exit(3),50)";
  const run = async (extra: string[], script = boom, serverArgs: string[] = []) => {
    const out: string[] = [];
    const err: string[] = [];
    const scratch = mkdtempSync(path.join(process.env.MCP_PROOF_TEST_TMP ?? os.tmpdir(), "mcp-proof-stderr-"));
    const code = await main(["run", "--client", "standin", "--timeout", "30", "--scratch", scratch, "--env", "MY_VAR=FAKE-value-123", ...extra, "--", process.execPath, "-e", script, ...serverArgs], { out: s => { out.push(s); }, err: s => { err.push(s); } });
    return { code, out: out.join(""), err: err.join(""), scratch };
  };

  it("shows what the server wrote, without the --env value, and leaves nothing behind", async () => {
    const result = await run(["--show-stderr"]);
    expect(result.code).toBe(1);
    expect(result.err).toContain("SERVER SAYS: <env value> is not a valid key");
    expect(result.err).not.toContain("FAKE-value-123");
    expect(existsSync(result.scratch) ? readdirSync(result.scratch) : []).toEqual([]);
  });
  it("keeps server text out of the record", async () => {
    const result = await run(["--show-stderr", "--json"]);
    expect(result.out).not.toContain("SERVER SAYS");
    expect(JSON.parse(result.out).results[0].label).toBe("failed");
    expect(result.err).toContain("SERVER SAYS");
  });
  it("shows nothing without the option, and says the option exists", async () => {
    const result = await run([]);
    expect(result.err).not.toContain("SERVER SAYS");
    expect(result.err).toContain("--show-stderr");
  });
  it("shortens the real home folder to ~, so a pasted line does not carry a username", async () => {
    const result = await run(["--show-stderr"], "console.error('no config in '+require('node:path').join(process.argv[1],'app','config.json'));setTimeout(()=>process.exit(3),50)", [os.homedir()]);
    expect(result.err).toMatch(/no config in ~[\\/]app[\\/]config\.json/);
    expect(result.err).not.toContain(os.homedir());
  });
  it("says so when the server wrote nothing", async () => {
    const result = await run(["--show-stderr"], "setTimeout(()=>process.exit(3),50)");
    expect(result.err).toContain("wrote nothing to standard error");
  });
  it("hides a value whole when another value is its beginning", async () => {
    const result = await run(["--show-stderr", "--env", "SHORT=FAKE"]);
    expect(result.err).toContain("SERVER SAYS: <env value> is not");
  });
  it("never lets raw server output through to the real terminal, with or without the option", () => {
    for (const extra of [[], ["--show-stderr"]]) {
      const result = spawnSync(process.execPath, [SELF, "run", "--client", "standin", "--env", "MY_VAR=FAKE-value-123", ...extra, "--", process.execPath, "-e", boom], { encoding: "utf8", timeout: 60_000 });
      expect(result.stderr + result.stdout).not.toContain("FAKE-value-123");
      expect(result.stderr.includes("SERVER SAYS")).toBe(extra.length > 0);
    }
  });
  it("does not wait for a process the server left behind that still holds the error stream", () => {
    const file = path.join(mkdtempSync(path.join(os.tmpdir(), "mcp-proof-hold-")), "err.txt");
    const script = "require('node:child_process').spawn(process.execPath,['-e','setTimeout(()=>{},9000)'],{stdio:['ignore','ignore','inherit'],detached:true}).unref();console.error('bye');process.exit(3)";
    const started = Date.now();
    const result = spawnSync(process.execPath, [SELF, "wrap", "--log", `${file}.log`, "--stderr", file, "--", process.execPath, "-e", script], { stdio: ["pipe", "pipe", "ignore"], timeout: 30_000 });
    expect(result.status).toBe(3);
    expect(Date.now() - started).toBeLessThan(6_000);
    expect(readFileSync(file, "utf8")).toContain("bye");
  });
});
