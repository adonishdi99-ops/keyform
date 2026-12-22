import { z } from "zod";
import { explainError, validateScene, type SceneIssue } from "./validate.js";
import type { Scene } from "./schema.js";
import { assemble, AssembleRequest } from "./assemble.js";
import { applyPreset, PresetError, PresetRequest } from "./presets.js";

/**
 * Edit operations on a scene, addressed by layer id.
 * Used by the MCP server, and later the editor, so every change is a small, checkable step.
 */

const Placement = {
  index: z.number().int().min(0).optional().describe("Position in the layer list. 0 is the bottom."),
  above: z.string().optional().describe("Put it directly above the layer with this id"),
  below: z.string().optional().describe("Put it directly below the layer with this id"),
};

const Patch = z
  .record(z.string(), z.unknown())
  .describe("Fields to change. Objects merge, everything else replaces, null deletes a field.");

export const SceneOp = z.discriminatedUnion("op", [
  z.strictObject({
    op: z.literal("add_layer"),
    layer: z.record(z.string(), z.unknown()).describe("The new layer. Goes on top unless placed."),
    ...Placement,
  }),
  z.strictObject({ op: z.literal("update_layer"), id: z.string(), set: Patch }),
  z.strictObject({ op: z.literal("remove_layer"), id: z.string() }),
  z.strictObject({ op: z.literal("move_layer"), id: z.string(), ...Placement }),
  PresetRequest.extend({ op: z.literal("apply_preset") }).describe("Add a named motion. See PRESETS."),
  AssembleRequest.extend({ op: z.literal("assemble") }).describe(
    "Bring the whole drawing in, part by part, with a motion that suits each one. A good first pass to fine-tune.",
  ),
  z.strictObject({
    op: z.literal("update_scene"),
    set: Patch.describe("Scene fields such as name, size, fps, duration, background. Not layers."),
  }),
]);

export type SceneOp = z.infer<typeof SceneOp>;

export type ApplyResult = { ok: true; scene: Scene } | { ok: false; issues: SceneIssue[] };

/**
 * Apply operations in order, all or nothing. The result is validated:
 * if any operation fails, or the edited scene is invalid, nothing changes
 * and the issues say why.
 */
export function applyOps(scene: unknown, ops: unknown[]): ApplyResult {
  const draft = structuredClone(scene) as { layers?: Record<string, unknown>[] } & Record<string, unknown>;
  if (!draft || typeof draft !== "object" || !Array.isArray(draft.layers)) {
    return { ok: false, issues: [{ path: "(root)", message: "not a scene: missing layers" }] };
  }
  const layers = draft.layers;

  for (let i = 0; i < ops.length; i++) {
    const at = `ops[${i}]`;
    const parsed = SceneOp.safeParse(ops[i]);
    if (!parsed.success) {
      return {
        ok: false,
        issues: explainError(parsed.error, ops[i]).map((e) => ({ ...e, path: e.path === "(root)" ? at : `${at}.${e.path}` })),
      };
    }
    const op = parsed.data;
    const find = (id: string) => layers.findIndex((l) => l.id === id);

    switch (op.op) {
      case "add_layer": {
        const id = op.layer.id;
        if (typeof id === "string" && find(id) !== -1) return fail(`${at}.layer.id`, `a layer "${id}" already exists`);
        const index = placement(op, layers.length, find);
        if (typeof index === "string") return fail(at, index);
        layers.splice(index, 0, structuredClone(op.layer));
        break;
      }
      case "update_layer": {
        const idx = find(op.id);
        if (idx === -1) return fail(`${at}.id`, notFound(op.id, layers));
        const patched = mergePatch(layers[idx], op.set) as Record<string, unknown>;
        layers[idx] = patched;
        // Renaming a layer keeps its children and the layers it masks attached.
        if (patched.id !== op.id) {
          for (const l of layers) {
            if (l.parent === op.id) l.parent = patched.id;
            if (maskOf(l) === op.id) l.mask = { ...(l.mask as object), layer: patched.id };
          }
        }
        break;
      }
      case "remove_layer": {
        const idx = find(op.id);
        if (idx === -1) return fail(`${at}.id`, notFound(op.id, layers));
        const children = layers.filter((l) => l.parent === op.id).map((l) => l.id);
        if (children.length) {
          return fail(`${at}.id`, `layers ${children.map((c) => `"${String(c)}"`).join(", ")} use it as a parent; change or remove them first`);
        }
        const masked = layers.filter((l) => maskOf(l) === op.id).map((l) => l.id);
        if (masked.length) {
          return fail(`${at}.id`, `layers ${masked.map((c) => `"${String(c)}"`).join(", ")} use it as a mask; change or remove them first`);
        }
        layers.splice(idx, 1);
        break;
      }
      case "move_layer": {
        const idx = find(op.id);
        if (idx === -1) return fail(`${at}.id`, notFound(op.id, layers));
        if (op.above === op.id || op.below === op.id) return fail(at, `can't place "${op.id}" relative to itself`);
        const [layer] = layers.splice(idx, 1);
        const index = placement(op, layers.length, find);
        if (typeof index === "string") return fail(at, index);
        layers.splice(index, 0, layer!);
        break;
      }
      case "assemble":
      case "apply_preset": {
        const current = validateScene(draft);
        if (!current.ok) return { ok: false, issues: current.issues };
        try {
          let next: Scene;
          if (op.op === "assemble") {
            const { op: _op, ...request } = op;
            next = assemble(current.scene, request);
          } else {
            const { op: _op, ...request } = op;
            next = applyPreset(current.scene, request);
          }
          for (const key of Object.keys(draft)) delete draft[key];
          Object.assign(draft, next);
          layers.splice(0, layers.length, ...(draft.layers as Record<string, unknown>[]));
          draft.layers = layers;
        } catch (e) {
          if (e instanceof PresetError) return fail(at, e.message);
          throw e;
        }
        break;
      }
      case "update_scene": {
        if ("layers" in op.set) return fail(`${at}.set.layers`, "use the layer operations to change layers");
        const merged = mergePatch(draft, op.set) as Record<string, unknown>;
        for (const key of Object.keys(draft)) if (!(key in merged)) delete draft[key];
        Object.assign(draft, merged);
        break;
      }
    }
  }

  const result = validateScene(draft);
  return result.ok ? { ok: true, scene: result.scene } : { ok: false, issues: result.issues };
}

/**
 * JSON merge patch (RFC 7396): objects merge recursively, null deletes,
 * anything else (including arrays) replaces.
 */
export function mergePatch(target: unknown, patch: unknown): unknown {
  if (!isPlainObject(patch)) return structuredClone(patch);
  const out: Record<string, unknown> = isPlainObject(target) ? { ...target } : {};
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) delete out[key];
    else out[key] = mergePatch(out[key], value);
  }
  return out;
}

function placement(
  op: { index?: number; above?: string; below?: string },
  length: number,
  find: (id: string) => number,
): number | string {
  const given = [op.index !== undefined, op.above !== undefined, op.below !== undefined].filter(Boolean).length;
  if (given > 1) return "give only one of index, above or below";
  if (op.above !== undefined) {
    const i = find(op.above);
    return i === -1 ? `no layer "${op.above}" to go above` : i + 1;
  }
  if (op.below !== undefined) {
    const i = find(op.below);
    return i === -1 ? `no layer "${op.below}" to go below` : i;
  }
  if (op.index !== undefined) return Math.min(op.index, length);
  return length;
}

function maskOf(layer: Record<string, unknown>): unknown {
  return isPlainObject(layer.mask) ? layer.mask.layer : undefined;
}

function notFound(id: string, layers: Record<string, unknown>[]): string {
  const ids = layers.map((l) => `"${String(l.id)}"`).join(", ");
  return `no layer "${id}"${ids ? `. Layers: ${ids}` : ""}`;
}

function fail(path: string, message: string): ApplyResult {
  return { ok: false, issues: [{ path, message }] };
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}
