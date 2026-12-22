import type { z } from "zod";
import { svgPathToBeziers } from "./path.js";
import { Scene, type Fill, type Layer, type Stroke } from "./schema.js";

export interface SceneIssue {
  /** Where the problem is, e.g. "layers[1].trim.end[0].t". */
  path: string;
  message: string;
}

export type ValidationResult =
  | { ok: true; scene: Scene; issues: [] }
  | { ok: false; scene?: undefined; issues: SceneIssue[] };

/**
 * Check a scene. Returns every problem found, with a path an agent can use to fix it.
 * Beyond the schema, checks unique ids, parents, path data, keyframe order and timing.
 */
export function validateScene(input: unknown): ValidationResult {
  const parsed = Scene.safeParse(input);
  if (!parsed.success) {
    return { ok: false, issues: explainError(parsed.error, input) };
  }
  const scene = parsed.data;
  const issues: SceneIssue[] = [];

  const ids = new Map<string, number>();
  scene.layers.forEach((layer, i) => {
    if (ids.has(layer.id)) {
      issues.push({ path: `layers[${i}].id`, message: `duplicate id "${layer.id}" (also used by layers[${ids.get(layer.id)}])` });
    } else {
      ids.set(layer.id, i);
    }
  });

  scene.layers.forEach((layer, i) => {
    const here = `layers[${i}]`;
    if (layer.parent !== undefined) {
      if (!ids.has(layer.parent)) issues.push({ path: `${here}.parent`, message: `no layer with id "${layer.parent}"` });
      else if (hasParentCycle(scene.layers, layer)) issues.push({ path: `${here}.parent`, message: "parent chain loops back to this layer" });
    }
    const start = layer.in ?? 0;
    const end = layer.out ?? scene.duration;
    if (end <= start) issues.push({ path: `${here}.out`, message: `must be after "in" (${start}s)` });
    if (start >= scene.duration) issues.push({ path: `${here}.in`, message: `starts at or after the scene ends (${scene.duration}s)` });

    if (layer.type === "shape") {
      layer.shapes.forEach((shape, j) => {
        if (shape.type !== "path") return;
        try {
          svgPathToBeziers(shape.d);
        } catch (e) {
          issues.push({ path: `${here}.shapes[${j}].d`, message: (e as Error).message });
        }
      });
      for (const key of ["fill", "stroke"] as const) checkPaint(layer[key], `${here}.${key}`, issues);
      const dash = layer.stroke?.dash;
      if (dash && !dash.some((n) => n > 0)) issues.push({ path: `${here}.stroke.dash`, message: "needs at least one length above 0" });
    }
    if (layer.type !== "null" && layer.mask) {
      const message = maskProblem(layer, layer.mask.layer, scene.layers);
      if (message) issues.push({ path: `${here}.mask.layer`, message });
    }

    walkKeyframes(layer, here, (kfs, path) => {
      kfs.forEach((kf, k) => {
        if (k > 0 && kf.t <= kfs[k - 1]!.t) {
          issues.push({ path: `${path}[${k}].t`, message: `keyframe times must increase (previous is ${kfs[k - 1]!.t}s)` });
        }
        if (kf.t > scene.duration) {
          issues.push({ path: `${path}[${k}].t`, message: `after the scene ends (${scene.duration}s)` });
        }
      });
    });
  });

  return issues.length ? { ok: false, issues } : { ok: true, scene, issues: [] };
}

/** A fill or stroke has one paint: a color or a gradient. */
function checkPaint(paint: Fill | Stroke | undefined, path: string, issues: SceneIssue[]): void {
  if (!paint) return;
  if (!paint.color && !paint.gradient) issues.push({ path, message: "needs a color or a gradient" });
  if (paint.color && paint.gradient) issues.push({ path, message: "has both a color and a gradient; remove one (set it to null)" });
  const stops = paint.gradient?.stops ?? [];
  stops.forEach((s, i) => {
    if (i > 0 && s.at < stops[i - 1]!.at) {
      issues.push({ path: `${path}.gradient.stops[${i}].at`, message: `stops must be in order (previous is ${stops[i - 1]!.at})` });
    }
  });
}

function maskProblem(layer: Layer, id: string, layers: Layer[]): string | undefined {
  const mask = layers.find((l) => l.id === id);
  if (id === layer.id) return "a layer can't mask itself";
  if (!mask) return `no layer with id "${id}"`;
  if (mask.type === "null") return `"${id}" is a null layer, which draws nothing. Use a shape or image layer`;
  if (mask.mask) return `"${id}" has a mask of its own, and masks can't be nested`;
  if (mask.hidden) return `"${id}" is hidden. Mask layers are never drawn, so it doesn't need to be`;
  return undefined;
}

/** Like validateScene, but throws a readable error. */
export function parseScene(input: unknown): Scene {
  const result = validateScene(input);
  if (!result.ok) {
    throw new Error("Invalid scene:\n" + result.issues.map((i) => `  ${i.path}: ${i.message}`).join("\n"));
  }
  return result.scene;
}

type Kf = { t: number };

/** Visit every keyframe list inside a layer. */
export function walkKeyframes(value: unknown, path: string, visit: (kfs: Kf[], path: string) => void): void {
  if (Array.isArray(value)) {
    if (value.length > 0 && value.every(isKeyframe)) {
      visit(value as Kf[], path);
      return;
    }
    value.forEach((v, i) => walkKeyframes(v, `${path}[${i}]`, visit));
  } else if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) walkKeyframes(v, `${path}.${k}`, visit);
  }
}

function isKeyframe(v: unknown): boolean {
  return !!v && typeof v === "object" && !Array.isArray(v) && "t" in v && "v" in v;
}

function hasParentCycle(layers: Layer[], start: Layer): boolean {
  const byId = new Map(layers.map((l) => [l.id, l]));
  const seen = new Set<string>([start.id]);
  let cur = start.parent ? byId.get(start.parent) : undefined;
  while (cur) {
    if (seen.has(cur.id)) return true;
    seen.add(cur.id);
    cur = cur.parent ? byId.get(cur.parent) : undefined;
  }
  return false;
}

interface ZodIssueLike {
  code: string;
  path: PropertyKey[];
  message: string;
  errors?: ZodIssueLike[][];
  keys?: string[];
}

/** Readable issues for a failed Zod parse of `input`. */
export function explainError(error: z.ZodError, input: unknown): SceneIssue[] {
  return (error.issues as unknown as ZodIssueLike[]).flatMap((i) => explain(i, [], input));
}

/**
 * Turn a Zod issue into readable issues. A failed union ("a constant or keyframes")
 * only says "Invalid input", so report the alternative that was most likely meant:
 * keyframes if the value is a list of objects, otherwise the constant form.
 */
function explain(issue: ZodIssueLike, prefix: PropertyKey[], input: unknown): SceneIssue[] {
  const path = [...prefix, ...issue.path];
  if (issue.code === "invalid_union" && issue.errors?.length) {
    const value = valueAt(input, path);
    const looksLikeKeyframes = Array.isArray(value) && value.some((v) => v && typeof v === "object" && !Array.isArray(v));
    const depth = (branch: ZodIssueLike[]) => Math.max(...branch.map((i) => i.path.length));
    // Skip alternatives of the wrong type altogether (an easing name when given a list).
    const wrongType = (branch: ZodIssueLike[]) =>
      branch.some((i) => i.path.length === 0 && (i.code === "invalid_type" || i.code === "invalid_value"));
    const plausible = issue.errors.filter((b) => !wrongType(b));
    const best = (plausible.length ? plausible : issue.errors).reduce((a, b) =>
      looksLikeKeyframes ? (depth(b) > depth(a) ? b : a) : depth(b) < depth(a) ? b : a,
    );
    if (best.length) return best.flatMap((i) => explain(i, path, input));
  }
  if (issue.code === "unrecognized_keys" && issue.keys) {
    return issue.keys.map((key) => ({ path: formatPath([...path, key]), message: "unknown field; check the spelling, or remove it" }));
  }
  const message = issue.message.replace(/^Invalid input: /, "");
  return [{ path: formatPath(path), message }];
}

function valueAt(root: unknown, path: PropertyKey[]): unknown {
  let cur = root;
  for (const key of path) {
    if (cur === null || typeof cur !== "object") return undefined;
    cur = (cur as Record<PropertyKey, unknown>)[key];
  }
  return cur;
}

function formatPath(path: PropertyKey[]): string {
  return path.reduce<string>((acc, p) => (typeof p === "number" ? `${acc}[${p}]` : acc ? `${acc}.${String(p)}` : String(p)), "") || "(root)";
}
