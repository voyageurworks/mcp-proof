import { lstatSync, mkdirSync, mkdtempSync, readdirSync, rmdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

/** Environment variables a client may keep. Everything else, above all anything that looks like a login, is dropped. */
const KEEP = new Set(["path", "systemroot", "comspec", "pathext", "windir", "temp", "tmp", "tmpdir", "lang", "lc_all", "term", "no_color", "http_proxy", "https_proxy", "no_proxy", "node_extra_ca_certs", "systemdrive", "processor_architecture", "number_of_processors", "os"]);

/** False for a path with a character that means something in an .npmrc file. */
const plainInNpmrc = (folder: string): boolean => !/[;#$"'=\r\n]/.test(folder);

/**
 * Where npm keeps its downloads for the person running this: an `npm_config_cache` variable, else npm's default place. Undefined
 * when there is no such folder, when it can't be written to, or when its name holds a character that means something in an .npmrc file.
 */
function npmCache(source: NodeJS.ProcessEnv, platform: string): string | undefined {
  const set = Object.entries(source).find(([name]) => name.toLowerCase() === "npm_config_cache")?.[1];
  const base = platform === "win32" ? source.LOCALAPPDATA : source.HOME;
  const folder = set || (base ? path.join(base, platform === "win32" ? "npm-cache" : ".npm") : undefined);
  if (!folder || !path.isAbsolute(folder) || !plainInNpmrc(folder)) return undefined;
  // Making and removing an empty folder is the only sure test: on Windows, asking for permission says yes even when writing is denied.
  try { rmdirSync(mkdtempSync(path.join(folder, "mcp-proof-"))); return folder.replaceAll("\\", "/"); } catch { return undefined; }
}

export type Home = { root: string; env: Record<string, string> };

/**
 * Makes a fresh throwaway home under `scratchRoot` and the environment that points every home-related variable at it.
 * The environment is built from an allow-list, not from the caller's environment minus some names, so a token the owner
 * happens to have exported never reaches a client. `extra` adds variables the caller chooses (name and value).
 */
export function createHome(scratchRoot: string, extra: Record<string, string> = {}, source: NodeJS.ProcessEnv = process.env, platform: string = process.platform): Home {
  mkdirSync(scratchRoot, { recursive: true });
  const root = mkdtempSync(path.join(scratchRoot, "home-"));
  const roaming = path.join(root, "AppData", "Roaming");
  const local = path.join(root, "AppData", "Local");
  const config = path.join(root, ".config");
  for (const dir of [roaming, local, config, path.join(root, ".local", "share"), path.join(root, ".cache"), path.join(root, ".local", "state")]) mkdirSync(dir, { recursive: true });
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(source)) if (value !== undefined && KEEP.has(name.toLowerCase())) env[name] = value;
  Object.assign(env, {
    HOME: root, USERPROFILE: root, APPDATA: roaming, LOCALAPPDATA: local,
    XDG_CONFIG_HOME: config, XDG_DATA_HOME: path.join(root, ".local", "share"), XDG_CACHE_HOME: path.join(root, ".cache"), XDG_STATE_HOME: path.join(root, ".local", "state"),
  });
  if (platform === "win32") {
    const parsed = path.win32.parse(root);
    env.HOMEDRIVE = parsed.root.replace(/[\/]+$/, "");
    env.HOMEPATH = root.slice(parsed.root.length - 1);
    // cmd.exe looks in the current folder before PATH, so a claude.cmd or npx.cmd lying there would run instead of the real one.
    env.NoDefaultCurrentDirectoryInExePath = "1";
  }
  // Without this every `npx` server would be downloaded again on every run. A file and not a variable, because some clients pass only
  // a few variables on to a server. No login in your own .npmrc comes along, and
  // npm's log files, which hold the server's arguments, stay in this home. (Not logs-max=0: npm then deletes the logs you have.)
  const cache = npmCache(source, platform);
  if (cache && plainInNpmrc(root)) writeFileSync(path.join(root, ".npmrc"), `cache=${cache}\nlogs-dir=${root.replaceAll("\\", "/")}/npm-logs\n`);
  Object.assign(env, extra);
  return { root, env };
}

/**
 * Deletes a throwaway folder and says whether it is gone. Never throws: Windows refuses while a program the server left behind has
 * its current folder in there, and that must not cost the result. The waiting is done here, because rmSync's own maxRetries does
 * not wait for this error in Node 22.
 *
 * Only rmSync itself may walk through the folder. The server can put links to real folders in it and change them at any moment, so
 * a walk written here, however careful, could end up deleting what a link points at. What rmSync can't delete stays, with a warning.
 */
export function removeFolder(folder: string, tries = 5): boolean {
  for (let attempt = 0; attempt <= tries; attempt++) {
    if (attempt > 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, attempt * 200);
    try { rmSync(folder, { recursive: true, force: true }); } catch { /* looked at below */ }
    // lstat, because a link whose target is gone is still there.
    try { if (!lstatSync(folder, { throwIfNoEntry: false })) return true; } catch { /* it can't be looked at, so it isn't known to be gone */ }
  }
  return false;
}

/** What to say when it is not gone: the folder can hold what the person passed to the server. */
export const leftBehind = (folder: string): string => `Could not delete the throwaway folder ${folder}. Something in it may be write-protected, or in use by a program that your server started. The folder can hold the --env values and server arguments you passed, so delete it yourself.`;

export type RealHomeState = "unchanged" | "changed" | "unknown";

/** A cheap fingerprint of some folders and files in the real home: names, sizes and modification times, bounded. */
export function snapshot(realHome: string, relatives: string[], limit = 2000): string {
  const lines: string[] = [];
  const add = (label: string, full: string, depth: number) => {
    if (lines.length >= limit) return;
    let info;
    try { info = statSync(full); } catch { lines.push(`${label}:missing`); return; }
    lines.push(`${label}:${info.isDirectory() ? "dir" : info.size}:${Math.round(info.mtimeMs)}`);
    if (info.isDirectory() && depth > 0) {
      let names: string[] = [];
      try { names = readdirSync(full).sort(); } catch { return; }
      for (const name of names) add(`${label}/${name}`, path.join(full, name), depth - 1);
    }
  };
  for (const relative of relatives) add(relative, path.join(realHome, relative), 1);
  return lines.join("\n");
}

export function compareSnapshots(before: string, after: string): RealHomeState {
  return before === after ? "unchanged" : "changed";
}

export const realHome = (): string => os.homedir();
