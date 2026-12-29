import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdtempSync, mkdirSync, readFileSync, symlinkSync, writeFileSync, utimesSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { compareSnapshots, createHome, leftBehind, removeFolder, snapshot } from "./home.js";
import { SELF } from "./run.js";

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

// A server may leave links to real folders in the throwaway home. Whatever happens there, nothing behind a link may be touched.
describe("removeFolder never reaches outside the folder", () => {
  const outside = () => {
    const dir = scratch();
    mkdirSync(path.join(dir, "sub"));
    for (const file of ["real.txt", "sub/real.txt"]) writeFileSync(path.join(dir, file), "real");
    return { dir, untouched: () => { for (const file of ["real.txt", "sub/real.txt"]) expect(readFileSync(path.join(dir, file), "utf8")).toBe("real"); } };
  };
  const link = (to: string, at: string) => symlinkSync(to, at, process.platform === "win32" ? "junction" : "dir");
  const isThere = (at: string) => lstatSync(at, { throwIfNoEntry: false }) !== undefined;
  const cannotLock = process.platform === "win32" || process.getuid?.() === 0;

  it("deletes a link inside the folder, whole or broken, and leaves what it points at", () => {
    const real = outside();
    const gone = scratch();
    const home = scratch();
    mkdirSync(path.join(home, "deep"));
    link(real.dir, path.join(home, "link"));
    link(real.dir, path.join(home, "deep", "link"));
    link(path.join(gone, "never"), path.join(home, "broken"));
    expect(removeFolder(home, 0)).toBe(true);
    expect(isThere(home)).toBe(false);
    real.untouched();
  });
  it("deletes only the link when the folder itself is one, whole or broken", () => {
    const real = outside();
    const parent = scratch();
    link(real.dir, path.join(parent, "link"));
    link(path.join(parent, "never"), path.join(parent, "broken"));
    for (const name of ["link", "broken"]) {
      expect(removeFolder(path.join(parent, name), 0)).toBe(true);
      expect(isThere(path.join(parent, name))).toBe(false);
    }
    real.untouched();
  });
  it.skipIf(cannotLock)("leaves everything behind a link that can't be deleted, and says that the folder is still there", () => {
    const real = outside();
    const home = scratch();
    const locked = path.join(home, "locked");
    mkdirSync(locked);
    link(real.dir, path.join(locked, "link"));
    link(path.join(home, "never"), path.join(locked, "broken"));
    chmodSync(locked, 0o555);
    try {
      for (const folder of [home, path.join(locked, "link"), path.join(locked, "broken")]) expect(removeFolder(folder, 0), folder).toBe(false);
      real.untouched();
    } finally { chmodSync(locked, 0o755); }
  });
  it.skipIf(process.platform !== "win32")("leaves everything behind a junction when a running program keeps the folder", () => {
    const real = outside();
    const home = scratch();
    mkdirSync(path.join(home, "work"));
    link(real.dir, path.join(home, "work", "junction"));
    link(real.dir, path.join(home, "junction"));
    // The program tries the delete itself, from inside the folder it keeps.
    const code = `process.chdir(${JSON.stringify(path.join(home, "work"))});import(${JSON.stringify(new URL("../dist/home.js", import.meta.url).href)}).then(m=>console.log(m.removeFolder(${JSON.stringify(home)},0)))`;
    expect(spawnSync(process.execPath, ["-e", code], { encoding: "utf8" }).stdout.trim()).toBe("false");
    real.untouched();
  });
  it.skipIf(cannotLock)("holds for the real program, with a server that write-protects a folder with a link in it", () => {
    const real = outside();
    const fixture = path.resolve(import.meta.dirname, "../test/fixtures/echo-server.mjs");
    const server = `const fs=require("node:fs"),d=require("node:os").homedir()+"/locked";fs.mkdirSync(d);fs.symlinkSync(${JSON.stringify(real.dir)},d+"/link");fs.chmodSync(d,0o555);import(${JSON.stringify(fixture)})`;
    const place = scratch();
    const run = (...args: string[]) => spawnSync(process.execPath, [SELF, ...args, "--", process.execPath, "-e", server], { encoding: "utf8", env: { ...process.env, TMPDIR: place } });
    try {
      for (const args of [["run", "--client", "standin", "--out", path.join(place, "out")], ["tools", "--save", path.join(place, "tools.json")]]) {
        const result = run(...args);
        real.untouched();
        expect(result.status).toBe(0);
        expect(result.stderr).toContain("Could not delete the throwaway folder");
      }
    } finally { spawnSync("chmod", ["-R", "u+w", place]); }
  }, 60_000);
  it("words the warning so that it is also true for a folder that is only write-protected", () => {
    expect(leftBehind("/x/y")).toContain("/x/y");
    expect(leftBehind("/x/y")).toContain("write-protected");
    expect(leftBehind("/x/y")).not.toMatch(/probably|is still running/);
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
