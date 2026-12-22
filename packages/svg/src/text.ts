import type { Font } from "opentype.js";
import type { FontSet } from "./fonts.js";
import { length, NUMBER, type Viewport } from "./geometry.js";
import { propsOf, resolveStyle, type Attrs, type ClassRules, type Node, type Style, type Warn } from "./style.js";

/** Some text in one style, as an outline. */
export interface TextRun {
  text: string;
  style: Style;
  d: string;
}

interface Piece {
  text: string;
  style: Style;
  /** Where this piece starts, if the SVG says. */
  x?: number;
  y?: number;
  dx: number;
  dy: number;
}

/** Lay out a <text> element and turn its letters into path data. */
export function outlineText(
  attrs: Attrs,
  children: Node[],
  style: Style,
  view: Viewport,
  fonts: FontSet,
  classes: ClassRules,
  warn: Warn,
): TextRun[] {
  const pieces: Piece[] = [];
  collect(attrs, children, style);
  if (!pieces.length) return [];
  pieces[0]!.text = pieces[0]!.text.replace(/^ /, "");
  pieces.at(-1)!.text = pieces.at(-1)!.text.replace(/ $/, "");

  const runs: TextRun[] = [];
  let penX = 0;
  let penY = 0;
  for (let i = 0; i < pieces.length; ) {
    // A line runs from one given x or y to the next. text-anchor aligns the whole line.
    let end = i + 1;
    while (end < pieces.length && pieces[end]!.x === undefined && pieces[end]!.y === undefined) end++;
    const line = pieces.slice(i, end).map((p) => ({ ...p, ...shape(p.text, p.style) }));
    const width = line.reduce((w, p) => w + p.dx + p.width, 0);
    const { anchor } = line[0]!.style;
    penX = (line[0]!.x ?? penX) - (anchor === "middle" ? width / 2 : anchor === "end" ? width : 0);
    penY = line[0]!.y ?? penY;
    for (const p of line) {
      penX += p.dx;
      penY += p.dy;
      const d = p.draw(penX, penY);
      penX += p.width;
      if (d) runs.push({ text: p.text.trim(), style: p.style, d });
    }
    i = end;
  }
  return runs;

  function collect(a: Attrs, nodes: Node[], s: Style): void {
    const list = (k: string, whole: number) => (a[k]?.split(/[\s,]+/).filter(Boolean) ?? []).map((v) => length(v, whole) ?? 0);
    const xs = list("x", view.width);
    const ys = list("y", view.height);
    const dxs = list("dx", view.width);
    const dys = list("dy", view.height);
    if (a.rotate?.match(NUMBER)?.some((n) => Number(n))) warn("letters turned one by one (rotate) were left upright");
    let index = 0; // characters so far, for lists with one position per letter
    const perLetter = Math.max(xs.length, ys.length, dxs.length, dys.length) > 1;
    for (const node of nodes) {
      if ("#text" in node) {
        let text = String(node["#text"]).replace(/\s+/g, " ");
        if (!pieces.length || pieces.at(-1)!.text.endsWith(" ")) text = text.replace(/^ /, "");
        if (!text) continue;
        for (const part of perLetter ? [...text] : [text]) {
          pieces.push({ text: part, style: s, x: xs[index], y: ys[index], dx: dxs[index] ?? 0, dy: dys[index] ?? 0 });
          index += perLetter ? 1 : Infinity;
        }
      } else if ("tspan" in node || "a" in node) {
        const inner = node[":@"] ?? {};
        const style = resolveStyle(s, propsOf(inner, classes), view, warn);
        // A tspan without its own position takes the text's, if nothing was drawn there yet.
        const start = index === 0 ? { x: a.x, y: a.y, dx: a.dx, dy: a.dy } : {};
        const merged = Object.fromEntries(Object.entries({ ...start, ...inner }).filter(([, v]) => v !== undefined)) as Attrs;
        const before = pieces.length;
        if (style.display && style.visible) collect(merged, ("tspan" in node ? node.tspan : node.a) as Node[], style);
        if (pieces.length > before) index = Infinity;
      } else if ("textPath" in node) {
        warn("text along a path is not supported and was skipped");
      }
    }
  }

  function shape(text: string, s: Style): { width: number; draw: (x: number, y: number) => string } {
    const picked = fonts.pick(s.fontFamily, s.fontWeight, s.italic);
    if (!picked) return { width: 0, draw: () => "" };
    if (!picked.exact && s.fontFamily.length && !s.fontFamily.every((f) => GENERIC.has(f.toLowerCase()))) {
      warn(`text in "${s.fontFamily[0]}" was drawn in ${picked.family}, because that font isn't available`);
    }
    // Split where the font changes, or everywhere if letters are spaced out.
    const parts: { text: string; font: Font }[] = [];
    for (const char of text) {
      const font = picked.faces.find((f) => f.charToGlyphIndex(char) > 0);
      if (!font) {
        warn(`the character "${char}" isn't in any available font and was skipped`);
        continue;
      }
      const last = parts.at(-1);
      if (last && last.font === font && !s.letterSpacing) last.text += char;
      else parts.push({ text: char, font });
    }
    const measured = parts.map((p) => ({ ...p, width: p.font.getAdvanceWidth(p.text, s.fontSize) + s.letterSpacing }));
    const shift = baselineShift(picked.faces[0]!, s);
    return {
      width: measured.reduce((w, p) => w + p.width, 0),
      draw: (x, y) => {
        let d = "";
        for (const p of measured) {
          d += p.font.getPath(p.text, x, y + shift, s.fontSize).toPathData(3);
          x += p.width;
        }
        return d;
      },
    };
  }
}

const GENERIC = new Set(["sans-serif", "serif", "monospace", "system-ui", "ui-sans-serif", "cursive", "fantasy", "inherit"]);

/** How far below its usual spot text sits, for dominant-baseline. */
function baselineShift(font: Font, s: Style): number {
  const k = s.fontSize / font.unitsPerEm;
  switch (s.baseline) {
    case "middle":
      return ((font.tables.os2?.sxHeight ?? font.unitsPerEm / 2) / 2) * k;
    case "central":
      return ((font.ascender + font.descender) / 2) * k;
    case "hanging":
    case "text-before-edge":
    case "text-top":
      return font.ascender * k;
    default:
      return 0;
  }
}
