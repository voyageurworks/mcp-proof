import { chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { main } from "./cli.js";
import { claudeCode } from "./recipes/claudeCode.js";
import { grokBuild } from "./recipes/grokBuild.js";
import { runAll } from "./run.js";
import { isWsl, startsWindowsProgram, windowsMounts } from "./wsl.js";

const LINUX = "/dev/sdd / ext4 rw,relatime 0 0\nproc /proc proc rw 0 0\n";
// The real path: on macOS the temp folder is itself behind a link, and a mount table never holds links.
const temp = () => realpathSync(mkdtempSync(path.join(process.env.MCP_PROOF_TEST_TMP ?? os.tmpdir(), "mcp-proof-wsl-")));

describe("isWsl", () => {
  it("knows WSL by its variable or by the kernel's name, and only on Linux", () => {
    const kernel = "Linux version 6.18.58.1-microsoft-standard-WSL2";
    expect(isWsl({ WSL_DISTRO_NAME: "Ubuntu" }, "Linux version 6.8", "linux")).toBe(true);
    expect(isWsl({}, kernel, "linux")).toBe(true);
    expect(isWsl({}, "Linux version 6.8.0-50-generic", "linux")).toBe(false);
    expect(isWsl({ WSL_DISTRO_NAME: "Ubuntu" }, kernel, "win32")).toBe(false);
    expect(isWsl({ WSL_DISTRO_NAME: "Ubuntu" }, kernel, "darwin")).toBe(false);
  });
});

describe("windowsMounts", () => {
  it("finds Windows drives wherever they are mounted, and no Linux disk", () => {
    const table = `${LINUX}C:\\134 /mnt/c 9p rw,aname=drvfs;path=C:\\ 0 0\nD: /win\\040disks/d drvfs rw 0 0\ndrvfsa1 /e virtiofs rw 0 0\n/dev/sde /mnt/data ext4 rw 0 0\n`;
    expect(windowsMounts(table)).toEqual(["/mnt/c", "/win disks/d", "/e"]);
  });
});

// These need files that a POSIX system can start.
describe.skipIf(process.platform === "win32")("startsWindowsProgram", () => {
  const program = (file: string, text: string) => { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, text, "latin1"); chmodSync(file, 0o755); return file; };
  const check = (folders: string | string[], mounts = LINUX, command = "claude") => startsWindowsProgram(command, { PATH: [folders].flat().join(":") }, "/", mounts);

  it("is true for anything on a Windows drive, also under a custom mount root and through a link", () => {
    const drive = temp();
    const mounts = `${LINUX}C:\\134 ${drive} 9p rw,aname=drvfs 0 0\n`;
    program(path.join(drive, "npm", "claude"), "#!/bin/sh\necho 1.2.3\n");
    expect(check(path.join(drive, "npm"), mounts)).toBe(true);
    expect(check(path.join(drive, "npm"))).toBe(false);
    const linked = temp();
    symlinkSync(path.join(drive, "npm", "claude"), path.join(linked, "claude"));
    expect(check(linked, mounts)).toBe(true);
  });

  it("goes by what is in the file: a Windows program under any name, and not a Linux program called claude.exe", () => {
    const windows = temp();
    program(path.join(windows, "claude"), "MZ\u0090\u0000");
    expect(check(windows)).toBe(true);
    // npm installs Claude Code on Linux as a link to bin/claude.exe, which is a Linux program there.
    const linux = temp();
    program(path.join(linux, "pkg", "claude.exe"), "\u007fELF\u0002");
    symlinkSync(path.join(linux, "pkg", "claude.exe"), path.join(linux, "claude"));
    expect(check(linux)).toBe(false);
  });

  it("reads a shell shim: by drive, by an .exe it can't find, and through a second shim", () => {
    const mounts = `${LINUX}C:\\134 /win/c 9p rw,aname=drvfs 0 0\n`;
    const shim = (text: string, more: string[] = []) => { const dir = temp(); program(path.join(dir, "claude"), text); return check([dir, ...more], mounts); };
    expect(shim('#!/bin/sh\nexec "/win/c/Users/x/claude.cmd" "$@"\n')).toBe(true);
    expect(shim('#!/usr/bin/env bash\nexec "$basedir/node_modules/claude.exe" "$@"\n')).toBe(true);
    expect(shim('exec "$SOMEWHERE/claude.exe" "$@"\n')).toBe(true);
    expect(shim('#!/usr/bin/env python3\nimport os\nos.execv("/win/c/claude", [])\n')).toBe(true);
    const second = temp();
    program(path.join(second, "claude-real"), "MZ");
    expect(shim('#!/bin/sh\nexec claude-real "$@"\n', [second])).toBe(true);
  });

  it("lets a shim of a Linux package manager through", () => {
    const dir = temp();
    program(path.join(dir, "store", "claude.exe"), "\u007fELF\u0002");
    program(path.join(dir, "claude"), '#!/bin/sh\n# not for claude.exe on /mnt/c/\nbasedir=$(dirname "$0")\nexec "$basedir/store/claude.exe" "$@"\n');
    expect(check([dir, "/usr/bin", "/bin"])).toBe(false);
    const node = temp();
    program(path.join(node, "claude"), "#!/usr/bin/env node\nconst name = process.platform === 'win32' ? 'x.exe' : 'x';\n");
    expect(check([node, "/usr/bin", "/bin"])).toBe(false);
  });

  it("looks at the program that would really start, and is false when there is none", () => {
    const empty = temp();
    const plain = temp();
    writeFileSync(path.join(plain, "claude"), "MZ");
    chmodSync(path.join(plain, "claude"), 0o644);
    const linux = temp();
    program(path.join(linux, "claude"), "\u007fELF");
    const windows = temp();
    program(path.join(windows, "claude"), "MZ");
    expect(check([empty, plain, linux, windows])).toBe(false);
    expect(check([empty, windows, linux])).toBe(true);
    expect(check(empty)).toBe(false);
    expect(check([], LINUX, path.join(windows, "claude"))).toBe(true);
  });

  it("is true when the list of drives can't be read", () => {
    const linux = temp();
    program(path.join(linux, "claude"), "\u007fELF");
    expect(startsWindowsProgram("claude", { PATH: linux }, "/", null)).toBe(true);
  });
});

// A made-up client that leaves a mark when it is started. No real client is on this PATH.
describe.skipIf(process.platform !== "linux")("in WSL, a client that is only installed on Windows", () => {
  const before = { PATH: process.env.PATH, WSL_DISTRO_NAME: process.env.WSL_DISTRO_NAME };
  let dir: string;
  beforeEach(() => {
    dir = temp();
    for (const name of ["claude", "grok"]) {
      writeFileSync(path.join(dir, name), `#!/bin/sh\necho started > "${dir}/started"\necho "grok 2.0.0"\nexit 0\nexec "$basedir/gone/${name}.exe" "$@"\n`);
      chmodSync(path.join(dir, name), 0o755);
    }
    process.env.PATH = `${dir}:/usr/bin:/bin`;
    process.env.WSL_DISTRO_NAME = "Made-up";
  });
  afterEach(() => { for (const [name, value] of Object.entries(before)) if (value === undefined) delete process.env[name]; else process.env[name] = value; });

  it("is not started by run, not even to ask its version, and the reason is given", async () => {
    const record = await runAll({ server: { command: "node", args: [] }, recipes: [claudeCode, grokBuild].map(recipe => ({ ...recipe, realHomePaths: [] })), serverEnv: { KEY: "FAKE-value" }, timeoutMs: 5_000, scratchRoot: temp() });
    expect(existsSync(path.join(dir, "started"))).toBe(false);
    expect(record.results.map(result => result.label)).toEqual(["not-installed", "not-installed"]);
    expect(record.results[0]!.installHint).toMatch(/claude command found here is the Windows one.*Install Claude Code inside WSL/);
    expect(record.results[1]!.installHint).toMatch(/grok command found here is the Windows one.*Install Grok Build inside WSL/);
  });
  it("is not started by clients either", async () => {
    let out = "";
    await main(["clients"], { out: text => { out += text; }, err: () => {} });
    expect(existsSync(path.join(dir, "started"))).toBe(false);
    expect(out).toMatch(/claude-code +not installed\. .*Install Claude Code inside WSL/);
    expect(out).toMatch(/grok-build +not installed\. .*Install Grok Build inside WSL/);
  });
  it("is not started when a recipe goes straight to its run", async () => {
    const record = await runAll({ server: { command: "node", args: [] }, recipes: [claudeCode, grokBuild].map(recipe => ({ ...recipe, realHomePaths: [], detect: async () => ({ installed: true }) })), serverEnv: { KEY: "FAKE-value" }, timeoutMs: 5_000, scratchRoot: temp() });
    expect(existsSync(path.join(dir, "started"))).toBe(false);
    expect(record.results.map(result => result.label)).toEqual(["failed", "failed"]);
  });
});
