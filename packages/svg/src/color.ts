/** `alpha` is the transparency in the color itself, such as rgba(0, 0, 0, 0.5). */
export type Paint =
  | { kind: "none" }
  | { kind: "color"; hex: string; alpha: number }
  /** A gradient or pattern by id, and what to use if it can't be. */
  | { kind: "ref"; id: string; fallback: Paint };

/**
 * Parse an SVG paint: hex, rgb()/rgba(), hsl()/hsla(), a CSS color name,
 * currentColor, none, or a reference to a gradient or pattern.
 */
export function parseColor(
  value: string,
  currentColor: string,
  names: Record<string, readonly [number, number, number] | number[]>,
  warn: (w: string) => void,
): Paint {
  const v = value.trim().toLowerCase();
  if (v === "none" || v === "transparent") return { kind: "none" };
  if (v === "currentcolor") return opaque(currentColor);

  const url = /^url\(\s*["']?#?([^"')]*)["']?\s*\)\s*(.*)$/is.exec(value.trim());
  if (url) {
    const fallback: Paint = url[2] ? parseColor(url[2], currentColor, names, warn) : { kind: "none" };
    return { kind: "ref", id: url[1]!.trim(), fallback };
  }
  if (/^#[0-9a-f]{3}$|^#[0-9a-f]{6}$/.test(v)) return opaque(expand(v));
  if (/^#[0-9a-f]{4}$|^#[0-9a-f]{8}$/.test(v)) {
    const full = expand(v);
    return { kind: "color", hex: full.slice(0, 7), alpha: parseInt(full.slice(7), 16) / 255 };
  }

  const fn = /^(rgba?|hsla?)\(([^)]*)\)$/.exec(v);
  if (fn) {
    const parts = fn[2]!.split(/[\s,/]+/).filter(Boolean);
    const alpha = parts[3] === undefined ? 1 : fraction(parts[3], 1);
    if (fn[1]!.startsWith("rgb")) {
      const ch = (p: string | undefined) => {
        if (p === undefined) return NaN;
        return p.endsWith("%") ? (Number(p.slice(0, -1)) / 100) * 255 : Number(p);
      };
      const rgb = [ch(parts[0]), ch(parts[1]), ch(parts[2])];
      if (rgb.every(Number.isFinite)) return { kind: "color", hex: toHex(rgb as [number, number, number]), alpha };
    } else {
      const h = hue(parts[0]);
      const s = Number(parts[1]?.replace(/%$/, "")) / 100;
      const l = Number(parts[2]?.replace(/%$/, "")) / 100;
      if ([h, s, l].every(Number.isFinite)) return { kind: "color", hex: toHex(hslToRgb(h, s, l)), alpha };
    }
  }
  const named = Object.hasOwn(names, v) ? names[v] : undefined;
  if (named) return opaque(toHex([named[0]!, named[1]!, named[2]!]));

  warn(`color "${value}" was not understood; using black`);
  return opaque("#000000");
}

/** A number or percentage as 0..1. */
export function fraction(v: string, fallback: number): number {
  const s = v.trim();
  const n = s.endsWith("%") ? Number(s.slice(0, -1)) / 100 : Number(s);
  return s && Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : fallback;
}

function opaque(hex: string): Paint {
  return { kind: "color", hex, alpha: 1 };
}

/** A hue in degrees, 0..360. */
function hue(v: string | undefined): number {
  const m = /^(.*?)(deg|turn|g?rad)?$/.exec(v ?? "")!;
  const perTurn = { deg: 360, turn: 1, rad: 2 * Math.PI, grad: 400 }[m[2] ?? "deg"]!;
  return ((((m[1] ? Number(m[1]) : NaN) / perTurn) % 1) + 1) % 1 * 360;
}

function expand(hex: string): string {
  const h = hex.slice(1);
  return "#" + (h.length <= 4 ? [...h].map((c) => c + c).join("") : h);
}

function toHex([r, g, b]: [number, number, number]): string {
  const c = (n: number) => Math.round(Math.min(255, Math.max(0, n))).toString(16).padStart(2, "0");
  return `#${c(r)}${c(g)}${c(b)}`;
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [f(0) * 255, f(8) * 255, f(4) * 255];
}
