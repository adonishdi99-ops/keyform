import { describe, expect, it } from "vitest";
import { applyOps, mergePatch } from "../src/index.js";
import checkmark from "../../../examples/checkmark.keyform.json";

const ids = (r: ReturnType<typeof applyOps>) => (r.ok ? r.scene.layers.map((l) => l.id) : r.issues);
const dot = { id: "dot", type: "shape", shapes: [{ type: "ellipse", center: [10, 10], size: [4, 4] }], fill: { color: "#000" } };

describe("applyOps", () => {
  it("adds layers on top by default, or where placed", () => {
    expect(ids(applyOps(checkmark, [{ op: "add_layer", layer: dot }]))).toEqual(["circle", "check", "dot"]);
    expect(ids(applyOps(checkmark, [{ op: "add_layer", layer: dot, below: "check" }]))).toEqual(["circle", "dot", "check"]);
    expect(ids(applyOps(checkmark, [{ op: "add_layer", layer: dot, above: "circle" }]))).toEqual(["circle", "dot", "check"]);
    expect(ids(applyOps(checkmark, [{ op: "add_layer", layer: dot, index: 0 }]))).toEqual(["dot", "circle", "check"]);
  });

  it("updates layers with a merge patch", () => {
    const r = applyOps(checkmark, [{ op: "update_layer", id: "circle", set: { fill: { color: "#ef4444" }, name: "Red" } }]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const circle = r.scene.layers[0]!;
    expect(circle.name).toBe("Red");
    expect(circle.type === "shape" && circle.fill?.color).toBe("#ef4444");
    // Untouched fields stay.
    expect(circle.transform?.anchor).toEqual([100, 100]);
  });

  it("deletes fields with null", () => {
    const r = applyOps(checkmark, [{ op: "update_layer", id: "check", set: { trim: null } }]);
    expect(r.ok && r.scene.layers[1]!.type === "shape" && r.scene.layers[1]!.trim).toBeUndefined();
  });

  it("moves and removes layers", () => {
    expect(ids(applyOps(checkmark, [{ op: "move_layer", id: "check", index: 0 }]))).toEqual(["check", "circle"]);
    expect(ids(applyOps(checkmark, [{ op: "remove_layer", id: "check" }]))).toEqual(["circle"]);
  });

  it("refuses to remove a layer that others use as parent", () => {
    const r = applyOps(checkmark, [{ op: "remove_layer", id: "circle" }]);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.issues[0]!.message).toMatch(/"check" use it as a parent/);
  });

  it("updates scene fields", () => {
    const r = applyOps(checkmark, [{ op: "update_scene", set: { duration: 2, name: null } }]);
    expect(r.ok && r.scene.duration).toBe(2);
    expect(r.ok && r.scene.name).toBeUndefined();
    expect(applyOps(checkmark, [{ op: "update_scene", set: { layers: [] } }]).ok).toBe(false);
  });

  it("is all or nothing, and points at the failing op", () => {
    const r = applyOps(checkmark, [
      { op: "update_layer", id: "circle", set: { name: "ok" } },
      { op: "update_layer", id: "nope", set: {} },
    ]);
    expect(r).toEqual({ ok: false, issues: [{ path: "ops[1].id", message: 'no layer "nope". Layers: "circle", "check"' }] });
  });

  it("validates the result", () => {
    const r = applyOps(checkmark, [{ op: "update_layer", id: "circle", set: { fill: { color: "green" } } }]);
    expect(!r.ok && r.issues[0]!.path).toBe("layers[0].fill.color");
  });

  it("rejects duplicate ids and bad placement", () => {
    expect(applyOps(checkmark, [{ op: "add_layer", layer: { ...dot, id: "circle" } }]).ok).toBe(false);
    expect(applyOps(checkmark, [{ op: "add_layer", layer: dot, above: "a", below: "b" }]).ok).toBe(false);
    expect(applyOps(checkmark, [{ op: "add_layer", layer: dot, above: "zzz" }]).ok).toBe(false);
  });

  it("keeps children attached when a layer is renamed", () => {
    const r = applyOps(checkmark, [{ op: "update_layer", id: "circle", set: { id: "disc" } }]);
    expect(r.ok && r.scene.layers.map((l) => [l.id, l.parent])).toEqual([["disc", undefined], ["check", "disc"]]);
  });

  it("explains malformed operations", () => {
    const issues = (op: unknown) => {
      const r = applyOps(checkmark, [op]);
      return r.ok ? [] : r.issues;
    };
    expect(issues({ op: "explode" })[0]).toMatchObject({ path: "ops[0].op", message: expect.stringMatching(/add_layer/) });
    expect(issues({ op: "apply_preset", preset: "spin", layers: 5 })[0]?.path).toBe("ops[0].layers");
    expect(issues({ op: "apply_preset", preset: "spin", layers: "circle", delay: 1 })[0]?.path).toBe("ops[0].delay");
    expect(issues({ op: "move_layer", id: "check", above: "check" })[0]?.message).toMatch(/relative to itself/);
    expect(issues("nope")[0]?.path).toBe("ops[0]");
  });

  it("does not change its input", () => {
    const before = JSON.stringify(checkmark);
    applyOps(checkmark, [{ op: "remove_layer", id: "check" }]);
    expect(JSON.stringify(checkmark)).toBe(before);
  });
});

describe("mergePatch", () => {
  it("merges objects, replaces arrays, deletes nulls", () => {
    expect(mergePatch({ a: { b: 1, c: 2 }, d: [1, 2] }, { a: { c: null, e: 3 }, d: [9] })).toEqual({ a: { b: 1, e: 3 }, d: [9] });
  });
});
