/**
 * Named easings an agent can use instead of raw bezier handles.
 * Each maps to a CSS-style cubic-bezier [x1, y1, x2, y2].
 * `hold` is special: the value jumps at the next keyframe.
 */
export const EASINGS = {
  linear: [0, 0, 1, 1],
  ease: [0.25, 0.1, 0.25, 1],
  in: [0.42, 0, 1, 1],
  out: [0, 0, 0.58, 1],
  "in-out": [0.42, 0, 0.58, 1],

  "in-sine": [0.12, 0, 0.39, 0],
  "out-sine": [0.61, 1, 0.88, 1],
  "in-out-sine": [0.37, 0, 0.63, 1],

  "in-quad": [0.55, 0.085, 0.68, 0.53],
  "out-quad": [0.25, 0.46, 0.45, 0.94],
  "in-out-quad": [0.455, 0.03, 0.515, 0.955],

  "in-cubic": [0.55, 0.055, 0.675, 0.19],
  "out-cubic": [0.215, 0.61, 0.355, 1],
  "in-out-cubic": [0.645, 0.045, 0.355, 1],

  "in-quart": [0.895, 0.03, 0.685, 0.22],
  "out-quart": [0.165, 0.84, 0.44, 1],
  "in-out-quart": [0.77, 0, 0.175, 1],

  "in-expo": [0.95, 0.05, 0.795, 0.035],
  "out-expo": [0.19, 1, 0.22, 1],
  "in-out-expo": [1, 0, 0, 1],

  /** Pulls back before moving. */
  "in-back": [0.6, -0.28, 0.735, 0.045],
  /** Overshoots the target, then settles. */
  "out-back": [0.175, 0.885, 0.32, 1.275],
  "in-out-back": [0.68, -0.55, 0.265, 1.55],
} as const satisfies Record<string, readonly [number, number, number, number]>;

export type EasingName = keyof typeof EASINGS | "hold";
export type Bezier = readonly [number, number, number, number];
export type Easing = EasingName | Bezier;

export const EASING_NAMES = [...Object.keys(EASINGS), "hold"] as EasingName[];

export const DEFAULT_EASING: EasingName = "in-out";

/** Resolve an easing to a bezier, or "hold". */
export function resolveEasing(easing: Easing | undefined): Bezier | "hold" {
  const e = easing ?? DEFAULT_EASING;
  if (e === "hold") return "hold";
  if (typeof e === "string") return EASINGS[e];
  return e;
}
