#!/usr/bin/env node
// Starts the Keyform MCP server. Runs the built JavaScript in dist/, so it needs
// no TypeScript tooling and works from any folder.
import { existsSync } from "node:fs";

const entry = new URL("../dist/bin.js", import.meta.url);
if (!existsSync(entry)) {
  console.error("Keyform isn't built yet. In the keyform folder, run: pnpm install (or pnpm build)");
  process.exit(1);
}
await import(entry.href);
