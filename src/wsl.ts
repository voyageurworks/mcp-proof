import { accessSync, closeSync, constants, openSync, readFileSync, readSync, realpathSync, statSync } from "node:fs";
import path from "node:path";

/**
 * A Windows program started from WSL does not get the variables that point a client at its throwaway home (checked 2026-12-29 with a
 * made-up variable and node.exe). A Windows client would then add the test server, with its --env values, to the person's real
 * settings. So in WSL no client is started that is, or may start, a Windows program. When in doubt the answer is "Windows".
 */
const read = (file: string): string | null => { try { return readFileSync(file, "latin1"); } catch { return null; } };

export function isWsl(environment: NodeJS.ProcessEnv = process.env, kernel: string | null = read("/proc/version"), platform: string = process.platform): boolean {
  return platform === "linux" && (Boolean(environment.WSL_DISTRO_NAME || environment.WSL_INTEROP) || /microsoft|wsl/i.test(kernel ?? ""));
}

/** Where Windows drives are mounted, from the text of /proc/mounts: under any root, because /etc/wsl.conf can change it. */
export function windowsMounts(table: string): string[] {
  const plain = (text: string) => text.replace(/\\([0-7]{3})/g, (_, code: string) => String.fromCharCode(parseInt(code, 8)));
  return table.split("\n").map(line => line.split(" ")).filter(([device = "", folder, type = ""]) => folder && (/^(9p|drvfs|virtiofs)$/.test(type) || /^[A-Za-z]:/.test(device))).map(([, folder]) => plain(folder!));
}

/** The first `size` characters of a file, or null. A client can be a program of hundreds of megabytes, and its start says what it is. */
function start(file: string, size: number): string | null {
  let handle: number | undefined;
  try {
    handle = openSync(file, "r");
    const bytes = Buffer.alloc(size);
    return bytes.toString("latin1", 0, readSync(handle, bytes, 0, size, 0));
  } catch { return null; } finally { if (handle !== undefined) closeSync(handle); }
}

/** A script in another language than shell is read up to this size. A bigger one is a whole program, and says nothing by naming a drive. */
const SMALL = 65_536;

/** The program to start for a client and its environment, "windows" when that is or may be a Windows program, or undefined when there is none. */
export type WslClient = { command: string; env: Record<string, string> } | "windows" | undefined;

/**
 * Looks up a client in WSL. The caller must start exactly this path: given a name, the system goes on to the next match on PATH when it
 * can't start the first. The environment has no Windows folders on its PATH, so the client can't find a Windows program by name either.
 */
export function clientInWsl(command: string, env: Record<string, string>, cwd: string, mountTable: string | null = read("/proc/mounts")): WslClient {
  if (mountTable === null) return "windows";
  const mounts = windowsMounts(mountTable).map(folder => `${folder.replace(/\/+$/, "")}/`);
  const onWindows = (file: string): boolean => mounts.some(folder => `${file}/`.startsWith(folder));
  const real = (file: string): string | null => { try { return realpathSync(file); } catch { return null; } };
  const runnable = (file: string): boolean => { try { accessSync(file, constants.X_OK); return statSync(file).isFile(); } catch { return false; } };
  const folders = (env.PATH ?? "/bin:/usr/bin").split(":");
  const linuxFolders = folders.filter(folder => { const full = path.resolve(cwd, folder); return !onWindows(full) && !onWindows(real(full) ?? full); });
  const find = (name: string, where: string[]): string | undefined => (name.includes("/") ? [""] : where).map(folder => path.resolve(cwd, folder, name)).find(runnable);
  const seen = new Set<string>();

  const isWindows = (file: string): boolean => {
    const target = real(file);
    if (target === null) return true;
    if (seen.has(target)) return false;
    seen.add(target);
    if (onWindows(file) || onWindows(target)) return true;
    const head = start(target, SMALL);
    if (head === null || head.startsWith("MZ")) return true;
    // What is in the file counts, not its name: npm installs Claude Code on Linux as bin/claude.exe, a Linux program.
    if (head.startsWith("\u007fELF")) return false;
    const leadsToWindows = (name: string): boolean => { const found = find(name, linuxFolders); return found !== undefined && isWindows(found); };
    const first = /^#!.*/.exec(head)?.[0];
    if (first !== undefined && !/\b(ba|da|z|k|a)?sh\b/.test(first)) {
      if (mounts.some(folder => first.includes(folder)) || first.slice(2).trim().split(/\s+/).some(leadsToWindows)) return true;
      return head.length < SMALL && (mounts.some(folder => head.includes(folder)) || [...new Set(head.match(/[\w.-]+\.exe\b/gi))].some(leadsToWindows));
    }
    const text = head.length < SMALL ? head : read(target);
    if (text === null) return true;
    const lines = text.split("\n").filter((line, index) => index === 0 || !/^\s*#/.test(line)).join("\n");
    if (mounts.some(folder => lines.includes(folder))) return true;
    // Each word with its quotes taken out ("$basedir"/'../x' is one path), and what stands between the quotes.
    const whole = lines.split(/[\s`;|&()<>=]+/).map(word => word.replace(/["']/g, ""));
    const words = new Set([...whole, ...lines.split(/[\s"'`;|&()<>=]+/)].filter(Boolean));
    // The shims of npm and pnpm put their own folder in $basedir. In a script that does not, $basedir can be any folder.
    const ownFolder = /\bbasedir=/.test(lines) && lines.includes("$0");
    return [...words].some(word => {
      const names = [path.dirname(file), path.dirname(target)].map(folder => word.replace(/\$(basedir(?:_abs)?\b|\{basedir(?:_abs)?\})/g, () => folder));
      if (names.some(leadsToWindows)) return true;
      // The path of an .exe that isn't there. Only one in the script's own folder surely starts nothing. A name alone was looked up already.
      if (!/[^/]\.exe$/i.test(word) || !word.includes("/") || !whole.includes(word) || names.some(name => find(name, linuxFolders))) return false;
      return !ownFolder || names[0] === word || names[0]!.includes("$");
    });
  };
  const program = find(command, folders);
  if (program === undefined) return undefined;
  // An empty PATH would mean the current folder.
  return isWindows(program) ? "windows" : { command: program, env: { ...env, PATH: linuxFolders.join(":") || "/usr/bin:/bin" } };
}

/** Said instead of the usual install hint. */
export const windowsOnly = (command: string, name: string): string => `The ${command} command found here is the Windows one. Started from WSL it would use your real settings, so mcp-proof did not start it. Install ${name} inside WSL to test it here.`;
