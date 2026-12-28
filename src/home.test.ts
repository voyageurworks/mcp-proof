import { existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync, utimesSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { compareSnapshots, createHome, snapshot } from "./home.js";

const scratch = () => mkdtempSync(path.join(process.env.MCP_PROOF_TEST_TMP ?? os.tmpdir(), "mcp-proof-test-"));

describe("createHome", () => {
  it("points every home variable at a new folder and drops anything that looks like a login", () => {
    const source = { PATH: "/bin", SystemRoot: "C:\Windows", ANTHROPIC_API_KEY: "FAKE-key-value", GITHUB_TOKEN: "FAKE-token", HOME: "/real", USERPROFILE: "C:\real", MY_SECRET: "x", TEMP: "/tmp" };
    const home = createHome(scratch(), {}, source, "linux");
    for (const name of ["HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "XDG_CONFIG_HOME", "XDG_DATA_HOME"]) expect(home.env[name]!.startsWith(home.root)).toBe(true);
    expect(home.env.PATH).toBe("/bin");
    expect(home.env.TEMP).toBe("/tmp");
    expect(Object.keys(home.env).join(" ")).not.toMatch(/KEY|TOKEN|SECRET/);
    expect(JSON.stringify(home.env)).not.toContain("FAKE-");
  });
  it("keeps a variable the caller asks for by name", () => {
    expect(createHome(scratch(), { CHOSEN: "yes" }, {}, "linux").env.CHOSEN).toBe("yes");
  });
  it("lets npm use the download cache you already have, and nothing else of your npm settings", () => {
    const real = scratch();
    writeFileSync(path.join(real, ".npmrc"), "//registry.npmjs.org/:_authToken=FAKE-token");
    const npmrc = (source: NodeJS.ProcessEnv, platform: string) => { const file = path.join(createHome(scratch(), {}, source, platform).root, ".npmrc"); if (!existsSync(file)) return undefined; const [cache, logs, end] = readFileSync(file, "utf8").split("\n"); expect([logs, end]).toEqual([`logs-dir=${path.dirname(file).replaceAll("\\", "/")}/npm-logs`, ""]); return `${cache}\n`; };
    expect(npmrc({ HOME: real }, "linux")).toBeUndefined();
    mkdirSync(path.join(real, ".npm"));
    mkdirSync(path.join(real, "npm-cache"));
    const slashes = real.replaceAll("\\", "/");
    expect(npmrc({ HOME: real }, "linux")).toBe(`cache=${slashes}/.npm\n`);
    expect(npmrc({ LOCALAPPDATA: real }, "win32")).toBe(`cache=${slashes}/npm-cache\n`);
    expect(npmrc({ HOME: real, npm_config_cache: path.join(real, "npm-cache") }, "linux")).toBe(`cache=${slashes}/npm-cache\n`);
    const odd = path.join(real, "a;b");
    mkdirSync(odd);
    expect(npmrc({ npm_config_cache: odd }, "linux")).toBeUndefined();
  });
  it("sets the drive variables on Windows", () => {
    const home = createHome(scratch(), {}, {}, "win32");
    expect(home.env.HOMEPATH).toBeDefined();
  });
  it("tells cmd.exe on Windows not to look in the current folder for a program", () => {
    expect(createHome(scratch(), {}, {}, "win32").env.NoDefaultCurrentDirectoryInExePath).toBe("1");
    expect(createHome(scratch(), {}, {}, "linux").env.NoDefaultCurrentDirectoryInExePath).toBeUndefined();
  });
  it("makes a different folder every time", () => {
    const root = scratch();
    expect(createHome(root, {}, {}).root).not.toBe(createHome(root, {}, {}).root);
  });
});

describe("snapshot", () => {
  it("notices a new file, a changed file and a missing folder", () => {
    const home = scratch();
    mkdirSync(path.join(home, ".client"));
    writeFileSync(path.join(home, ".client", "a.json"), "{}");
    const before = snapshot(home, [".client", ".other"]);
    expect(compareSnapshots(before, snapshot(home, [".client", ".other"]))).toBe("unchanged");
    writeFileSync(path.join(home, ".client", "b.json"), "{}");
    expect(compareSnapshots(before, snapshot(home, [".client", ".other"]))).toBe("changed");
    const mid = snapshot(home, [".client"]);
    utimesSync(path.join(home, ".client", "a.json"), new Date(2020, 1, 1), new Date(2020, 1, 1));
    expect(compareSnapshots(mid, snapshot(home, [".client"]))).toBe("changed");
    mkdirSync(path.join(home, ".other"));
    expect(snapshot(home, [".other"])).not.toContain("missing");
  });
});
