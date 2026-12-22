#!/usr/bin/env node
// Keyform MCP server over stdio. Reads and writes files in KEYFORM_ROOT (default: current directory).
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer } from "./server.js";

const { server, close } = createServer({ root: process.env.KEYFORM_ROOT });
await server.connect(new StdioServerTransport());

const shutdown = async () => {
  await close();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
process.stdin.on("end", shutdown);
