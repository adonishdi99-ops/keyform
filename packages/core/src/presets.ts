import { z } from "zod";
import { boundsCenter, isKeyframes, layerBounds, type Bounds } from "./bounds.js";
import { explainError } from "./validate.js";
import { EasingSchema, Vec2, type Animatable, type Keyframe, type Layer, type Scene, type Transform } from "./schema.js";
type Easing = z.infer<typeof EasingSchema>;

/**
 * Presets: named motions an agent applies in one step instead of writing keyframes.
 * Each writes keyframes onto a layer between `start` and `start + duration`,
 * replacing any keyframes already in that window and keeping the rest.
 */

export const PRESETS = {
  "fade-in": { duration: 0.3, about: "Opacity from 0 to its resting value." },
  "fade-out": { duration: 0.3, about: "Opacity to 0." },
  "pop-in": { duration: 0.45, about: "Grows from nothing with a small overshoot, fading in. Scales around the layer's center." },
  "pop-out": { duration: 0.3, about: "Pulls in slightly, then shrinks to nothing." },
  "zoom-in": { duration: 0.6, about: "Grows gently from slightly smaller while fading in. Calmer than pop-in, good for big shapes and pictures. Option: amount (% smaller at first, default 12)." },
  "stretch-in": { duration: 0.5, about: "Stretches out from one side: bars growing, lines extending. Option: direction (the side it grows from, default down)." },
  "slide-in": { duration: 0.5, about: "Moves in from an offset while fading in. Options: direction (where it comes from), distance." },
  "slide-out": { duration: 0.4, about: "Moves away while fading out. Options: direction (where it goes), distance." },
  "draw-on": { duration: 0.6, about: "The stroke draws itself from start to end. Shape layers with a stroke." },
  "draw-off": { duration: 0.5, about: "The stroke erases itself from the start." },
  spin: { duration: 1, about: "Rotates around the layer's center. Options: turns (default 1, negative for counter-clockwise)." },
  pulse: { duration: 0.6, about: "Briefly grows and settles, to draw attention. Options: amount (% growth, default 10), count." },
  float: { duration: 2, about: "Drifts gently and comes back, for life after things have arrived. Options: direction (default up), distance (default 2% of the smaller scene side), count." },
  shake: { duration: 0.5, about: "Wobbles side to side and settles, e.g. for an error. Options: amount (degrees, default 10), count." },
} as const;

export type PresetName = keyof typeof PRESETS;
export const PRESET_NAMES = Object.keys(PRESETS) as PresetName[];

export const PresetRequest = z.strictObject({
  preset: z.enum(PRESET_NAMES as [PresetName, ...PresetName[]]),
  layers: z
    .union([z.string(), z.array(z.string()).min(1)])
    .describe("Layer id, or several ids to animate one after another with `stagger`"),
  start: z.number().min(0).default(0).describe("Seconds"),
  duration: z.number().positive().optional().describe("Seconds. Each preset has a sensible default."),
  stagger: z.number().min(0).default(0).describe("Seconds between each layer's start"),
  ease: EasingSchema.optional().describe("Override the preset's easing"),
  direction: z.enum(["left", "right", "up", "down"]).optional().describe("slide-in: where it comes from. slide-out: where it goes. stretch-in: the side it grows from. float: where it drifts."),
  distance: z.number().positive().optional().describe("slide, float: pixels. Slides default to 15% of the smaller scene side."),
  turns: z.number().optional().describe("spin: number of turns"),
  amount: z.number().positive().optional().describe("pulse: % growth. shake: degrees. zoom-in: % smaller at first."),
  count: z.number().int().min(1).max(20).optional().describe("pulse, shake, float: repetitions"),
  origin: Vec2.optional().describe("Point to scale and rotate around, in layer coordinates. Default: the layer's center."),
});

export type PresetRequest = z.input<typeof PresetRequest>;

export class PresetError extends Error {}

/**
 * Apply a preset to a validated scene. Returns a new scene; throws PresetError
 * with a readable message if it can't be applied.
 */
export function applyPreset(scene: Scene, input: PresetRequest): Scene {
  const parsed = PresetRequest.safeParse(input);
  if (!parsed.success) {
    throw new PresetError(
      explainError(parsed.error, input)
        .map((i) => `${i.path === "(root)" ? "preset" : i.path}: ${i.message}`)
        .join("; "),
    );
  }
  const req = parsed.data;
  const ids = typeof req.layers === "string" ? [req.layers] : req.layers;
  const duration = req.duration ?? PRESETS[req.preset].duration;
  const out = structuredClone(scene);

  ids.forEach((id, i) => {
    const idx = out.layers.findIndex((l) => l.id === id);
    if (idx === -1) throw new PresetError(`no layer "${id}". Layers: ${out.layers.map((l) => `"${l.id}"`).join(", ")}`);
    const start = round(req.start + i * req.stagger);
    const end = round(start + duration);
    if (end > scene.duration + 1e-9) {
      throw new PresetError(
        `"${id}" would animate until ${end}s, after the scene ends (${scene.duration}s). Start earlier, shorten it, or lengthen the scene.`,
      );
    }
    out.layers[idx] = applyToLayer(out.layers[idx]!, req, start, end, scene);
  });
  return out;
}

type Req = z.infer<typeof PresetRequest>;

function applyToLayer(layer: Layer, req: Req, t0: number, t1: number, scene: Scene): Layer {
  const ease = (fallback: Easing): Easing => req.ease ?? fallback;
  const at = (fraction: number) => round(t0 + (t1 - t0) * fraction);
  const transform: Transform = { ...(layer.transform ?? {}) };
  const set = <K extends keyof Transform>(key: K, kfs: Keyframe<unknown>[]) => {
    transform[key] = mergeTrack(transform[key] as Animatable<unknown> | undefined, kfs, t0, t1) as Transform[K];
  };
  // Entrances land on the value the layer has while it's visible, so they also work
  // after an exit, or when re-applied with another length.
  const entering = req.preset.endsWith("-in");
  const settle = <T>(track: Animatable<T> | undefined) => (entering ? visibleValue(track, layer.transform?.opacity, t1) : valueAt(track, t1));
  const restOpacity = () => (entering ? settle(transform.opacity) || 100 : (settle(transform.opacity) ?? 100));
  const restScale = () => (entering ? nonZero(settle(transform.scale), transform.scale, t1) : settle(transform.scale)) ?? 100;
  const restRotation = () => valueAt(transform.rotation, t1) ?? 0;
  const restPosition = () => settle(transform.position) ?? ([0, 0] as [number, number]);
  const centered = () => reanchor(transform, req.origin ?? defaultOrigin(layer, transform, scene), layer.id);

  switch (req.preset) {
    case "fade-in":
      set("opacity", [kf(t0, 0, ease("out-quad")), kf(t1, restOpacity())]);
      break;
    case "fade-out":
      set("opacity", [kf(t0, restOpacity(), ease("in-quad")), kf(t1, 0)]);
      break;
    case "pop-in": {
      centered();
      const s = restScale();
      set("scale", [kf(t0, scaled(s, 0), ease("out-back")), kf(t1, s)]);
      set("opacity", [kf(t0, 0, "out-quad"), kf(at(0.4), restOpacity())]);
      break;
    }
    case "pop-out": {
      centered();
      const s = restScale();
      set("scale", [kf(t0, s, ease("in-back")), kf(t1, scaled(s, 0))]);
      set("opacity", [kf(at(0.6), restOpacity(), "in-quad"), kf(t1, 0)]);
      break;
    }
    case "zoom-in": {
      centered();
      const s = restScale();
      set("scale", [kf(t0, scaled(s, Math.max(0, 1 - (req.amount ?? 12) / 100)), ease("out-cubic")), kf(t1, s)]);
      set("opacity", [kf(t0, 0, "out-quad"), kf(at(0.6), restOpacity())]);
      break;
    }
    case "stretch-in": {
      const dir = req.direction ?? "down";
      reanchor(transform, req.origin ?? sideOf(layer, transform, scene, dir), layer.id);
      const s = restScale();
      const [x, y] = typeof s === "number" ? [s, s] : s;
      set("scale", [kf(t0, dir === "left" || dir === "right" ? [0, y] : [x, 0], ease("out-cubic")), kf(t1, [x, y])]);
      set("opacity", [kf(t0, 0, "out-quad"), kf(at(0.15), restOpacity())]);
      break;
    }
    case "float": {
      const p = restPosition();
      const far = offset(p, req.direction ?? "up", req.distance ?? round(Math.min(scene.size[0], scene.size[1]) * 0.02));
      const n = req.count ?? 1;
      const kfs: Keyframe<unknown>[] = [];
      for (let i = 0; i < n; i++) kfs.push(kf(at(i / n), p, ease("in-out-sine")), kf(at((i + 0.5) / n), far, ease("in-out-sine")));
      kfs.push(kf(t1, p));
      set("position", kfs);
      break;
    }
    case "slide-in":
    case "slide-out": {
      const into = req.preset === "slide-in";
      const dir = req.direction ?? "down";
      const dist = req.distance ?? round(Math.min(scene.size[0], scene.size[1]) * 0.15);
      const p = restPosition();
      const off = offset(p, dir, dist);
      if (into) {
        set("position", [kf(t0, off, ease("out-cubic")), kf(t1, p)]);
        set("opacity", [kf(t0, 0, "out-quad"), kf(at(0.6), restOpacity())]);
      } else {
        set("position", [kf(t0, p, ease("in-cubic")), kf(t1, off)]);
        set("opacity", [kf(at(0.4), restOpacity(), "in-quad"), kf(t1, 0)]);
      }
      break;
    }
    case "draw-on":
    case "draw-off": {
      if (layer.type !== "shape" || !layer.stroke) {
        throw new PresetError(`${req.preset} needs a shape layer with a stroke; "${layer.id}" has none`);
      }
      const trim = { ...(layer.trim ?? {}) };
      const full = nonZero(valueAt(trim.end, t1), trim.end, t1) ?? 100;
      if (req.preset === "draw-on") {
        // After a draw-off the start sits at the end of the stroke: put it back first.
        if (isKeyframes(trim.start)) trim.start = mergeTrack(trim.start, [kf(t0, trim.start[0]!.v)], t0, t0);
        const from = valueAt(trim.start, t0) ?? 0;
        trim.end = mergeTrack(trim.end, [kf(t0, from, ease("in-out-cubic")), kf(t1, full)], t0, t1);
      } else {
        const from = valueAt(trim.start, t0) ?? 0;
        trim.start = mergeTrack(trim.start, [kf(t0, from, ease("in-out-cubic")), kf(t1, full)], t0, t1);
      }
      return { ...layer, trim };
    }
    case "spin": {
      centered();
      const r = restRotation();
      set("rotation", [kf(t0, r, ease("in-out-cubic")), kf(t1, round(r + 360 * (req.turns ?? 1)))]);
      break;
    }
    case "pulse": {
      centered();
      const s = restScale();
      const big = scaled(s, 1 + (req.amount ?? 10) / 100);
      const n = req.count ?? 1;
      const kfs: Keyframe<unknown>[] = [];
      for (let i = 0; i < n; i++) {
        kfs.push(kf(at(i / n), s, ease("out-quad")), kf(at((i + 0.4) / n), big, ease("in-out-quad")));
      }
      kfs.push(kf(t1, s));
      set("scale", kfs);
      break;
    }
    case "shake": {
      centered();
      const r = restRotation();
      const a = req.amount ?? 10;
      const n = (req.count ?? 3) * 2;
      const kfs: Keyframe<unknown>[] = [kf(t0, r, ease("in-out-sine"))];
      for (let i = 1; i < n; i++) {
        const swing = a * (1 - i / n) * (i % 2 ? 1 : -1);
        kfs.push(kf(at(i / n), round(r + swing), ease("in-out-sine")));
      }
      kfs.push(kf(t1, r));
      set("rotation", kfs);
      break;
    }
  }
  return { ...layer, transform } as Layer;
}

// ---------- tracks ----------

function kf<T>(t: number, v: T, ease?: Easing): Keyframe<T> {
  return ease === undefined ? { t, v } : { t, v, ease };
}

/**
 * Replace keyframes in [t0, t1] with new ones; keep keyframes outside the window.
 * Where the property was at rest right before or after the window, it stays at rest
 * (hold) instead of drifting toward the new motion.
 */
function mergeTrack<T>(existing: Animatable<T> | undefined, kfs: Keyframe<T>[], t0: number, t1: number): Keyframe<T>[] {
  if (!isKeyframes(existing)) return kfs;
  const before = existing.filter((k) => k.t < t0 - 1e-9);
  const after = existing.filter((k) => k.t > t1 + 1e-9);
  const added = [...kfs];
  const last = before.at(-1);
  if (last && before.length === existing.length && !same(last.v, added[0]!.v)) {
    before[before.length - 1] = { ...last, ease: "hold" };
  }
  if (after.length === existing.length && !same(after[0]!.v, added.at(-1)!.v)) {
    added[added.length - 1] = { ...added.at(-1)!, ease: "hold" };
  }
  return [...before, ...added, ...after];
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * The value a property has while the layer is visible, around time `t`. Values set
 * while opacity is 0 are the far end of an entrance or exit, not where the layer rests.
 */
function visibleValue<T>(value: Animatable<T> | undefined, opacity: Animatable<number> | undefined, t: number): T | undefined {
  if (!isKeyframes(value) || !isKeyframes(opacity)) return valueAt(value, t);
  const i = Math.max(0, value.findLastIndex((k) => k.t <= t + 1e-9));
  const visible = (time: number) => valueAt(opacity, time)! > 0;
  if (visible(value[i]!.t)) return value[i]!.v;
  // An entrance is under way: use where it lands.
  const next = value[i + 1];
  if (next && visible(next.t)) return next.v;
  // The layer left earlier: use where it was when last visible.
  const seen = opacity.findLast((k) => k.t <= t + 1e-9 && k.v > 0) ?? opacity.find((k) => k.v > 0);
  return valueAt(value, seen?.t ?? t);
}

/** `v`, or if it's zero, the nearest keyframe that isn't (the next ones first). */
function nonZero<T extends number | [number, number]>(v: T | undefined, track: Animatable<T> | undefined, t: number): T | undefined {
  const zero = (x: T) => (typeof x === "number" ? x === 0 : x[0] === 0 && x[1] === 0);
  if (v === undefined || !zero(v)) return v;
  if (!isKeyframes(track)) return undefined;
  return (track.find((k) => k.t > t && !zero(k.v)) ?? track.findLast((k) => !zero(k.v)))?.v;
}

/** The value a property settles at by time `t`: the constant, or the last keyframe at or before t. */
function valueAt<T>(value: Animatable<T> | undefined, t: number): T | undefined {
  if (value === undefined) return undefined;
  if (!isKeyframes(value)) return value as T;
  let v = value[0]!.v;
  for (const k of value) if (k.t <= t + 1e-9) v = k.v;
  return v;
}

function scaled(s: number | [number, number], f: number): number | [number, number] {
  return typeof s === "number" ? round(s * f) : [round(s[0] * f), round(s[1] * f)];
}

function offset(p: [number, number], dir: "left" | "right" | "up" | "down", d: number): [number, number] {
  switch (dir) {
    case "left":
      return [round(p[0] - d), p[1]];
    case "right":
      return [round(p[0] + d), p[1]];
    case "up":
      return [p[0], round(p[1] - d)];
    case "down":
      return [p[0], round(p[1] + d)];
  }
}

// ---------- anchor ----------

function defaultOrigin(layer: Layer, t: Transform, scene: Scene): [number, number] {
  const b = layerBounds(layer) ?? childBounds(layer.id, scene, new Set());
  if (b) return boundsCenter(b);
  const a = t.anchor;
  return a && !isKeyframes(a) ? (a as [number, number]) : [0, 0];
}

/** The middle of one side of a layer. */
function sideOf(layer: Layer, t: Transform, scene: Scene, side: "left" | "right" | "up" | "down"): [number, number] {
  const b = layerBounds(layer) ?? childBounds(layer.id, scene, new Set());
  if (!b) return defaultOrigin(layer, t, scene);
  const [x, y] = boundsCenter(b);
  if (side === "left" || side === "right") return [round(side === "left" ? b.x : b.x + b.width), y];
  return [x, round(side === "up" ? b.y : b.y + b.height)];
}

/** Where a layer (or a group's children) rests in the scene. */
export function sceneBounds(layer: Layer, scene: Scene): Bounds | undefined {
  let b = layerBounds(layer) ?? childBounds(layer.id, scene, new Set());
  for (let l: Layer | undefined = layer; b && l; l = scene.layers.find((x) => x.id === l!.parent)) b = boxInParent(l.transform, b);
  return b;
}

function boxInParent(t: Transform | undefined, b: Bounds): Bounds {
  const corners = ([[b.x, b.y], [b.x + b.width, b.y], [b.x, b.y + b.height], [b.x + b.width, b.y + b.height]] as [number, number][]).map((p) => toParent(t, p));
  const x = Math.min(...corners.map((p) => p[0]));
  const y = Math.min(...corners.map((p) => p[1]));
  return { x, y, width: Math.max(...corners.map((p) => p[0])) - x, height: Math.max(...corners.map((p) => p[1])) - y };
}

/** Bounds of a layer's children (recursively), in the layer's own coordinates. */
function childBounds(id: string, scene: Scene, seen: Set<string>): Bounds | undefined {
  if (seen.has(id)) return undefined;
  seen.add(id);
  let all: Bounds | undefined;
  for (const child of scene.layers.filter((l) => l.parent === id)) {
    const own = layerBounds(child) ?? childBounds(child.id, scene, seen);
    if (!own) continue;
    const b = boxInParent(child.transform, own);
    if (!all) all = b;
    else {
      const x = Math.min(all.x, b.x);
      const y = Math.min(all.y, b.y);
      all = { x, y, width: Math.max(all.x + all.width, b.x + b.width) - x, height: Math.max(all.y + all.height, b.y + b.height) - y };
    }
  }
  return all;
}

/** Map a point from a layer's coordinates into its parent's, where the layer rests once it has arrived. */
function toParent(t: Transform | undefined, p: [number, number]): [number, number] {
  const rest = <T>(v: Animatable<T> | undefined, d: T): T => visibleValue(v, t?.opacity, Infinity) ?? d;
  const a = rest(t?.anchor, [0, 0] as [number, number]);
  const pos = rest(t?.position, [0, 0] as [number, number]);
  const s = nonZero(rest<number | [number, number]>(t?.scale, 100), t?.scale, Infinity) ?? 100;
  const [sx, sy] = typeof s === "number" ? [s / 100, s / 100] : [s[0] / 100, s[1] / 100];
  const rad = (rest(t?.rotation, 0) * Math.PI) / 180;
  const dx = (p[0] - a[0]) * sx;
  const dy = (p[1] - a[1]) * sy;
  return [pos[0] + dx * Math.cos(rad) - dy * Math.sin(rad), pos[1] + dx * Math.sin(rad) + dy * Math.cos(rad)];
}

/**
 * Move the anchor to `origin` without moving the layer on screen, so scale and
 * rotation happen around it. Position (and its keyframes) shift to compensate.
 */
function reanchor(t: Transform, origin: [number, number], id: string): void {
  if (isKeyframes(t.anchor)) throw new PresetError(`"${id}" has an animated anchor, which this preset would replace. Remove the anchor keyframes first.`);
  const a = (t.anchor as [number, number] | undefined) ?? [0, 0];
  if (a[0] === origin[0] && a[1] === origin[1]) return;
  if (isKeyframes(t.scale) || isKeyframes(t.rotation)) {
    throw new PresetError(
      `"${id}" already animates scale or rotation around [${a.join(", ")}]. Apply presets that change the anchor first, or set the anchor yourself.`,
    );
  }
  const s = (t.scale as number | [number, number] | undefined) ?? 100;
  const [sx, sy] = typeof s === "number" ? [s / 100, s / 100] : [s[0] / 100, s[1] / 100];
  const rad = (((t.rotation as number | undefined) ?? 0) * Math.PI) / 180;
  const dx = (origin[0] - a[0]) * sx;
  const dy = (origin[1] - a[1]) * sy;
  const shift: [number, number] = [dx * Math.cos(rad) - dy * Math.sin(rad), dx * Math.sin(rad) + dy * Math.cos(rad)];
  const move = (p: [number, number]): [number, number] => [round(p[0] + shift[0]), round(p[1] + shift[1])];
  const pos = t.position ?? ([0, 0] as [number, number]);
  t.position = isKeyframes(pos) ? pos.map((k) => ({ ...k, v: move(k.v) })) : move(pos as [number, number]);
  t.anchor = origin;
}

function round(n: number): number {
  return Math.round(n * 1000) / 1000 || 0;
}
