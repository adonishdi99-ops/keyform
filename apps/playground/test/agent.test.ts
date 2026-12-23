import { applyOps, type Scene, type SceneOp } from "@keyform/core";
import { describe, expect, it } from "vitest";
import { askAi, shorten, type Sample } from "../src/agent";

const outline = (n: number) => `M${n} 0 ${Array.from({ length: 150 }, (_, i) => `C${i}.12 ${n}.5 ${i}.7 ${n}.9 ${i + 1} ${n}`).join(" ")}Z`;
const logo = (parts: number): Scene => {
  const layers = Array.from({ length: parts }, (_, i) => ({ id: `part-${i}`, type: "shape", shapes: [{ type: "path", d: outline(i) }], fill: { color: "#111827" } }));
  const r = applyOps({ keyform: 1, size: [640, 640], fps: 60, duration: 1, layers } as any, [{ op: "assemble" }]);
  if (!r.ok) throw new Error(JSON.stringify(r.issues));
  return r.scene;
};

/** An AI that takes at most `limit` characters, and does `work` when it gets the message. */
function ai(limit: number, work: (tools: any[]) => unknown = () => {}, brief = false) {
  const got: string[] = [];
  const sample = (async (input: any, o: any) => {
    const text = input.at(-1).content as string;
    got.push(text);
    if (text.length > limit) throw Object.assign(new Error("too big"), { plain: true, tooBig: true });
    await work(o.tools);
    return { text: "Done.", truncated: false };
  }) as Sample;
  sample.limits = async () => ({ brief });
  return { sample, got };
}
function ask(sample: Sample, scene: Scene) {
  const box = { scene };
  const hooks = { scene: () => box.scene, look: async () => null, onText: () => {}, onEdit: (_: SceneOp[], next: Scene) => void (box.scene = next) };
  return askAi(sample, "Animate it", [], hooks, new AbortController().signal).then((reply) => ({ reply, scene: box.scene }));
}

describe("what the AI gets", () => {
  it("has short names for long outlines, which come back in its edits", () => {
    const scene = logo(3);
    const { scene: short, restore } = shorten(scene);
    expect(JSON.stringify(short).length).toBeLessThan(JSON.stringify(scene).length / 5);
    expect(restore(short)).toEqual(scene);
    expect(shorten(scene).scene).toEqual(short);
    const small = { ...scene, layers: [{ id: "a", type: "shape", shapes: [{ type: "path", d: "M0 0L9 9" }] }] } as Scene;
    expect(shorten(small).scene).toEqual(small);
  });

  it("fits a free plan with a 20-part logo, with room left for a second round", async () => {
    const { sample, got } = ai(Infinity, undefined, true);
    await ask(sample, logo(20));
    // About 3.2 characters to a token: this stays under 5000 of Groq's 7000.
    expect(got[0]!.length).toBeLessThan(15_000);
    expect(got[0]).toContain("Request: Animate it");
  });

  it("puts outlines back when it copies a layer", async () => {
    const scene = logo(2);
    const { sample } = ai(Infinity, (tools) => {
      const part = tools[1].execute().layers[1];
      expect(part.shapes[0].d).toMatch(/^outline-\d+$/);
      expect(tools[0].execute({ ops: [{ op: "add_layer", layer: { ...part, id: "copy" } }] })).toMatchObject({ ok: true });
      expect(tools[0].execute({ ops: [{ op: "update_layer", id: "copy", set: { shapes: [{ type: "path", d: "outline-999" }] } }] })).toMatchObject({ ok: false });
    });
    const after = await ask(sample, scene);
    expect((after.scene.layers.at(-1) as any).shapes[0].d).toBe(outline(1));
  });
});

describe("an AI that takes little at once", () => {
  it("gets the short handbook when the long one is too much", async () => {
    const { sample, got } = ai(9000);
    expect((await ask(sample, logo(4))).reply).toBe("Done.");
    expect(got).toHaveLength(2);
    expect(got[1]!.length).toBeLessThan(got[0]!.length * 0.7);
  });
  it("isn't asked again once it has changed something", async () => {
    let n = 0;
    const { sample, got } = ai(Infinity, (tools) => {
      n++;
      tools[0].execute({ ops: [{ op: "update_scene", set: { duration: 3 } }] });
      throw Object.assign(new Error("too big"), { tooBig: true });
    });
    await expect(ask(sample, logo(2))).rejects.toThrow("too big");
    expect([n, got.length]).toEqual([1, 1]);
  });
  it("says so when even the short one is too much", async () => {
    const { sample, got } = ai(10);
    await expect(ask(sample, logo(2))).rejects.toMatchObject({ tooBig: true });
    expect(got).toHaveLength(2);
  });
});
