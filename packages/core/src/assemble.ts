import { z } from "zod";
import type { Bounds } from "./bounds.js";
import { applyPreset, PresetError, PRESETS, sceneBounds, type PresetRequest } from "./presets.js";
import type { Layer, Scene } from "./schema.js";

/**
 * Bring a whole drawing in, part by part: the background stays put, the big shapes
 * arrive, then what sits on them, with rows (letters, bars) going one after another.
 * It picks a motion for each part from its size and place.
 */

export const AssembleRequest = z.strictObject({
  layers: z.array(z.string()).min(1).optional().describe("Only these layers. Default: every layer, with groups moving as one."),
  start: z.number().min(0).default(0).describe("Seconds"),
  duration: z.number().positive().optional().describe("Seconds until everything has arrived. Default: 1 to 2.2, depending on how many parts there are."),
});

export type AssembleRequest = z.input<typeof AssembleRequest>;

/** How long to hold the finished picture, at least. */
const HOLD = 1.2;

interface Part {
  id: string;
  box: Bounds;
  area: number;
  level: number;
}
interface Move {
  part: Part;
  wave: number;
  request: Omit<PresetRequest, "layers">;
}

/** Apply it. The scene gets longer if there's no time left to see the result. */
export function assemble(scene: Scene, input: AssembleRequest = {}): Scene {
  const req = AssembleRequest.parse(input);
  const parts = findParts(scene, req.layers);
  if (!parts.length) throw new PresetError("there are no visible layers to bring in");
  const moves = plan(scene, parts);

  // Each wave starts while the one before is still landing.
  const timed: { move: Move; at: number; length: number }[] = [];
  let at = 0;
  for (const wave of [...new Set(moves.map((m) => m.wave))].sort((a, b) => a - b)) {
    const group = moves.filter((m) => m.wave === wave);
    const gap = Math.min(0.07, 0.6 / group.length);
    group.forEach((move, i) => timed.push({ move, at: at + i * gap, length: PRESETS[move.request.preset].duration }));
    at += gap * (group.length - 1) + 0.18;
  }
  const natural = Math.max(...timed.map((t) => t.at + t.length));
  const wanted = req.duration ?? Math.min(2.2, Math.max(1, natural));
  const k = wanted / natural;

  let out: Scene = { ...scene, duration: Math.max(scene.duration, round(req.start + wanted + HOLD)) };
  for (const { move, at, length } of timed) {
    const start = round(req.start + at * k);
    out = applyPreset(out, { ...move.request, layers: move.part.id, start, duration: Math.max(0.05, round(length * k)) });
  }
  return out;
}

/** What moves: single layers, and groups as one. A group around everything is looked into. */
function findParts(scene: Scene, only: string[] | undefined): Part[] {
  const masks = new Set(scene.layers.map((l) => ("mask" in l ? l.mask?.layer : undefined)));
  const visible = (l: Layer) => !masks.has(l.id);
  let units: Layer[];
  if (only) {
    units = only.map((id) => {
      const layer = scene.layers.find((l) => l.id === id);
      if (!layer) throw new PresetError(`no layer "${id}". Layers: ${scene.layers.map((l) => `"${l.id}"`).join(", ")}`);
      return layer;
    });
  } else {
    units = scene.layers.filter((l) => !l.parent && visible(l));
    while (units.length === 1) {
      const inside = scene.layers.filter((l) => l.parent === units[0]!.id && visible(l));
      if (!inside.length || units[0]!.type !== "null") break;
      units = inside;
    }
  }
  const parts: Part[] = [];
  for (const layer of units) {
    const box = sceneBounds(layer, scene);
    if (!box) continue;
    const area = Math.max(box.width, 1) * Math.max(box.height, 1);
    const [cx, cy] = [box.x + box.width / 2, box.y + box.height / 2];
    // Parts that sit on another one come after it.
    const under = parts.filter((p) => !covers(p, scene) && p.area > area * 1.5 && cx > p.box.x && cx < p.box.x + p.box.width && cy > p.box.y && cy < p.box.y + p.box.height);
    parts.push({ id: layer.id, box, area, level: under.length ? 1 + Math.max(...under.map((p) => p.level)) : 0 });
  }
  return parts;
}

const covers = (p: Part, scene: Scene) => p.box.width >= scene.size[0] * 0.95 && p.box.height >= scene.size[1] * 0.95;

function plan(scene: Scene, parts: Part[]): Move[] {
  const [w, h] = scene.size;
  const small = Math.min(w, h);
  const moves: Move[] = [];
  const back = parts.length > 1 && covers(parts[0]!, scene) ? parts[0] : undefined;
  const rest = parts.filter((p) => p !== back);

  for (const level of [...new Set(rest.map((p) => p.level))].sort((a, b) => a - b)) {
    const here = rest.filter((p) => p.level === level);
    const rows = findRows(here);
    const inRow = new Set(rows.flat());
    const wave = level * 3 + 1;
    const singles = here.filter((p) => !inRow.has(p));
    const big = singles.filter((p) => p.area >= w * h * 0.015 && !isLine(p));
    for (const part of big.sort((a, b) => b.area - a.area)) {
      const dx = (part.box.x + part.box.width / 2 - w / 2) / w;
      const dy = (part.box.y + part.box.height / 2 - h / 2) / h;
      const off = Math.max(Math.abs(dx), Math.abs(dy));
      if (level > 0) moves.push({ part, wave, request: { preset: "pop-in" } });
      // Things in the middle grow in place. The others come from their own side.
      else if (off < 0.12) moves.push({ part, wave, request: { preset: "zoom-in" } });
      else {
        const direction = Math.abs(dx) >= Math.abs(dy) ? (dx < 0 ? "left" : "right") : dy < 0 ? "up" : "down";
        moves.push({ part, wave, request: { preset: "slide-in", direction, distance: round(small * 0.12), ease: "out-expo" } });
      }
    }
    for (const row of rows) {
      const bars = row.every((p) => p.box.height > p.box.width * 3);
      const height = Math.max(...row.map((p) => p.box.height));
      for (const part of row) {
        moves.push({ part, wave: wave + 1, request: bars ? { preset: "stretch-in", direction: "down" } : { preset: "slide-in", direction: "down", distance: round(height * 0.6), ease: "out-back" } });
      }
    }
    for (const part of singles.filter((p) => !big.includes(p)).sort((a, b) => a.box.x - b.box.x)) {
      if (isLine(part)) moves.push({ part, wave: wave + 1, request: { preset: "stretch-in", direction: part.box.width > part.box.height ? "left" : "down" } });
      else moves.push({ part, wave: wave + 2, request: { preset: "pop-in" } });
    }
  }
  return moves;
}

const isLine = ({ box }: Part) => Math.max(box.width, box.height) > 10 * Math.min(box.width, box.height);

/** Three or more parts side by side at about the same height, like letters or bars. */
function findRows(parts: Part[]): Part[][] {
  const rows: Part[][] = [];
  for (const p of [...parts].sort((a, b) => a.box.x - b.box.x)) {
    if (isLine(p) && p.box.width > p.box.height) continue;
    const row = rows.find((r) => {
      const last = r.at(-1)!.box;
      const [low, high] = [Math.min(last.height, p.box.height), Math.max(last.height, p.box.height)];
      const shared = Math.min(last.y + last.height, p.box.y + p.box.height) - Math.max(last.y, p.box.y);
      const gap = p.box.x - (last.x + last.width);
      return shared > low * 0.5 && high < low * 3 && gap > -low * 0.4 && gap < high * 1.2;
    });
    if (row) row.push(p);
    else rows.push([p]);
  }
  return rows.filter((r) => r.length >= 3);
}

function round(n: number): number {
  return Math.round(n * 1000) / 1000 || 0;
}
