import { isKeyframes } from "./bounds.js";
import { resolveEasing, type Bezier } from "./easing.js";
import type { Animatable, Keyframe } from "./schema.js";

/** The value of an animated number at time `t` (seconds), with easing applied. */
export function sampleTrack(value: Animatable<number>, t: number): number {
  if (!isKeyframes(value)) return value as number;
  let i = value.length - 1;
  while (i > 0 && value[i]!.t > t) i--;
  const a = value[i]!;
  const b = value[i + 1];
  if (!b || t <= a.t) return a.v;
  const ease = resolveEasing(a.ease);
  if (ease === "hold") return a.v;
  return a.v + (b.v - a.v) * bezierAt(ease, (t - a.t) / (b.t - a.t));
}

/**
 * Multiply percentages (0-100), each constant or animated, into one track.
 * Exact while at most one of them is moving; where several move at once, the
 * product is sampled every `step` seconds.
 */
export function multiplyPercents(values: Animatable<number>[], step = 1 / 60): Animatable<number> {
  const constant = values.reduce<number>((p, v) => (isKeyframes(v) ? p : (p * (v as number)) / 100), 100);
  const tracks = values.filter((v): v is Keyframe<number>[] => isKeyframes(v));
  if (!tracks.length) return round(constant);
  if (tracks.length === 1) return simplify(tracks[0]!.map((k) => ({ ...k, v: round((k.v * constant) / 100) })));

  const product = (t: number) => round(tracks.reduce((p, track) => (p * sampleTrack(track, t)) / 100, constant));
  const times = [...new Set(tracks.flatMap((track) => track.map((k) => k.t)))].sort((a, b) => a - b);
  const out: Keyframe<number>[] = [];
  for (let i = 0; i + 1 < times.length; i++) {
    const from = times[i]!;
    const to = times[i + 1]!;
    // The keyframe each moving track leaves from, if it moves during this span.
    const moving = tracks.flatMap((track) => {
      const k = track.findLastIndex((kf) => kf.t <= from);
      const a = track[k];
      const b = track[k + 1];
      return a && b && a.ease !== "hold" && a.v !== b.v ? [{ a, b }] : [];
    });
    // A held track may jump at `to`; then the value we approach isn't the one we land on.
    const jumps = tracks.some((track) => track.some((k, j) => k.t === to && track[j - 1]?.ease === "hold" && track[j - 1]!.v !== k.v));
    const only = moving.length === 1 ? moving[0]! : undefined;
    if (!moving.length) {
      out.push({ t: from, v: product(from), ease: "hold" });
    } else if (only && !jumps && only.a.t === from && only.b.t === to) {
      out.push({ t: from, v: product(from), ...(only.a.ease ? { ease: only.a.ease } : {}) });
    } else {
      const n = Math.max(1, Math.ceil((to - from) / step - 1e-9));
      for (let s = 0; s < n; s++) {
        const t = from + ((to - from) * s) / n;
        out.push({ t, v: product(t), ease: jumps && s === n - 1 ? "hold" : "linear" });
      }
    }
  }
  const end = times.at(-1)!;
  out.push({ t: end, v: product(end) });
  return simplify(out);
}

/** A track that never changes becomes a constant. */
function simplify(track: Keyframe<number>[]): Animatable<number> {
  return track.every((k) => k.v === track[0]!.v) ? track[0]!.v : track;
}

/** y of a CSS-style cubic-bezier at progress x (0..1). x only ever increases, so bisect. */
function bezierAt([x1, y1, x2, y2]: Bezier, x: number): number {
  const at = (p1: number, p2: number, s: number) => 3 * (1 - s) * (1 - s) * s * p1 + 3 * (1 - s) * s * s * p2 + s * s * s;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (at(x1, x2, mid) < x) lo = mid;
    else hi = mid;
  }
  return at(y1, y2, (lo + hi) / 2);
}

function round(n: number): number {
  return Math.round(n * 1000) / 1000 || 0;
}
