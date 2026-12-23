import { describe, expect, it } from "vitest";
import { APPS, cleanFolder, exampleFolder, folderProblem, stepsFor } from "../src/setup.js";

const app = (id: string) => APPS.find((a) => a.id === id)!;
const paste = (id: string, folder: string, windows: boolean) => stepsFor(app(id), folder, windows)[1]!.snippet!;

describe("setup steps", () => {
  it("start with Node.js and end with something to ask, for every app", () => {
    for (const a of APPS) {
      const steps = stepsFor(a, "/work", false);
      expect(steps[0]!.html).toContain("Node.js");
      expect(steps.at(-1)!.what).toBe("request");
      expect(steps[1]!.snippet).toContain("@keyform/mcp");
    }
  });

  it("give Claude Code one command, with no folder to fill in", () => {
    expect(app("claude-code").needsFolder).toBe(false);
    expect(paste("claude-code", "/ignored", false)).toBe("claude mcp add keyform -- npx -y @keyform/mcp");
  });

  it("give valid settings, also for Windows folders", () => {
    const folder = "C:\\Users\\Ada L\\new\\animations";
    for (const a of APPS.filter((a) => paste(a.id, folder, true).startsWith("{"))) {
      expect(JSON.parse(paste(a.id, folder, true))).toEqual({ mcpServers: { keyform: { command: "npx", args: ["-y", "@keyform/mcp"], env: { KEYFORM_ROOT: folder } } } });
    }
  });

  it("quote a folder only when a terminal needs it", () => {
    expect(paste("codex", "/home/ada/art", false)).toBe("codex mcp add keyform --env KEYFORM_ROOT=/home/ada/art -- npx -y @keyform/mcp");
    expect(paste("codex", "/home/ada's art", false)).toContain(`--env 'KEYFORM_ROOT=/home/ada'\\''s art' --`);
    expect(paste("codex", "C:\\art", true)).toContain("--env KEYFORM_ROOT=C:\\art --");
    expect(paste("codex", "C:\\my art", true)).toContain('--env "KEYFORM_ROOT=C:\\my art" --');
  });

  it("notice a folder that wouldn't work", () => {
    expect(folderProblem("")).toMatch(/first/);
    for (const f of ["animations", "~/animations", "./here"]) expect(folderProblem(f)).toMatch(/full path/);
    for (const f of [exampleFolder(true), exampleFolder(false), "d:/art", "\\\\server\\art"]) expect(folderProblem(f)).toBeNull();
    expect(cleanFolder(' "C:\\my art" ')).toBe("C:\\my art");
  });
});
