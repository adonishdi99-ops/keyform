import { applyOps, type Scene, type SceneOp } from "@keyform/core";
import { describe, expect, it } from "vitest";
import { askAi, shorten, strayed, type Sample } from "../src/agent";
import { atRest } from "../src/filmstrip";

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

describe("where parts end up", () => {
  const box = (id: string, x: number, transform = {}) => ({ id, type: "shape", shapes: [{ type: "path", d: `M${x} 100H${x + 40}V140H${x}Z` }], fill: { color: "#111827" }, transform });
  const scene = (transform = {}) => ({ keyform: 1, size: [400, 400], fps: 60, duration: 2, layers: [box("needle", 300, transform), box("other", 50)] }) as unknown as Scene;
  const lands = (v: [number, number]) => ({ position: [{ t: 0, v: [-200, -90] }, { t: 1, v }] });

  it("notices a part that doesn't come home, and only that", () => {
    expect(strayed(scene(), scene(lands([0, 0])))).toEqual([]);
    expect(strayed(scene(), scene(lands([-320, 30])))).toEqual(["needle misses its home by 320 px left and 30 px down"]);
    // Turning around its middle: home is the middle.
    expect(strayed(scene(), scene({ anchor: [320, 120], ...lands([320, 120]) }))).toEqual([]);
    expect(strayed(scene(), scene({ anchor: [320, 120], ...lands([0, 0]) }))[0]).toMatch(/320 px left and 120 px up/);
  });

  it("tells the AI, so it can put it right", async () => {
    const said: any[] = [];
    const move = (v: [number, number]) => [{ op: "update_layer", id: "needle", set: { transform: lands(v) } }];
    const { sample } = ai(Infinity, async (tools) => void said.push(await tools[0].execute({ ops: move([320, 120]) }), await tools[0].execute({ ops: move([0, 0]) })));
    await ask(sample, scene());
    expect(said[0].check).toMatch(/needle misses its home by 320 px right.*home value/);
    expect(said[1]).toEqual({ ok: true, duration: 2 });
  });

  it("doesn't let the AI claim a change that wasn't made", async () => {
    const start = scene();
    const { sample } = ai(Infinity, (tools) => tools[0].execute({ ops: [{ op: "wiggle" }] }));
    const r = await ask(sample, start);
    expect(r.reply).toMatch(/nothing changed/);
    expect(r.scene).toBe(start);
  });

  it("draws parts where they land, not where they come from", () => {
    const moving = scene({ position: [{ t: 0, v: [0, 90] }, { t: 1, v: [0, 0] }, { t: 1.8, v: [500, 0] }], opacity: [{ t: 0, v: 0 }, { t: 0.5, v: 100 }, { t: 1, v: 100 }, { t: 1.8, v: 0 }] });
    expect(atRest(moving).layers[0]!.transform).toEqual({ position: [0, 0], opacity: 100 });
  });
});
