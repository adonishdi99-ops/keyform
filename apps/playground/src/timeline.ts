import type { Layer, Scene, SceneOp } from "@keyform/core";

/** One row per layer: when it moves, with a dot for every keyframe. Drag a bar to change when. */

const esc = (s: unknown) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const round = (n: number) => Math.round(n * 1000) / 1000;

type Key = { t: number; v: unknown };
const isTrack = (v: unknown): v is Key[] => Array.isArray(v) && v.length > 0 && v.every((k) => k && typeof k === "object" && "t" in k && "v" in k);

/** Copy a layer (or part of one) with `change` applied to every list of keyframes in it. */
function mapTracks(value: unknown, change: (track: Key[]) => Key[]): unknown {
  if (isTrack(value)) return change(value);
  if (Array.isArray(value)) return value.map((v) => mapTracks(v, change));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, mapTracks(v, change)]));
  return value;
}

/** The times of all of a layer's keyframes, in order. */
export function keyTimes(layer: Layer): number[] {
  const times = new Set<number>();
  mapTracks(layer, (track) => {
    // A single keyframe is just a value: nothing moves.
    if (track.length > 1) for (const k of track) times.add(round(k.t));
    return track;
  });
  return [...times].sort((a, b) => a - b);
}

/** The edit that makes everything a layer does happen `by` seconds later (or earlier). */
export function retime(layer: Layer, by: number): SceneOp {
  const set: Record<string, unknown> = {};
  for (const key of ["transform", "shapes", "fill", "stroke", "trim"] as const) {
    const part = (layer as Record<string, unknown>)[key];
    if (part) set[key] = mapTracks(part, (track) => (track.length > 1 ? track.map((k) => ({ ...k, t: Math.max(0, round(k.t + by)) })) : track));
  }
  return { op: "update_layer", id: layer.id, set } as SceneOp;
}

/** A layer's own color, to recognize it by. */
function colorOf(layer: Layer): string | null {
  if (layer.type !== "shape") return null;
  for (const paint of [layer.fill, layer.stroke]) {
    if (!paint) continue;
    if (paint.gradient) return paint.gradient.stops[0]!.color;
    const c = paint.color;
    if (typeof c === "string") return c;
    if (Array.isArray(c)) return c.at(-1)!.v;
  }
  return null;
}

export interface TimelineHooks {
  select: (id: string) => void;
  hover: (id: string | null) => void;
  seek: (seconds: number) => void;
  retime: (id: string, by: number) => void;
}

export class Timeline {
  private scene!: Scene;
  private drag: { id: string; bar: HTMLElement; x: number; width: number; from: number; to: number; by: number; moved: boolean } | null = null;

  constructor(
    private rows: HTMLElement,
    private ticks: HTMLElement,
    private hooks: TimelineHooks,
  ) {
    rows.addEventListener("click", (e) => {
      const name = (e.target as HTMLElement).closest<HTMLElement>(".row-name");
      if (name) hooks.select(name.dataset.layer!);
    });
    rows.addEventListener("pointerover", (e) => hooks.hover((e.target as HTMLElement).closest<HTMLElement>(".row")?.dataset.row ?? null));
    rows.addEventListener("pointerleave", () => hooks.hover(null));
    rows.addEventListener("focusin", (e) => hooks.hover((e.target as HTMLElement).closest<HTMLElement>(".row")?.dataset.row ?? null));
    rows.addEventListener("focusout", () => hooks.hover(null));
    rows.addEventListener("pointerdown", (e) => this.press(e));
    rows.addEventListener("pointermove", (e) => this.move(e));
    rows.addEventListener("pointerup", () => this.release(true));
    rows.addEventListener("pointercancel", () => this.release(false));
    rows.addEventListener("keydown", (e) => this.nudge(e));
    new ResizeObserver(() => this.scene && this.renderTicks()).observe(ticks);
  }

  render(scene: Scene, selected: string[]) {
    this.scene = scene;
    const share = (t: number) => `${round((Math.min(t, scene.duration) / scene.duration) * 100)}%`;
    // The top layer comes first, as in the picture.
    this.rows.innerHTML = [...scene.layers]
      .reverse()
      .map((l) => {
        const times = keyTimes(l);
        const color = colorOf(l);
        const [from, to] = [times[0] ?? 0, times.at(-1) ?? 0];
        const swatch =
          l.type === "image" ? `<i class="swatch picture" style="background-image:url('${esc(l.src)}')"></i>` : l.type === "null" ? `<i class="swatch group"></i>` : `<i class="swatch"></i>`;
        const keys = times.map((t) => `<i class="key" style="left:${to > from ? round(((t - from) / (to - from)) * 100) : 0}%"></i>`).join("");
        const bar = times.length
          ? `<div class="bar" tabindex="0" role="slider" aria-label="When ${esc(l.id)} moves" aria-valuemin="0" aria-valuemax="${scene.duration}" aria-valuenow="${from}" aria-valuetext="from ${from} to ${to} seconds" data-bar="${esc(l.id)}" data-tip="${from.toFixed(2)} – ${to.toFixed(2)}s" style="left:${share(from)};width:calc(${share(to)} - ${share(from)})">${keys}</div>`
          : "";
        const on = selected.includes(l.id);
        return `<div class="row${on ? " on" : ""}" data-row="${esc(l.id)}" style="${color ? `--c:${esc(color.slice(0, 7))}` : ""}">
          <button type="button" class="row-name" data-layer="${esc(l.id)}" aria-pressed="${on}" title="${esc(l.id)}">${swatch}<span>${esc(l.name ?? l.id)}</span></button>
          <div class="lane">${bar}</div>
        </div>`;
      })
      .join("");
    this.renderTicks();
  }

  private renderTicks() {
    const { duration } = this.scene;
    const room = Math.max(1, this.ticks.clientWidth / 58);
    const step = [0.1, 0.2, 0.5, 1, 2, 5, 10, 30, 60].find((s) => duration / s <= room) ?? duration;
    const out: string[] = [];
    for (let i = 0; i * step <= duration + 1e-6; i++) {
      const t = round(i * step);
      // Leave out a label the edge would cut off.
      const label = i > 0 && (1 - t / duration) * this.ticks.clientWidth < 34 ? "" : `${t}s`;
      out.push(`<i style="left:${(t / duration) * 100}%">${label}</i>`);
    }
    this.ticks.innerHTML = out.join("");
  }

  private press(e: PointerEvent) {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement;
    const lane = target.closest<HTMLElement>(".lane");
    if (!lane) return;
    const bar = target.closest<HTMLElement>(".bar");
    const box = lane.getBoundingClientRect();
    if (!bar) {
      this.hooks.seek(Math.max(0, Math.min(1, (e.clientX - box.left) / box.width)) * this.scene.duration);
      return;
    }
    const id = bar.dataset.bar!;
    const times = keyTimes(this.scene.layers.find((l) => l.id === id)!);
    this.drag = { id, bar, x: e.clientX, width: box.width, from: times[0]!, to: times.at(-1)!, by: 0, moved: false };
    bar.setPointerCapture(e.pointerId);
  }

  private move(e: PointerEvent) {
    const d = this.drag;
    if (!d) return;
    if (!d.moved && Math.abs(e.clientX - d.x) < 4) return;
    d.moved = true;
    const by = Math.round((((e.clientX - d.x) / d.width) * this.scene.duration) / 0.01) * 0.01;
    d.by = this.clamp(by, d.from, d.to);
    d.bar.classList.add("dragging");
    d.bar.style.transform = `translateX(${(d.by / this.scene.duration) * d.width}px)`;
    d.bar.dataset.tip = `${(d.from + d.by).toFixed(2)} – ${(d.to + d.by).toFixed(2)}s`;
  }

  private release(keep: boolean) {
    const d = this.drag;
    this.drag = null;
    if (!d) return;
    if (!d.moved) {
      if (keep) this.hooks.select(d.id);
      return;
    }
    d.bar.classList.remove("dragging");
    d.bar.style.transform = "";
    if (keep && d.by) this.hooks.retime(d.id, round(d.by));
  }

  private nudge(e: KeyboardEvent) {
    const bar = (e.target as HTMLElement).closest<HTMLElement>(".bar");
    const way = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (!bar || !way) return;
    e.preventDefault();
    e.stopPropagation();
    const id = bar.dataset.bar!;
    const times = keyTimes(this.scene.layers.find((l) => l.id === id)!);
    const by = this.clamp(way * (e.shiftKey ? 0.2 : 0.05), times[0]!, times.at(-1)!);
    if (Math.abs(by) < 0.001) return;
    this.hooks.retime(id, round(by));
    this.rows.querySelector<HTMLElement>(`.bar[data-bar="${CSS.escape(id)}"]`)?.focus();
  }

  /** Keep the first keyframe after the start, and the last one before the end. */
  private clamp(by: number, from: number, to: number) {
    return Math.max(-from, Math.min(Math.max(0, this.scene.duration - to), by));
  }
}
