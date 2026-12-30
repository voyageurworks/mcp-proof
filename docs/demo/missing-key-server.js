// Exits before MCP starts when a key is missing (demo fixture).
if (!process.env.DEMO_API_KEY) {
  console.error("Missing DEMO_API_KEY");
  process.exit(1);
}
