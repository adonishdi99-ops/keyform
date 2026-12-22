/** Hex color: #rgb, #rgba, #rrggbb or #rrggbbaa. */
export const HEX_COLOR = /^#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

/** Parse a hex color into [r, g, b, a] with each channel in 0..1. */
export function parseColor(hex: string): [number, number, number, number] {
  if (!HEX_COLOR.test(hex)) throw new Error(`Invalid color "${hex}". Use #rgb, #rrggbb or #rrggbbaa.`);
  let h = hex.slice(1);
  if (h.length <= 4) h = [...h].map((c) => c + c).join("");
  if (h.length === 6) h += "ff";
  const ch = (i: number) => round(parseInt(h.slice(i, i + 2), 16) / 255);
  return [ch(0), ch(2), ch(4), ch(6)];
}

function round(n: number): number {
  return Math.round(n * 10000) / 10000;
}
