/**
 * Why a client did not verify a server, in words a newcomer can act on. The wrapper writes what the server PROCESS did (a start
 * error code, an exit code and timing) next to the method names in the proof log; none of it is message content. Three situations look
 * the same to a client ("Failed to connect") but need different fixes: the command could not be started, it started and exited, or it
 * kept running but never answered the handshake.
 */
export type ExitRecord = { code: number; afterMs: number; clientClosed: boolean };
export type ProcessSeen = { spawnError?: string; exit?: ExitRecord; stdoutNoiseLines?: number };

/** The start error and exit the wrapper saw, from the proof log text. Only a short errno-like word, whole numbers and a flag are kept. */
export function parseProcess(text: string): ProcessSeen {
  const seen: ProcessSeen = {};
  for (const line of text.split("\n")) {
    if (!line.trim().startsWith("{")) continue;
    let value: Record<string, unknown>;
    try { value = JSON.parse(line) as Record<string, unknown>; } catch { continue; }
    if (value.process === "spawn-error" && typeof value.code === "string" && /^[A-Z][A-Z0-9_]{1,20}$/.test(value.code)) {
      seen.spawnError = value.code;
    } else if (value.process === "stdout-noise" && Number.isInteger(value.lines) && (value.lines as number) > 0) {
      seen.stdoutNoiseLines = value.lines as number;
    } else if (value.process === "exit" && Number.isInteger(value.code) && Number.isFinite(value.afterMs) && typeof value.clientClosed === "boolean") {
      seen.exit = { code: value.code as number, afterMs: value.afterMs as number, clientClosed: value.clientClosed };
    }
  }
  return seen;
}

/** The note for a server that wrote lines to stdout that are not protocol messages. Only a count is known, never the text. */
export function stdoutNoiseNote(lines: number): string {
  return `The server wrote ${lines} line${lines === 1 ? "" : "s"} to stdout that ${lines === 1 ? "is not a JSON-RPC message" : "are not JSON-RPC messages"} (a banner or log line). Some clients treat that as a broken connection ("Unexpected token"). Send logs to stderr instead.`;
}

const UV_NOTE = " uv may also have picked a Python that is newer than the server's packages support; to test that, name an older one, for example --python 3.13 right after uvx or uv run.";

/** True for a server started with uv or uvx, by name or by path, with or without .exe. */
const runsWithUv = (command: string | undefined): boolean => /(^|[\\/])uvx?(\.exe)?$/i.test(command ?? "");

/** What a shell reports for a program it cannot find, so a mistyped program name looks like this too. */
const NOT_FOUND_CODES = [1, 127, 9009];

/** The whole line was given in one pair of quotes. The line itself is never repeated: it can hold a secret. */
const ONE_NAME_NOTE = 'The server command could not be started: everything in the quotes was read as one program name, spaces included, and there is no such program. If it is a program with its arguments, remove the quotes (run -- npx -y your-mcp-server) or use --server "npx -y your-mcp-server". If it is only a path with a space in it, check that the file exists.';

/** The note for a result that did not complete the handshake. `command` is the program that starts the server. */
export function explainFailure(input: { methods: string[]; process: ProcessSeen; command?: string }): string {
  const seen = input.process;
  const command = input.command ?? "";
  const shellNotFound = seen.exit !== undefined && !seen.exit.clientClosed && NOT_FOUND_CODES.includes(seen.exit.code);
  // On Windows a name without a folder goes through cmd.exe, which reports a missing program with an exit code and not with ENOENT.
  if (/\s/.test(command) && (seen.spawnError === "ENOENT" || (shellNotFound && !/[\\/]/.test(command)))) return ONE_NAME_NOTE;
  if (seen.spawnError === "ENOENT") {
    return "The server command could not be started: it was not found. Check the spelling of the program name and that it is installed and on your PATH.";
  }
  if (seen.spawnError) {
    return `The server command could not be started (${seen.spawnError}). Check that the program exists and that it may be run.`;
  }
  if (seen.exit && !seen.exit.clientClosed) {
    const missing = shellNotFound ? " A program name that does not exist ends with this code too, so check the spelling." : "";
    return `The server started and then exited by itself (exit code ${seen.exit.code}) before the handshake was answered. Run the command on its own to see why.${missing} It runs here in a throwaway home with only basic variables, so if it needs an API key or a setting, pass it with --env NAME. An MCP server may write only protocol messages to standard output; send logs to standard error.${runsWithUv(input.command) ? UV_NOTE : ""}`;
  }
  if (input.methods.length === 0) {
    return "The client never reached the server: nothing was exchanged. Check that the server command works on its own, and whether the client asked for approval.";
  }
  return "The server was still running when the client gave up, but it never answered the handshake (initialize or server/discover). It may be waiting for input, or printing text to standard output, where only protocol messages belong. Run the command on its own to see.";
}
