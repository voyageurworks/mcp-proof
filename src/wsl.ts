import { accessSync, constants, readFileSync, realpathSync, statSync } from "node:fs";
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

/** True when `command`, looked up as the system would, is a Windows program or a script that may start one. */
export function startsWindowsProgram(command: string, env: Record<string, string>, cwd: string, mountTable: string | null = read("/proc/mounts")): boolean {
  if (mountTable === null) return true;
  const mounts = windowsMounts(mountTable).map(folder => `${folder.replace(/\/+$/, "")}/`);
  const seen = new Set<string>();
  const runnable = (file: string): boolean => { try { accessSync(file, constants.X_OK); return statSync(file).isFile(); } catch { return false; } };
  const find = (name: string): string | undefined => (name.includes("/") ? [""] : (env.PATH ?? "/bin:/usr/bin").split(":")).map(folder => path.resolve(cwd, folder, name)).find(runnable);

  const isWindows = (file: string): boolean => {
    let real: string;
    try { real = realpathSync(file); } catch { return true; }
    if (seen.has(real)) return false;
    seen.add(real);
    if (mounts.some(folder => `${file}/`.startsWith(folder) || real.startsWith(folder))) return true;
    const text = read(real);
    if (text === null || text.startsWith("MZ")) return true;
    // What is in the file counts, not its name: npm installs Claude Code on Linux as bin/claude.exe, a Linux program.
    if (text.startsWith("\u007fELF")) return false;
    const first = /^#!.*/.exec(text)?.[0];
    const shell = first === undefined || /\b(ba|da|z|k|a)?sh\b/.test(first);
    // Another script can be a whole program that only mentions Windows (a drive path in a big one says nothing).
    if (!shell) return text.length < 65_536 && mounts.some(folder => text.includes(folder));
    const lines = text.split("\n").filter((line, index) => index === 0 || !/^\s*#/.test(line)).join("\n");
    if (mounts.some(folder => lines.includes(folder))) return true;
    return [...new Set(lines.split(/[\s"'`;|&()<>=]+/).filter(Boolean))].some(word => {
      const target = [path.dirname(file), path.dirname(real)].map(folder => find(word.replace(/\$(basedir|\{basedir\})/g, folder))).find(Boolean);
      return target ? isWindows(target) : /\.exe$/i.test(word);
    });
  };
  const program = find(command);
  return program !== undefined && isWindows(program);
}

/** Said instead of the usual install hint. */
export const windowsOnly = (command: string, name: string): string => `The ${command} command found here is the Windows one. Started from WSL it would use your real settings, so mcp-proof did not start it. Install ${name} inside WSL to test it here.`;
