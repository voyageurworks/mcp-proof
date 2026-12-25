// A tiny MCP server for the `mcp-proof tools` tests. ANSWER holds JSON: { instructions, pages: [[tool, ...], ...] }, or { exit: true }, or { refuse: true }. many: n adds n tools to the first page.
// again: [tool, ...] sends a second answer in the same write, to the same tools/list request or with the id in againId.
import readline from "node:readline";

const answer = JSON.parse(process.env.ANSWER);
if (answer.exit) process.exit(3);
const send = message => process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
readline.createInterface({ input: process.stdin }).on("line", line => {
  const { id, method, params } = JSON.parse(line);
  if (method === "initialize") send({ id, result: { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "tools-fixture", version: "1" }, instructions: answer.instructions } });
  else if (method === "tools/list" && answer.refuse) send({ id, error: { code: -32601, message: "no" } });
  else if (method === "tools/list") {
    const page = Number(params?.cursor ?? 0);
    const extra = page === 0 ? Array.from({ length: answer.many ?? 0 }, (_, i) => ({ name: `t${i}` })) : [];
    const lines = [{ id, result: { tools: [...answer.pages[page], ...extra], ...(page + 1 < answer.pages.length ? { nextCursor: String(page + 1) } : {}) } }, ...(answer.again ? [{ id: answer.againId ?? id, result: { tools: answer.again } }] : [])];
    process.stdout.write(lines.map(message => `${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`).join(""));
  }
});
