// How often do published versions of an MCP server change what they tell an AI model? Asks several versions of each server in
// survey/servers.json for its tool list and compares them. Install scripts are off, no credentials are given, the server gets an
// empty environment and a throwaway home, and no tool is ever called.
//
//   node scripts/tool-drift.mjs collect --servers survey/servers.json --work <dir> --out <dir> [--days 190] [--max 6]
//   node scripts/tool-drift.mjs compare --out <dir>
//
// `collect` can be stopped and started again: a version that already has a file in --out is skipped. The files in --out hold the
// projects' own texts, so publish the result of `compare`, not those files.
import { execFile, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { resolveBin } from "./survey.mjs";

const isText = (key, value) => (key === "description" || key === "title") && typeof value === "string";

/** The same value with its object keys sorted, so that only real differences count. */
const canon = (value) =>
  JSON.stringify(value, (_key, v) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v)) ?? "";

/** Every description inside an input schema, with where it stands. */
function schemaTexts(value, at = "") {
  if (Array.isArray(value)) return value.flatMap((v, i) => schemaTexts(v, `${at}/${i}`));
  if (!value || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([k, v]) => (isText(k, v) ? [`${at}/${k}=${v}`] : schemaTexts(v, `${at}/${k}`))).sort();
}

/** An input schema without its descriptions: names, types and which inputs are required. */
function schemaShape(value) {
  if (Array.isArray(value)) return value.map(schemaShape);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).filter(([k, v]) => !isText(k, v) && k !== "$schema").map(([k, v]) => [k, schemaShape(v)]));
}

/** What changed between two answers of the same server. `text` is true when words that the model reads are different. */
export function compareTools(before, after) {
  const a = new Map(before.tools.map((t) => [t.name, t]));
  const b = new Map(after.tools.map((t) => [t.name, t]));
  const kept = [...a.keys()].filter((name) => b.has(name));
  const differ = (pick) => kept.filter((name) => canon(pick(a.get(name))) !== canon(pick(b.get(name))));
  const result = {
    added: [...b.keys()].filter((name) => !a.has(name)),
    removed: [...a.keys()].filter((name) => !b.has(name)),
    description: differ((t) => t.description ?? ""),
    inputText: differ((t) => schemaTexts(t.inputSchema)),
    inputShape: differ((t) => schemaShape(t.inputSchema)),
    instructions: (before.instructions ?? "") !== (after.instructions ?? ""),
  };
  return { ...result, text: result.description.length > 0 || result.inputText.length > 0 || result.instructions };
}

/** Which part of the version number moved: major, minor or patch. */
export function step(from, to) {
  const [a, b] = [from, to].map((v) => v.split(".").map(Number));
  return a[0] !== b[0] ? "major" : a[1] !== b[1] ? "minor" : "patch";
}

/** At most `max` of the versions, evenly spread, always with the first and the last. */
export function spread(list, max) {
  if (list.length <= max) return list;
  return Array.from({ length: max }, (_, i) => list[Math.round((i * (list.length - 1)) / (max - 1))]);
}

async function versionsOf(name, days, max) {
  const doc = await (await fetch(`https://registry.npmjs.org/${name.replace("/", "%2f")}`)).json();
  const since = Date.now() - days * 864e5;
  const all = Object.keys(doc.versions)
    .filter((v) => /^\d+\.\d+\.\d+$/.test(v) && !doc.versions[v].deprecated && Date.parse(doc.time[v]) >= since)
    .sort((a, b) => Date.parse(doc.time[a]) - Date.parse(doc.time[b]));
  return spread(all, max).map((version) => ({ version, published: doc.time[version].slice(0, 10), releases: all.length }));
}

/** Starts the server, reads its tool list and stops it. */
function ask(dir, entry, args) {
  return new Promise((resolve) => {
    const home = path.join(dir, "home");
    mkdirSync(home, { recursive: true });
    const env = { PATH: process.env.PATH, HOME: home, USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home, TEMP: home, TMP: home };
    if (process.env.SystemRoot) env.SystemRoot = process.env.SystemRoot;
    const child = spawn(process.execPath, [entry, ...args], { cwd: dir, env, stdio: ["pipe", "pipe", "ignore"], windowsHide: true });
    const tools = [];
    let instructions = null;
    let buffer = "";
    const end = (result) => {
      clearTimeout(timer);
      child.kill();
      resolve(result);
    };
    const timer = setTimeout(() => end({ error: "timeout" }), 60_000);
    const send = (message) => child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
    child.stdin.on("error", () => undefined);
    child.on("error", () => end({ error: "did not start" }));
    child.on("exit", () => end({ error: "exited" }));
    child.stdout.on("data", (chunk) => {
      buffer += chunk;
      for (let at = buffer.indexOf("\n"); at >= 0; at = buffer.indexOf("\n")) {
        const line = buffer.slice(0, at);
        buffer = buffer.slice(at + 1);
        let message;
        try {
          message = JSON.parse(line);
        } catch {
          continue;
        }
        if (message.id === 1) {
          instructions = message.result?.instructions ?? null;
          send({ method: "notifications/initialized" });
          send({ id: 2, method: "tools/list", params: {} });
        } else if (message.id >= 2 && !message.method) {
          if (!message.result) return end({ error: "tools/list failed" });
          tools.push(...message.result.tools);
          const cursor = message.result.nextCursor;
          if (!cursor || message.id > 30) return end({ instructions, tools });
          send({ id: message.id + 1, method: "tools/list", params: { cursor } });
        } else if (message.method && message.id !== undefined) send({ id: message.id, error: { code: -32601, message: "not supported" } });
      }
    });
    send({ id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "tool-drift", version: "1" } } });
  });
}

async function collect(args) {
  const servers = JSON.parse(readFileSync(args.servers ?? "survey/servers.json", "utf8"));
  const work = path.resolve(args.work ?? "drift-work");
  const out = path.resolve(args.out ?? "drift-out");
  mkdirSync(out, { recursive: true });
  const install = (spec, cwd) => promisify(execFile)("npm", ["install", "--ignore-scripts", "--no-audit", "--no-fund", spec], { cwd, shell: process.platform === "win32", timeout: 240_000 });
  for (const server of servers) {
    for (const v of await versionsOf(server.package, Number(args.days ?? 190), Number(args.max ?? 6))) {
      const file = path.join(out, `${server.slug}@${v.version}.json`);
      if (existsSync(file)) continue;
      const dir = path.join(work, `${server.slug}-${v.version}`);
      mkdirSync(dir, { recursive: true });
      writeFileSync(path.join(dir, "package.json"), '{"private":true}');
      let answer = { error: "install failed" };
      try {
        await install(`${server.package}@${v.version}`, dir);
        const root = path.join(dir, "node_modules", ...server.package.split("/"));
        const bin = resolveBin(JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")));
        answer = bin ? await ask(dir, path.join(root, bin), server.args ?? []) : { error: "no start file" };
        if (bin && answer.error) answer = await ask(dir, path.join(root, bin), server.args ?? []);
      } catch {
        // Recorded as "install failed"; `compare` lists it.
      }
      writeFileSync(file, JSON.stringify({ package: server.package, ...v, ...answer }));
      console.log(`${server.package} ${v.version}: ${answer.error ?? `${answer.tools.length} tools`}`);
    }
  }
}

/** The figures for a folder of collected files. */
export function summarize(records) {
  const byPackage = Map.groupBy(records, (r) => r.package);
  const totals = { servers: 0, versions: 0, failed: 0, updates: 0, changed: 0, text: 0, steps: { major: [0, 0], minor: [0, 0], patch: [0, 0] } };
  const rows = [];
  for (const [name, list] of [...byPackage].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const ordered = list.toSorted((a, b) => a.version.split(".").map(Number).reduce((r, n, i) => r || n - Number(b.version.split(".")[i]), 0));
    const good = ordered.filter((r) => r.tools);
    totals.failed += ordered.length - good.length;
    if (good.length < 2) continue;
    totals.servers++;
    totals.versions += good.length;
    let text = 0;
    for (let i = 1; i < good.length; i++) {
      const d = compareTools(good[i - 1], good[i]);
      const kind = totals.steps[step(good[i - 1].version, good[i].version)];
      const changed = d.text || d.added.length + d.removed.length + d.inputShape.length > 0;
      totals.updates++;
      totals.changed += changed ? 1 : 0;
      totals.text += d.text ? 1 : 0;
      text += d.text ? 1 : 0;
      kind[0]++;
      kind[1] += d.text ? 1 : 0;
    }
    const [first, last] = [good[0], good.at(-1)];
    const d = compareTools(first, last);
    const touched = new Set([...d.description, ...d.inputText, ...d.inputShape]);
    rows.push({ package: name, from: first.version, to: last.version, since: first.published, compared: good.length, releases: first.releases, toolsBefore: first.tools.length, toolsAfter: last.tools.length, kept: first.tools.length - d.removed.length, same: first.tools.length - d.removed.length - touched.size, textUpdates: `${text} of ${good.length - 1}` });
  }
  return { totals, rows };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const [command, ...rest] = process.argv.slice(2);
  const args = Object.fromEntries(rest.map((a, i) => [a.replace(/^--/, ""), rest[i + 1]]).filter((_, i) => i % 2 === 0));
  if (command === "collect") await collect(args);
  else if (command === "compare") {
    const out = path.resolve(args.out ?? "drift-out");
    console.log(JSON.stringify(summarize(readdirSync(out).filter((f) => f.endsWith(".json")).map((f) => JSON.parse(readFileSync(path.join(out, f), "utf8")))), null, 2));
  } else {
    console.error("usage: node scripts/tool-drift.mjs collect|compare --out <dir>");
    process.exitCode = 2;
  }
}
