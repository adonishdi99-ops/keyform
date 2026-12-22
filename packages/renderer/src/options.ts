import { HEX_COLOR } from "@keyform/core";
import type { LottieJSON } from "@keyform/lottie";
import type { ContactSheetOptions } from "./types.js";

/** Check a background, so both renderers accept the same values and say the same thing. */
export function parseBackground(background = "checker"): string {
  if (background === "transparent") return "none";
  if (background === "checker" || background === "none" || HEX_COLOR.test(background)) return background;
  throw new Error(`Background "${background}" must be checker, none, or a hex color like #ffffff`);
}

/**
 * The times (seconds) a contact sheet shows: evenly spread, including both ends.
 * The last one sits one frame before the end, because a Lottie's final
 * frame (op) is outside the animation. Same rule as the native renderer.
 */
export function sheetTimes(lottie: LottieJSON, opts: ContactSheetOptions): number[] {
  const fps = lottie.fr as number;
  const duration = ((lottie.op as number) - (lottie.ip as number)) / fps;
  const clamp = (n: number, min: number) => Math.min(Math.max(n, min), duration);
  const count = Math.max(1, opts.count ?? 8);
  const from = clamp(opts.from ?? 0, 0);
  const to = clamp(opts.to ?? duration, from);
  const last = Math.max(from, to - 1 / fps);
  return Array.from({ length: count }, (_, i) => (count === 1 ? from : from + ((last - from) * i) / (count - 1)));
}
