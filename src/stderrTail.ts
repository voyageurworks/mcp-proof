import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { scrubPaths } from "./redact.js";

/** About this much of the end of a server's error output is kept while it runs, in a file inside the throwaway home. */
export const STDERR_LIMIT = 256 * 1024;

/** Keeps the end of a stream in a file. It is on disk after every write, because a client may kill the wrapper at any moment. */
export function tailFile(file: string, limit = STDERR_LIMIT): (chunk: Buffer) => void {
  let size = 0;
  let skipping = false;
  return input => {
    let chunk = input;
    // The start of this line was dropped, so the rest of it goes too.
    if (skipping) {
      const next = chunk.indexOf(10);
      if (next < 0) return;
      chunk = chunk.subarray(next + 1);
      skipping = false;
    }
    appendFileSync(file, chunk);
    size += chunk.length;
    if (size <= limit * 2) return;
    const all = readFileSync(file);
    const end = all.subarray(all.length - limit);
    // Start at a whole line: a value cut in half could no longer be recognised and hidden.
    const newline = end.indexOf(10);
    skipping = newline < 0;
    const rest = newline < 0 ? Buffer.alloc(0) : end.subarray(newline + 1);
    writeFileSync(file, rest);
    size = rest.length;
  };
}
const LINES = 15;
const WIDTH = 300;

/**
 * The last lines a server wrote to standard error, ready for a terminal: colour codes and control characters removed, long lines
 * cut, and the values given with --env replaced. This is server text, so it is shown on request only and never enters the record.
 */
export function stderrTail(text: string, replacements: Array<[string, string]> = []): string[] {
  // Codes go first, so one placed inside a value cannot hide that value from the replacement.
  const plain = text
    // eslint-disable-next-line no-control-regex
    .replace(/\u001b\][^\u0007\u001b]*(\u0007|\u001b\\)/g, "").replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g, "");
  const lines = plain.split(/\r\n|\r|\n/).map(line => line.trimEnd()).filter(line => line.length > 0);
  return lines.slice(-LINES).map(line => scrubPaths(line, replacements)).map(line => line.length > WIDTH ? `${line.slice(0, WIDTH)}...` : line);
}
