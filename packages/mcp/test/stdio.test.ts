import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const repo = fileURLToPath(new URL("../../..", import.meta.url));

describe("stdio server", () => {
  it("starts from any folder and answers over stdio", async () => {
    // Start somewhere outside the repo, as a real project would.
    const elsewhere = await mkdtemp(path.join(tmpdir(), "keyform-elsewhere-"));
    const client = new Client({ name: "test", version: "0" });
    await client.connect(
      new StdioClientTransport({ command: "node", args: [path.join(repo, "packages/mcp/bin/keyform-mcp.mjs")], cwd: elsewhere }),
    );
    const { tools } = await client.listTools();
    expect(tools.length).toBe(12);
    const r = (await client.callTool({ name: "validate_scene", arguments: { path: "missing.keyform.json" } })) as { content: { text: string }[] };
    expect(r.content[0]!.text).toMatch(/No scene at/);
    await client.close();
    await rm(elsewhere, { recursive: true, force: true });
  }, 30_000);
});
