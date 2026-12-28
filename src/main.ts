#!/usr/bin/env node
import { main } from "./cli.js";

// Windows looks in the current folder before PATH, also for the `cmd` and `taskkill` this program starts itself. This turns that
// off here and in every process that gets this environment (`wrap` hands its own on to the server).
if (process.platform === "win32") process.env.NoDefaultCurrentDirectoryInExePath = "1";

process.exitCode = await main(process.argv.slice(2), { out: s => process.stdout.write(s), err: s => process.stderr.write(s) });
