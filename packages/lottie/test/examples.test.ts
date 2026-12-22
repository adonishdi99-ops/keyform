import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { compileToLottie } from "../src/index.js";

const dir = new URL("../../../examples/", import.meta.url);

describe("examples", () => {
  it.each(readdirSync(dir).filter((f) => f.endsWith(".keyform.json")))("%s compiles", (file) => {
    const scene = JSON.parse(readFileSync(new URL(file, dir), "utf8"));
    expect(compileToLottie(scene).layers).toHaveLength(scene.layers.length);
  });
});
