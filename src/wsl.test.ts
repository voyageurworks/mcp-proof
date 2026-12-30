import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { main } from "./cli.js";
import { runProcess } from "./proc.js";
import { claudeCode } from "./recipes/claudeCode.js";
import { grokBuild } from "./recipes/grokBuild.js";
import { runAll } from "./run.js";
import { clientInWsl, isWsl, windowsMounts } from "./wsl.js";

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

// Only on Linux, where the check runs: it looks at the system's own programs, and those of macOS are not Linux programs.
describe.runIf(process.platform === "linux")("clientInWsl", () => {
  const program = (file: string, text: string) => { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, text, "latin1"); chmodSync(file, 0o755); return file; };
  const check = (folders: string | string[], mounts = LINUX, command = "claude") => clientInWsl(command, { PATH: [folders].flat().join(":") }, "/", mounts) === "windows";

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
    expect(shim(`basedir=$(dirname "$0")\nexec "$(wslpath 'C:\\x')/claude.exe" "$@"\n`)).toBe(true);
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

  // test/fixtures/pnpm-shims: what pnpm 11.29.1 and 12 wrote in WSL on 2026-12-30 for a made-up package, one command in JavaScript and
  // one that is a Linux program with a name on .exe, as in Claude Code's own package. Only the home folder in them was changed.
  it.each(["11", "12"])("lets the shims of pnpm %s through, and not when they lead to a Windows program", version => {
    const shim = (kind: string) => readFileSync(path.resolve(import.meta.dirname, "..", "test", "fixtures", "pnpm-shims", `pnpm-${version}-${kind}.sh`), "latin1");
    const script = temp();
    program(path.join(script, "bin", "claude"), shim("js"));
    expect(check([path.join(script, "bin"), "/usr/bin", "/bin"])).toBe(false);
    program(path.join(script, "bin", "node.exe"), "MZ");
    expect(check([path.join(script, "bin"), "/usr/bin", "/bin"])).toBe(true);
    const native = temp();
    program(path.join(native, "bin", "claude"), shim("native"));
    const target = path.join(native, "bin", /^exec "\$basedir_abs"\/'([^']+)'/m.exec(shim("native"))![1]!);
    program(target, "\u007fELF\u0002");
    expect(check([path.join(native, "bin"), "/usr/bin", "/bin"])).toBe(false);
    program(target, "MZ");
    expect(check([path.join(native, "bin"), "/usr/bin", "/bin"])).toBe(true);
  });

  it("finds a Windows program behind the interpreter in the first line, and one that a small script names", () => {
    const dir = temp();
    program(path.join(dir, "node"), "MZ");
    program(path.join(dir, "claude"), `#!/usr/bin/env node\n${"// long\n".repeat(10_000)}`);
    expect(check([dir, "/usr/bin", "/bin"])).toBe(true);
    const named = temp();
    program(path.join(named, "cmd.exe"), "MZ");
    program(path.join(named, "claude"), "#!/usr/bin/env python3\nimport subprocess\nsubprocess.run(['cmd.exe', '/c', 'claude'])\n");
    expect(check([named, "/usr/bin", "/bin"])).toBe(true);
  });

  it("does not look for a shim's words in Windows folders, which the client does not get on its PATH", () => {
    const drive = temp();
    program(path.join(drive, "helper"), "MZ");
    const linux = temp();
    program(path.join(linux, "claude"), "#!/bin/sh\nhelper --version\necho 1.2.3\n");
    expect(check([linux, drive], `${LINUX}C:\\134 ${drive} 9p rw 0 0\n`)).toBe(false);
  });

  it("reads only the start of a program (a file this big can't be read whole)", () => {
    const dir = temp();
    truncateSync(program(path.join(dir, "claude"), "\u007fELF\u0002"), 3 * 1024 ** 3);
    expect(check(dir)).toBe(false);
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

  it("gives the client a PATH without Windows folders; a server there still starts by its path, not by its name", () => {
    const drive = temp();
    const mounts = `${LINUX}C:\\134 ${drive} 9p rw 0 0\n`;
    const server = program(path.join(drive, "tools", "my-server"), "#!/bin/sh\necho served\n");
    const linux = temp();
    program(path.join(linux, "claude"), '#!/bin/sh\nexec "$@"\n');
    symlinkSync(path.join(drive, "tools"), path.join(linux, "link"));
    const PATH = [linux, path.join(drive, "tools"), path.join(linux, "link"), "/usr/bin", "/bin"].join(":");
    const client = clientInWsl("claude", { PATH, KEPT: "1" }, "/", mounts) as { command: string; env: Record<string, string> };
    expect(client).toEqual({ command: path.join(linux, "claude"), env: { PATH: `${linux}:/usr/bin:/bin`, KEPT: "1" } });
    expect(spawnSync(client.command, [server], { env: client.env, encoding: "utf8" }).stdout).toBe("served\n");
    expect(spawnSync(client.command, ["my-server"], { env: client.env }).status).toBe(127);
    // An empty PATH would mean the current folder, which can be on a Windows drive.
    expect(clientInWsl(path.join(linux, "claude"), { PATH: drive }, "/", mounts)).toMatchObject({ env: { PATH: "/usr/bin:/bin" } });
  });

  it("is true when the list of drives can't be read", () => {
    const linux = temp();
    program(path.join(linux, "claude"), "\u007fELF");
    expect(clientInWsl("claude", { PATH: linux }, "/", null)).toBe("windows");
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
  it("is not started in the place of a first match that can't start", async () => {
    for (const first of ["#!/bin/sh\r\necho 1.2.3\r\n", "#!/no/such/interpreter\n"]) {
      const broken = temp();
      writeFileSync(path.join(broken, "claude"), first);
      chmodSync(path.join(broken, "claude"), 0o755);
      const result = await runProcess({ command: "claude", args: ["--version"] }, { env: { PATH: `${broken}:${dir}:/usr/bin:/bin` }, cwd: dir, timeoutMs: 5_000 });
      expect(existsSync(path.join(dir, "started"))).toBe(false);
      expect(result).toMatchObject({ started: false, code: null });
      expect(result.windowsOnly).toBeUndefined();
    }
  });
  const [drive] = existsSync("/proc/mounts") ? windowsMounts(readFileSync("/proc/mounts", "latin1")) : [];
  it.skipIf(!drive)("is not on the PATH of a Linux client", async () => {
    const linux = temp();
    writeFileSync(path.join(linux, "claude"), `#!/bin/sh\necho "$0 $PATH"\n`);
    chmodSync(path.join(linux, "claude"), 0o755);
    const result = await runProcess({ command: "claude", args: [] }, { env: { PATH: `${linux}:${drive}/made-up:/usr/bin:/bin` }, cwd: linux, timeoutMs: 5_000 });
    expect(result.stdout).toBe(`${linux}/claude ${linux}:/usr/bin:/bin\n`);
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
