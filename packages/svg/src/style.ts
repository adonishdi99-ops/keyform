import colorNames from "color-name";
import { fraction, parseColor, type Paint } from "./color.js";
import { diagonal, length, NUMBER, type Viewport } from "./geometry.js";

export type Attrs = Record<string, string>;
export type Node = Record<string, unknown> & { ":@"?: Attrs };
export type Warn = (message: string) => void;
export type ClassRules = Map<string, Record<string, string>>;

/** Presentation attributes that inherit from groups to their children. */
export interface Style {
  /** What `currentColor` means here. */
  color: string;
  fill: Paint;
  stroke: Paint;
  strokeWidth: number;
  dash: number[];
  dashOffset: number;
  fillOpacity: number;
  strokeOpacity: number;
  /** Product of element and group `opacity`. */
  opacity: number;
  fillRule: "nonzero" | "evenodd";
  clipRule: "nonzero" | "evenodd";
  cap: "butt" | "round" | "square";
  join: "miter" | "round" | "bevel";
  display: boolean;
  visible: boolean;
  fontFamily: string[];
  fontSize: number;
  fontWeight: number;
  italic: boolean;
  letterSpacing: number;
  anchor: "start" | "middle" | "end";
  baseline: string;
}

export function initialStyle(color = "#000000"): Style {
  return {
    color,
    fill: { kind: "color", hex: "#000000", alpha: 1 },
    stroke: { kind: "none" },
    strokeWidth: 1,
    dash: [],
    dashOffset: 0,
    fillOpacity: 1,
    strokeOpacity: 1,
    opacity: 1,
    fillRule: "nonzero",
    clipRule: "nonzero",
    cap: "butt",
    join: "miter",
    display: true,
    visible: true,
    fontFamily: [],
    fontSize: 16,
    fontWeight: 400,
    italic: false,
    letterSpacing: 0,
    anchor: "start",
    baseline: "auto",
  };
}

/** Read the class rules of every <style> element. */
export function collectStyles(nodes: Node[], rules: Map<string, Record<string, string>>, warn: (w: string) => void): void {
  for (const node of nodes) {
    if ("style" in node) {
      const css = ((node.style as Node[]) ?? []).map((n) => String(n["#text"] ?? "")).join("").replace(/\/\*[\s\S]*?\*\//g, "");
      for (const [, selectors, body] of css.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
        const decls = parseDeclarations(body!);
        for (const sel of selectors!.split(",").map((s) => s.trim())) {
          const m = /^\.([\w-]+)$/.exec(sel);
          if (m) rules.set(m[1]!, { ...(rules.get(m[1]!) ?? {}), ...decls });
          else if (sel) warn(`CSS selector "${sel}" is not supported (only .class rules)`);
        }
      }
    }
    for (const [key, value] of Object.entries(node)) {
      if (key !== ":@" && key !== "style" && Array.isArray(value)) collectStyles(value as Node[], rules, warn);
    }
  }
}

function parseDeclarations(css: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of css.split(";")) {
    const i = part.indexOf(":");
    if (i > 0) out[part.slice(0, i).trim().toLowerCase()] = part.slice(i + 1).replace(/!\s*important\s*$/i, "").trim();
  }
  return out;
}

/** An element's own properties. Precedence: attributes < class rules < inline style. */
export function propsOf(attrs: Attrs, classes: ClassRules): Record<string, string> {
  const props: Record<string, string> = {};
  for (const [k, v] of Object.entries(attrs)) props[k.toLowerCase()] = v;
  for (const cls of (attrs.class ?? "").split(/\s+/).filter(Boolean)) Object.assign(props, classes.get(cls) ?? {});
  if (attrs.style) Object.assign(props, parseDeclarations(attrs.style));
  return props;
}

const oneOf = <T extends string>(v: string | undefined, allowed: readonly T[], fallback: T): T =>
  allowed.includes(v as T) ? (v as T) : fallback;

export function resolveStyle(parent: Style, props: Record<string, string>, view: Viewport, warn: Warn): Style {
  const s: Style = { ...parent };
  if (props.color !== undefined && props.color !== "inherit") {
    const color = parseColor(props.color, parent.color, colorNames, warn);
    if (color.kind === "color") s.color = color.hex;
  }
  const paint = (v: string | undefined, current: Paint): Paint => {
    if (v === undefined || v === "inherit") return current;
    return parseColor(v, s.color, colorNames, warn);
  };
  s.fill = paint(props.fill, parent.fill);
  s.stroke = paint(props.stroke, parent.stroke);
  if (props["stroke-width"] !== undefined) s.strokeWidth = length(props["stroke-width"], diagonal(view)) ?? parent.strokeWidth;
  if (props["fill-opacity"] !== undefined) s.fillOpacity = fraction(props["fill-opacity"], parent.fillOpacity);
  if (props["stroke-opacity"] !== undefined) s.strokeOpacity = fraction(props["stroke-opacity"], parent.strokeOpacity);
  if (props.opacity !== undefined) s.opacity = parent.opacity * fraction(props.opacity, 1);
  s.fillRule = oneOf(props["fill-rule"], ["nonzero", "evenodd"], parent.fillRule);
  s.clipRule = oneOf(props["clip-rule"], ["nonzero", "evenodd"], parent.clipRule);
  s.cap = oneOf(props["stroke-linecap"], ["butt", "round", "square"], parent.cap);
  s.join = oneOf(props["stroke-linejoin"], ["miter", "round", "bevel"], parent.join);
  if (props["stroke-dasharray"] !== undefined && props["stroke-dasharray"] !== "inherit") {
    const dash = props["stroke-dasharray"].split(/[\s,]+/).flatMap((v) => length(v, diagonal(view)) ?? []);
    // All zeros, or anything negative, means a solid line.
    s.dash = dash.some((n) => n > 0) && dash.every((n) => n >= 0) ? dash : [];
  }
  if (props["stroke-dashoffset"] !== undefined) s.dashOffset = length(props["stroke-dashoffset"], diagonal(view)) ?? parent.dashOffset;
  if (props.display === "none") s.display = false;
  // Unlike display, a child can turn visibility back on.
  if (props.visibility !== undefined && props.visibility !== "inherit") s.visible = props.visibility === "visible";

  if (props["font-family"] !== undefined && props["font-family"] !== "inherit") {
    s.fontFamily = props["font-family"].split(",").map((f) => f.trim().replace(/^["']|["']$/g, "")).filter(Boolean);
  }
  const em = (v: string, of: number) => {
    const m = /^\s*([\d.+-]+)em\s*$/i.exec(v);
    return m ? Number(m[1]) * of : length(v, of);
  };
  if (props["font-size"] !== undefined) s.fontSize = em(props["font-size"], parent.fontSize) ?? parent.fontSize;
  const weight = props["font-weight"];
  if (weight === "bold" || weight === "bolder") s.fontWeight = 700;
  else if (weight === "normal" || weight === "lighter") s.fontWeight = 400;
  else if (weight?.match(NUMBER)) s.fontWeight = Number(weight) || parent.fontWeight;
  if (props["font-style"] !== undefined && props["font-style"] !== "inherit") s.italic = /^(italic|oblique)/.test(props["font-style"]);
  if (props["letter-spacing"] !== undefined) s.letterSpacing = em(props["letter-spacing"], s.fontSize) ?? 0;
  s.anchor = oneOf(props["text-anchor"], ["start", "middle", "end"], parent.anchor);
  if (props["dominant-baseline"] !== undefined) s.baseline = props["dominant-baseline"];

  if (props.filter && props.filter !== "none") warn("filters (such as shadows and blurs) are not supported and were ignored");
  return s;
}

/** The id in `url(#id)` or `#id`. */
export function refId(value: string | undefined): string | undefined {
  return /^\s*(?:url\(\s*["']?)?#([^"')]+)/.exec(value ?? "")?.[1];
}
