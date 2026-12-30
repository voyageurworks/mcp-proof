// Tiny MCP server on stdio with no dependencies (demo fixture).
import readline from "node:readline";

const send = message => process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
const rl = readline.createInterface({ input: process.stdin });
rl.on("line", line => {
  let request;
  try { request = JSON.parse(line); } catch { return; }
  if (request.method === "initialize") {
    send({ id: request.id, result: { protocolVersion: request.params?.protocolVersion ?? "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "demo-healthy", version: "0.0.1" } } });
  } else if (request.method === "tools/list") {
    send({ id: request.id, result: { tools: [{ name: "ping", description: "Ping", inputSchema: { type: "object", properties: {} } }] } });
  } else if (request.id !== undefined) {
    send({ id: request.id, error: { code: -32601, message: "unknown" } });
  }
});
rl.on("close", () => process.exit(0));
