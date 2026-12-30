import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { main } from "./cli.js";
import { SETUP_PROMPT, defaultServer, needsWarmUp, nextHints, setupCommand, setupSteps } from "./setup.js";

const root = path.resolve(import.meta.dirname, "..");
const capture = () => {
  const out: string[] = [];
  const err: string[] = [];
  return { out, err, io: { out: (s: string) => void out.push(s), err: (s: string) => void err.push(s) } };
};
const project = (json: string) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "mcp-proof setup-"));
  writeFileSync(path.join(dir, "package.json"), json);
  return dir;
};

describe("setup steps", () => {
  it("includes the warm-up only for a server that has to be downloaded", () => {
    expect(needsWarmUp("npx -y my-server")).toBe(true);
    expect(needsWarmUp("uvx my-server")).toBe(true);
    expect(needsWarmUp("pnpm dlx my-server")).toBe(true);
    expect(needsWarmUp("node ./dist/main.js")).toBe(false);
    expect(setupSteps({ server: "npx -y my-server", out: "proof", ci: false })).toContain("Warm up your server once");
    expect(setupSteps({ server: "node ./dist/main.js", out: "proof", ci: false })).not.toContain("Warm up");
  });
  it("prints the run with the server and the folder filled in, the labels and where the evidence goes", () => {
    const text = setupSteps({ server: "node ./dist/main.js --flag", out: "my proof", ci: false });
    expect(text).toContain('run --out "my proof" "--" node ./dist/main.js --flag\n');
    for (const label of ["verified", "started", "failed", "not-installed"]) expect(text).toContain(label);
    expect(text).toContain("my proof/table.md");
    expect(text).not.toContain("voyageurworks/mcp-proof@v0");
    expect(setupSteps({ server: "node x.js", out: "proof", ci: true })).toContain("voyageurworks/mcp-proof@v0");
  });
});

describe("the default server", () => {
  it("comes from the package name in ./package.json, and only when that name is a plausible package name", () => {
    expect(defaultServer(project('{"name":"@me/cool-server"}'))).toBe("npx -y @me/cool-server");
    expect(defaultServer(project('{"name":"cool-server"}'))).toBe("npx -y cool-server");
    expect(defaultServer(project('{"name":"x; rm -rf /"}'))).toBeUndefined();
    expect(defaultServer(project("not json"))).toBeUndefined();
    expect(defaultServer(project("{}"))).toBeUndefined();
    expect(defaultServer(path.join(os.tmpdir(), "no-such-folder-for-mcp-proof"))).toBeUndefined();
  });
});

describe("the setup command", () => {
  it("prints the steps from flags", async () => {
    const c = capture();
    expect(await setupCommand(["--server", "node s.js", "--out", "ev"], { ...c.io, cwd: "/x" })).toBe(0);
    expect(c.out.join("")).toContain('run --out ev "--" node s.js\n');
  });
  it("asks when it is interactive, offering the package name as the default", async () => {
    const cwd = project('{"name":"cool-server"}');
    const asked: string[] = [];
    const answers = ["", ""];
    const c = capture();
    expect(await setupCommand([], { ...c.io, cwd, interactive: true, ask: async question => (asked.push(question), answers.shift() ?? "") })).toBe(0);
    expect(asked[0]).toContain("[npx -y cool-server]");
    expect(c.out.join("")).toContain("Server: npx -y cool-server");
    expect(c.out.join("")).toContain("Evidence folder: proof");
  });
  it("says what to do when there is no server to prove, and prints usage and the prompt without doing anything", async () => {
    const none = capture();
    expect(await setupCommand([], { ...none.io, cwd: path.join(os.tmpdir(), "no-such-folder-for-mcp-proof") })).toBe(2);
    expect(none.err.join("")).toMatch(/say which server to prove/);
    const help = capture();
    expect(await main(["setup", "--help"], help.io)).toBe(0);
    expect(help.out.join("")).toMatch(/Usage: mcp-proof setup/);
    const prompt = capture();
    expect(await main(["setup", "--prompt"], prompt.io)).toBe(0);
    expect(prompt.out.join("").trim()).toBe(SETUP_PROMPT);
  });
  it("the missing-server error of run points at setup", async () => {
    const c = capture();
    expect(await main(["run"], c.io)).toBe(2);
    expect(c.err.join("")).toMatch(/mcp-proof setup/);
  });
});

describe("next-step hints", () => {
  it("explain a run with nothing installed, a verified run, a failure and not-installed clients", () => {
    expect(nextHints(["not-installed", "not-installed"], { server: "npx" }).join("\n")).toMatch(/No client was found/);
    expect(nextHints(["verified"], { out: "proof", server: "npx" }).join("\n")).toContain("Paste proof/table.md");
    expect(nextHints(["verified"], { server: "npx" }).join("\n")).toMatch(/--out proof/);
    const failed = nextHints(["failed"], { server: "npx" }).join("\n");
    expect(failed).toMatch(/run it once yourself first/);
    expect(failed).toMatch(/--timeout 180/);
    expect(nextHints(["verified", "not-installed"], { server: "npx" }).join("\n")).toMatch(/not a failure/);
  });
});

describe("the documents carry the same text the command prints", () => {
  it("docs/setup-prompt.md has the paste-in prompt, word for word", () => {
    expect(readFileSync(path.join(root, "docs", "setup-prompt.md"), "utf8").replace(/\r\n/g, "\n")).toContain(SETUP_PROMPT);
  });
});

describe("the printed run command, pasted into a real shell", () => {
  const words = ["my servers\\my server.js", "C:\\a\\b.js", "@scope/pkg@1.2.3", "@scope", "-y", "--flag=a b", "--python=3.13", "--a.b:c", "-Dfoo.bar=1", "-a-b.c", "-p:3000", "1.10", "a,b", "a;b", "a&b|c", "(x)", "{x}", "[x]", "#x", "~", "*.js", "it's", "<x>", "a^b", "50%", "https://h/p?a=1&b=2", "--", "007", "1.0", "0x10", "5kb", "1e3", "+5", "last"];
  // The printed line, with a program that shows its arguments in the place of npx.
  const line = (dir: string) => {
    const show = path.join(dir, "show.cjs");
    writeFileSync(show, "process.stdout.write(JSON.stringify(process.argv.slice(2)))");
    const text = setupSteps({ server: `node ${words.map(word => `"${word}"`).join(" ")}`, out: "my proof", ci: false });
    expect(text).not.toMatch(/Check this line/);
    return text.split("\n").find(row => row.includes(" run --out "))!.trim().replace("npx -y @voyageurworks/mcp-proof", `node ${show.replaceAll("\\", "/")}`);
  };
  const shells: Array<[string, (command: string) => ReturnType<typeof spawnSync>]> = process.platform === "win32"
    ? [["PowerShell", command => spawnSync("powershell.exe", ["-NoProfile", "-Command", command], { encoding: "utf8" })], ["cmd", command => spawnSync("cmd.exe", ["/d", "/s", "/c", `"${command}"`], { encoding: "utf8", windowsVerbatimArguments: true })]]
    : [["sh", command => spawnSync("sh", ["-c", command], { encoding: "utf8" })]];
  it.each(shells)("gives the server every word unchanged in %s", (_, shell) => {
    const result = shell(line(mkdtempSync(path.join(process.env.MCP_PROOF_TEST_TMP ?? os.tmpdir(), "mcp-proof-paste-"))));
    expect(JSON.parse(String(result.stdout))).toEqual(["run", "--out", "my proof", "--", "node", ...words]);
  }, 60_000);
  // npx.ps1 of npm 10 and the .ps1 file of an installed copy hand on $args, and PowerShell takes the first bare -- out of that.
  it.skipIf(process.platform !== "win32")("gives the server every word unchanged through a .ps1 file, as npm makes them", () => {
    const dir = mkdtempSync(path.join(process.env.MCP_PROOF_TEST_TMP ?? os.tmpdir(), "mcp-proof-ps1-"));
    const command = line(dir).replace(/^node (\S+)\.cjs/, "$1.ps1");
    writeFileSync(path.join(dir, "show.ps1"), '& node "$PSScriptRoot/show.cjs" $args\r\nexit $LASTEXITCODE\r\n');
    const result = spawnSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", command], { encoding: "utf8" });
    expect(JSON.parse(result.stdout)).toEqual(["run", "--out", "my proof", "--", "node", ...words]);
  }, 60_000);
  it("says so when no quoting works everywhere", () => {
    for (const word of ["$HOME", "a`b", "wow!", "%PATH%", "C:\\dir\\", "\\\\host\\x", "a\u201cb", "a\u201db", "a\u201eb", "a\nb", "a\rb"]) expect(setupSteps({ server: `node '${word}'`, out: "proof", ci: false }), word).toMatch(/Check this line before you paste it/);
    expect(setupSteps({ server: "node s.js", out: "proof", ci: false })).not.toMatch(/Check this line/);
  });
  it("keeps a backslash before a quote, and more than one at the end, inside the word", () => {
    const printed = (word: string) => setupSteps({ server: `node '${word}'`, out: "proof", ci: false }).split("\n").find(row => row.includes(" run --out "))!.trim();
    expect(printed('a\\"b')).toMatch(/ "a\\\\\\"b"$/);
    expect(printed("dir\\\\")).toMatch(/ "dir\\\\\\\\"$/);
  });

  it("refuses a command with an open quote", async () => {
    const c = capture();
    expect(await setupCommand(["--server", 'node "my server.js'], { ...c.io, cwd: "/x" })).toBe(2);
    expect(c.err.join("")).toMatch(/Unclosed quote/);
  });
});
