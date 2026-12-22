import { XMLParser } from "fast-xml-parser";
import {
  fromDataUri,
  imageInfo,
  imageProblem,
  isEmbedded,
  layerBounds,
  parseScene,
  type Bounds,
  type Layer,
  type Scene,
  type SceneInput,
} from "@keyform/core";
import type { FontSet } from "./fonts.js";
import {
  apply,
  asBox,
  averageScale,
  boxPath,
  contains,
  intersect,
  invert,
  length,
  matrixOf,
  nestedViewport,
  NUMBER,
  pathBounds,
  round,
  shapeToPath,
  toTransform,
  transformPath,
  type Matrix,
  type Viewport,
} from "./geometry.js";
import { hrefOf, opacityField, resolvePaint, withAlpha, type Definition, type PaintContext, type PaintFields } from "./paint.js";
import { collectStyles, initialStyle, propsOf, refId, resolveStyle, type Attrs, type Node, type Style } from "./style.js";
import { outlineText } from "./text.js";

export interface ImportOptions {
  /** Scene width in pixels. Default: the SVG's own width (viewBox). Height keeps the aspect ratio. */
  width?: number;
  /** Scene length in seconds. Default 1. */
  duration?: number;
  fps?: number;
  name?: string;
  /** Color used for `currentColor` where the SVG doesn't set `color` itself. Default #000000. */
  currentColor?: string;
  /** Fonts for turning text into shapes. Without them, text is skipped. In Node, use loadFonts from "@keyform/svg/node". */
  fonts?: FontSet;
}

export interface ImportResult {
  scene: Scene;
  /** Things that could not be imported exactly. */
  warnings: string[];
}

type Draft = Record<string, any> & { id: string; type: string };

/** A clip-path or mask on an element or one of its groups. */
interface Clip {
  def: Definition;
  /** From the element's coordinates to the scene's. */
  transform: string;
  /** On the shape itself, so it moves along with it. Else it stays put in `parent`. */
  own: boolean;
  parent: string | undefined;
}

const SHAPES = new Set(["path", "rect", "circle", "ellipse", "line", "polyline", "polygon"]);
/** Elements that draw nothing where they stand. */
const IGNORED = new Set([
  ...["title", "desc", "metadata", "defs", "style", "script", "#text", "#comment", "?xml"],
  ...["symbol", "linearGradient", "radialGradient", "pattern", "clipPath", "mask", "filter", "marker"],
]);
/** More than this isn't an icon, and <use> can multiply a small file into millions of shapes. */
const MAX_LAYERS = 5000;
const MAX_USE_DEPTH = 16;

/**
 * Convert an SVG document into a Keyform scene with one static layer per shape.
 * Groups with an id become null layers, so they can be animated as a unit.
 * Transforms are baked into the geometry.
 */
export function importSvg(svgText: string, opts: ImportOptions = {}): ImportResult {
  const warnings = new Set<string>();
  const warn = (w: string) => void warnings.add(w);

  let doc: Node[];
  try {
    doc = new XMLParser({
      preserveOrder: true,
      ignoreAttributes: false,
      attributeNamePrefix: "",
      parseAttributeValue: false,
      parseTagValue: false,
      processEntities: true,
      trimValues: false,
    }).parse(svgText) as Node[];
  } catch (e) {
    throw new Error(`Not valid SVG/XML: ${(e as Error).message}`);
  }
  const root = doc.find((n) => "svg" in n);
  if (!root) throw new Error("No <svg> element found");
  const rootAttrs = root[":@"] ?? {};
  const rootNodes = (root.svg as Node[]) ?? [];

  // ----- size -----
  const vb = (rootAttrs.viewBox ?? rootAttrs.viewbox)?.match(NUMBER)?.map(Number);
  let [minX, minY, vbW, vbH] = vb && vb.length === 4 ? vb : [0, 0, NaN, NaN];
  if (!(vbW! > 0 && vbH! > 0)) {
    vbW = length(rootAttrs.width);
    vbH = length(rootAttrs.height);
    minX = 0;
    minY = 0;
  }
  if (!(vbW! > 0 && vbH! > 0)) throw new Error("The SVG has no usable viewBox or width/height");
  const width = opts.width ?? vbW!;
  const k = width / vbW!;
  // Whole pixels: Lottie players expect them. The geometry keeps its exact scale.
  const size: [number, number] = [Math.max(1, Math.round(width)), Math.max(1, Math.round(vbH! * k))];
  const rootTransform = `scale(${k}) translate(${-minX!} ${-minY!})`;

  // ----- definitions -----
  const classes = new Map<string, Record<string, string>>();
  collectStyles(rootNodes, classes, warn);
  const defs = new Map<string, Definition>();
  collectDefinitions(rootNodes, defs);
  const paints: PaintContext = { defs, classes, warn };

  // ----- layers -----
  let layers: Draft[] = [];
  let measuring = false; // inside a mask, where layers are only looked at
  const usedIds = new Set<string>();
  const counters = new Map<string, number>();
  const makeId = (preferred: string | undefined, tag: string): string => {
    if (measuring) return "m";
    let base = sanitizeId(preferred) ?? tag;
    if (!preferred) {
      const n = (counters.get(tag) ?? 0) + 1;
      counters.set(tag, n);
      base = `${tag}-${n}`;
    }
    let id = base;
    for (let i = 2; usedIds.has(id); i++) id = `${base}-${i}`;
    usedIds.add(id);
    return id;
  };
  const push = (layer: Draft) => {
    if (layers.length >= MAX_LAYERS) throw new Error(`The SVG has more than ${MAX_LAYERS} shapes, too many to animate`);
    layers.push(layer);
  };

  interface Place {
    style: Style;
    transform: string;
    view: Viewport;
    parent: string | undefined;
    clips: Clip[];
    /** How many <use> elements we're inside. */
    depth: number;
  }

  const initial = initialStyle(opts.currentColor);

  function walk(nodes: Node[], at: Place): void {
    for (const node of nodes) {
      const tag = tagOf(node);
      if (IGNORED.has(tag)) continue;
      draw(tag, node[":@"] ?? {}, (node[tag] as Node[]) ?? [], at);
    }
  }

  function draw(tag: string, attrs: Attrs, children: Node[], at: Place): void {
    const { view, parent } = at;
    const props = propsOf(attrs, classes);
    const style = resolveStyle(at.style, props, view, warn);
    if (!style.display) return;
    const transform = attrs.transform ? `${at.transform} ${attrs.transform}` : at.transform;
    const isGroup = tag === "g" || tag === "a" || tag === "svg" || tag === "use";
    const clips = [...at.clips];
    for (const key of ["clip-path", "mask"] as const) {
      if (!props[key] || props[key] === "none") continue;
      const def = defs.get(refId(props[key]) ?? "");
      if (def?.tag === (key === "mask" ? "mask" : "clipPath")) clips.push({ def, transform, own: !isGroup, parent });
      else warn(`a ${key} that isn't a <${key === "mask" ? "mask" : "clipPath"}> in the SVG was ignored`);
    }
    const here: Place = { ...at, style, transform, clips };

    if (tag === "svg") {
      const inner = nestedViewport(attrs, view);
      if (inner) walk(children, { ...here, transform: `${transform} ${inner.transform}`, view: inner.view });
    } else if (tag === "g" || tag === "a") {
      walk(children, attrs.id && tag === "g" ? { ...here, parent: group(attrs.id, here) } : here);
    } else if (tag === "use") {
      drawUse(attrs, here);
    } else if (tag === "text") {
      drawText(attrs, children, here);
    } else if (tag === "image") {
      drawImage(attrs, here);
    } else if (SHAPES.has(tag)) {
      drawShape(tag, attrs, here);
    } else {
      warn(`<${tag}> is not supported yet and was skipped`);
    }
  }

  function group(id: string, { parent }: Place): string {
    const groupId = makeId(id, "group");
    push({ id: groupId, type: "null", ...(parent ? { parent } : {}) });
    return groupId;
  }

  function drawShape(tag: string, attrs: Attrs, at: Place): void {
    if (!at.style.visible) return;
    const d = shapeToPath(tag, attrs, at.view);
    if (!d) return;
    // A polyline is a line unless the SVG gives it a fill.
    const isLine = tag === "line" || (tag === "polyline" && at.style.fill === initial.fill);
    if (attrs.pathLength && at.style.dash.length) warn("pathLength was ignored, so dashes may be a different length");
    addPath(d, attrs.id, tag, isLine, at);
  }

  function addPath(d: string, id: string | undefined, tag: string, isLine: boolean, at: Place, name?: string): void {
    const { style, transform, view, parent } = at;
    const path = transformPath(d, transform);
    if (path?.damaged) {
      // Like browsers, keep what comes before the mistake.
      warn(`a <${tag}> has path data that could not be read fully; the part before the mistake was used, if any`);
    }
    if (!path) return;
    const box = pathBounds(d);
    const paint = (p: Style["fill"], alpha: number) => resolvePaint(p, alpha * style.opacity, style.color, box, transform, view, paints);
    const fill = isLine ? undefined : paint(style.fill, style.fillOpacity);
    const stroke = style.strokeWidth > 0 ? paint(style.stroke, style.strokeOpacity) : undefined;
    if (!fill && !stroke) return;

    const layer: Draft = { id: makeId(id, tag), ...(name ? { name } : {}), type: "shape", shapes: [{ type: "path", d: path.d }] };
    if (parent) layer.parent = parent;
    if (fill) layer.fill = { ...fill, ...(style.fillRule === "evenodd" ? { rule: "evenodd" } : {}) };
    if (stroke) {
      const scale = averageScale(matrixOf(transform));
      layer.stroke = {
        ...stroke,
        width: round(style.strokeWidth * scale),
        cap: style.cap,
        join: style.join,
        ...(style.dash.length ? { dash: style.dash.map((n) => round(n * scale)) } : {}),
        ...(style.dash.length && style.dashOffset ? { dashOffset: round(style.dashOffset * scale) } : {}),
      };
    }
    addClipped(layer, box, at);
  }

  function drawText(attrs: Attrs, children: Node[], at: Place): void {
    if (!opts.fonts) {
      warn("text was skipped, because no fonts were given to draw it with");
      return;
    }
    if (!at.style.visible) return;
    const runs = outlineText(attrs, children, at.style, at.view, opts.fonts, classes, warn);
    // One layer for each stretch of text that looks the same.
    const look = (s: Style) => JSON.stringify([s.fill, s.fillOpacity, s.stroke, s.strokeWidth, s.strokeOpacity, s.opacity]);
    for (let i = 0; i < runs.length; ) {
      let end = i + 1;
      while (end < runs.length && look(runs[end]!.style) === look(runs[i]!.style)) end++;
      const same = runs.slice(i, end);
      const text = same.map((r) => r.text).join(" ").trim().slice(0, 60);
      // Letters may overlap, so their outlines never use the even-odd rule.
      addPath(same.map((r) => r.d).join(""), attrs.id, "text", false, { ...at, style: { ...same[0]!.style, fillRule: "nonzero" } }, text);
      i = end;
    }
  }

  function drawImage(attrs: Attrs, at: Place): void {
    if (!at.style.visible) return;
    const src = (hrefOf(attrs) ?? "").replace(/\s+/g, "").replace(/^data:image\/jpg;/i, "data:image/jpeg;");
    if (!isEmbedded(src) || imageProblem(src)) {
      warn("a picture that isn't an embedded PNG or JPEG was skipped");
      return;
    }
    const info = imageInfo(fromDataUri(src));
    if (!info) {
      warn("a damaged picture was skipped");
      return;
    }
    const { view, transform, style, parent } = at;
    const x = length(attrs.x, view.width) ?? 0;
    const y = length(attrs.y, view.height) ?? 0;
    const boxW = length(attrs.width, view.width);
    const boxH = length(attrs.height, view.height);
    let w = boxW ?? (boxH === undefined ? info.width : (boxH * info.width) / info.height);
    let h = boxH ?? (w * info.height) / info.width;
    if (!(w > 0 && h > 0)) return;
    const [left, top] = [x, y];
    const fit = attrs.preserveAspectRatio?.trim() ?? "xMidYMid meet";
    let dx = 0;
    let dy = 0;
    if (!fit.startsWith("none")) {
      if (fit.includes("slice")) warn("a cropped picture (preserveAspectRatio slice) was fitted instead");
      const s = Math.min(w / info.width, h / info.height);
      dx = (w - info.width * s) * alignment(fit, "x");
      dy = (h - info.height * s) * alignment(fit, "Y");
      w = info.width * s;
      h = info.height * s;
    }

    const m = matrixOf(transform);
    const sx = Math.hypot(m[0], m[1]);
    const det = m[0] * m[3] - m[1] * m[2];
    const sy = det / (sx || 1);
    if (!sx || !sy) return;
    if (Math.abs(m[0] * m[2] + m[1] * m[3]) > sx * Math.abs(sy) * 0.02) warn("a skewed picture was straightened");
    const [px, py] = apply(m, [left + dx, top + dy]);
    const rotation = round((Math.atan2(m[1], m[0]) * 180) / Math.PI);
    const layer: Draft = {
      id: makeId(attrs.id, "picture"),
      type: "image",
      src,
      size: [Math.max(0.001, round(w * sx)), Math.max(0.001, round(h * Math.abs(sy)))],
      transform: {
        position: [round(px), round(py)],
        ...(rotation ? { rotation } : {}),
        ...(sy < 0 ? { scale: [100, -100] } : {}),
        ...opacityField(style.opacity),
      },
    };
    if (parent) layer.parent = parent;
    addClipped(layer, { x: left + dx, y: top + dy, width: w, height: h }, at);
  }

  /** <use> draws another element again, somewhere else. */
  function drawUse(attrs: Attrs, at: Place): void {
    const id = refId(hrefOf(attrs));
    const target = id === undefined ? undefined : defs.get(id);
    if (!target) {
      warn("a <use> that points at nothing in the SVG was skipped");
      return;
    }
    if (at.depth >= MAX_USE_DEPTH) {
      warn("a <use> that contains itself was skipped");
      return;
    }
    const x = length(attrs.x, at.view.width) ?? 0;
    const y = length(attrs.y, at.view.height) ?? 0;
    const inside: Place = {
      ...at,
      depth: at.depth + 1,
      transform: x || y ? `${at.transform} translate(${x} ${y})` : at.transform,
      parent: attrs.id ? group(attrs.id, at) : at.parent,
    };
    if (target.tag !== "symbol" && target.tag !== "svg") {
      if (!IGNORED.has(target.tag)) draw(target.tag, target.attrs, target.children, inside);
      return;
    }
    // A symbol is a small SVG of its own. The <use> says how big to draw it.
    const { x: _x, y: _y, ...own } = target.attrs;
    const sized = { ...own, ...(attrs.width ? { width: attrs.width } : {}), ...(attrs.height ? { height: attrs.height } : {}) };
    draw("svg", sized, target.children, inside);
  }

  // ----- masks -----

  /** What a clip-path or mask lets through, in scene coordinates. */
  interface Shown {
    d: string;
    rule: "nonzero" | "evenodd";
    fill?: PaintFields;
    stroke?: Record<string, unknown>;
    /** Set if it's exactly a box that shows everything inside it. */
    box?: Bounds;
  }

  const shared = new Map<string, string>();

  /** Add a layer, cut to the clip paths and masks around it. `box` is its size before the transform. */
  function addClipped(layer: Draft, box: Bounds | undefined, at: Place): void {
    if (measuring || !at.clips.length) return push(layer);
    const matrix: Matrix = layer.type === "image" ? matrixOf(imageTransform(layer)) : [1, 0, 0, 1, 0, 0];
    const covers = sceneBounds(layer, matrix);
    let area: { shown: Shown; clip: Clip } | undefined;
    for (const clip of at.clips) {
      const shown = shownBy(clip, box);
      if (shown === "all") continue;
      if (shown === "nothing") return;
      // Designs often wrap everything in a box the size of the canvas. That cuts nothing.
      if (shown.box && covers && contains(shown.box, covers)) continue;
      if (area?.shown.box && shown.box) {
        const both = intersect(area.shown.box, shown.box);
        if (!both) return;
        area = { shown: { d: boxPath(both), rule: "nonzero", box: both }, clip };
        continue;
      }
      if (area) warn("an element inside several clip paths or masks was only cut to the innermost");
      area = { shown, clip };
    }
    if (!area) return push(layer);

    const { shown, clip } = area;
    const mask = (id: string, parent: string | undefined, d: string): Draft => ({
      id,
      type: "shape",
      shapes: [{ type: "path", d }],
      ...(parent ? { parent } : {}),
      ...(shown.stroke ? { stroke: shown.stroke } : {}),
      ...(shown.fill || !shown.stroke
        ? { fill: { ...(shown.fill ?? { color: "#ffffff" }), ...(shown.rule === "evenodd" ? { rule: "evenodd" } : {}) } }
        : {}),
    });
    if (clip.own) {
      // Parented to the layer it cuts, so the two move together.
      const inverse = invert(matrix);
      const d = inverse && layer.type === "image" ? transformPath(shown.d, toTransform(inverse))?.d : shown.d;
      if (!d) return;
      const id = makeId(clip.def.attrs.id, "mask");
      push(mask(id, layer.id, d));
      layer.mask = { layer: id };
    } else {
      const key = JSON.stringify([clip.def.attrs.id, clip.parent, shown.d]);
      let id = shared.get(key);
      if (!id) {
        id = makeId(clip.def.attrs.id, "mask");
        shared.set(key, id);
        push(mask(id, clip.parent, shown.d));
      }
      layer.mask = { layer: id };
    }
    push(layer);
  }

  function shownBy({ def, transform, own }: Clip, box: Bounds | undefined): Shown | "all" | "nothing" {
    const isMask = def.tag === "mask";
    let inside = def.attrs.transform && !isMask ? `${transform} ${def.attrs.transform}` : transform;
    if (def.attrs[isMask ? "maskContentUnits" : "clipPathUnits"] === "objectBoundingBox") {
      if (!own || !box) {
        warn("a clip path or mask measured by its group's size was ignored");
        return "all";
      }
      inside += ` matrix(${box.width} 0 0 ${box.height} ${box.x} ${box.y})`;
    }

    // Read what's inside as layers of their own, without adding them.
    const outer = { layers, measuring };
    layers = [];
    measuring = true;
    const style = resolveStyle(initial, propsOf(def.attrs, classes), rootView, () => {});
    walk(def.children, { style, transform: inside, view: rootView, parent: undefined, clips: [], depth: MAX_USE_DEPTH - 4 });
    const parts = layers.filter((l) => l.type === "shape");
    if (parts.length < layers.length) warn("pictures inside masks are not supported and were ignored");
    ({ layers, measuring } = outer);
    if (!parts.length) return "nothing";
    const pathOf = (list: Draft[]) => list.flatMap((l) => l.shapes.map((s: { d: string }) => s.d)).join("");

    if (!isMask) {
      // A clip path shows whatever is inside its outlines; colors don't count.
      const d = pathOf(parts);
      const rule = parts.length === 1 && clipRuleOf(def, classes) === "evenodd" ? "evenodd" : "nonzero";
      return { d, rule, box: parts.length === 1 ? asBox(d) : undefined };
    }

    // A mask shows what's bright and hides what's dark. Lottie players on phones only
    // understand see-through and solid, so turn brightness into opacity.
    const byAlpha = propsOf(def.attrs, classes)["mask-type"] === "alpha";
    const brightness = (p: PaintFields | undefined) => p && toOpacity(p, byAlpha);
    const read = parts.map((l) => ({ layer: l, fill: brightness(l.fill), stroke: brightness(l.stroke) }));
    const light = read.filter((r) => isVisible(r.fill) || isVisible(r.stroke));
    if (!light.length) return "nothing";
    const dark = read.filter((r) => !light.includes(r));
    const look = (r: (typeof read)[number]) => JSON.stringify([r.fill, r.stroke]);
    const first = light[0]!;
    if (light.some((r) => look(r) !== look(first))) warn("a mask with several shades was simplified to one");
    if (dark.some((r) => read.indexOf(r) < read.indexOf(first))) dark.length = 0; // painted over
    const fill = isVisible(first.fill) ? first.fill : undefined;
    const d = pathOf([...light, ...dark].map((r) => r.layer));
    const plain = light.length === 1 && !dark.length && fill?.color && fill.opacity === undefined && !first.stroke;
    return {
      d,
      // Dark shapes on top of a light one are holes in it.
      rule: dark.length || first.layer.fill?.rule === "evenodd" ? "evenodd" : "nonzero",
      ...(fill ? { fill } : {}),
      ...(isVisible(first.stroke) ? { stroke: { ...first.layer.stroke, opacity: undefined, ...first.stroke } } : {}),
      box: plain ? asBox(d) : undefined,
    };
  }

  const rootView: Viewport = { width: vbW!, height: vbH! };
  const rootStyle = resolveStyle(initial, propsOf(rootAttrs, classes), rootView, warn);
  if (rootStyle.display) {
    walk(rootNodes, { style: rootStyle, transform: rootTransform, view: rootView, parent: undefined, clips: [], depth: 0 });
  }

  // Drop groups that ended up with no visible children.
  for (let before = -1; before !== layers.length; ) {
    before = layers.length;
    const used = new Set(layers.map((l) => l.parent));
    layers = layers.filter((l) => l.type !== "null" || used.has(l.id));
  }
  if (layers.length === 0) throw new Error("The SVG has no shapes that Keyform can import");

  const input: SceneInput = {
    keyform: 1,
    name: opts.name,
    size,
    fps: opts.fps ?? 60,
    duration: opts.duration ?? 1,
    layers: layers as unknown as SceneInput["layers"],
  };
  return { scene: parseScene(input), warnings: [...warnings] };
}

function tagOf(node: Node): string {
  return Object.keys(node).find((key) => key !== ":@")!;
}

/** Everything with an id, for <use>, gradients, clip paths and masks to refer to. */
function collectDefinitions(nodes: Node[], defs: Map<string, Definition>): void {
  for (const node of nodes) {
    const tag = tagOf(node);
    const children = node[tag];
    if (!Array.isArray(children)) continue;
    const attrs = node[":@"] ?? {};
    if (attrs.id && !defs.has(attrs.id)) defs.set(attrs.id, { tag, node, attrs, children: children as Node[] });
    collectDefinitions(children as Node[], defs);
  }
}

/** The clip-rule of a clip path's only shape. */
function clipRuleOf(def: Definition, classes: PaintContext["classes"]): string | undefined {
  const own = propsOf(def.attrs, classes)["clip-rule"];
  const child = def.children.find((n) => !IGNORED.has(tagOf(n)));
  return (child && propsOf(child[":@"] ?? {}, classes)["clip-rule"]) ?? own;
}

/** xMin, xMid, xMax (or YMin...) as 0, 0.5 or 1. */
function alignment(fit: string, axis: "x" | "Y"): number {
  return { Min: 0, Mid: 0.5, Max: 1 }[new RegExp(`${axis}(Min|Mid|Max)`).exec(fit)?.[1] ?? "Mid"]!;
}

/** Rewrite a paint so what was bright is solid and what was dark is see-through. */
function toOpacity(p: PaintFields, byAlpha: boolean): PaintFields {
  const bright = (hex: string) => {
    const [r, g, b, a = 255] = hex.slice(1).match(/../g)!.map((h) => parseInt(h, 16)) as [number, number, number, number?];
    return (byAlpha ? 1 : (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255) * (a / 255);
  };
  if (p.gradient) {
    const stops = p.gradient.stops.map((s) => ({ at: s.at, color: withAlpha("#ffffff", bright(s.color)) }));
    return { gradient: { ...p.gradient, stops }, ...(p.opacity === undefined ? {} : { opacity: p.opacity }) };
  }
  const alpha = round(bright(p.color!)) * ((p.opacity ?? 100) / 100);
  return { color: "#ffffff", ...opacityField(alpha) };
}

function isVisible(p: PaintFields | undefined): boolean {
  if (!p || p.opacity === 0) return false;
  return !p.gradient || p.gradient.stops.some((s) => !s.color.endsWith("00") || s.color.length === 7);
}

function imageTransform(layer: Draft): string {
  const t = layer.transform as { position: [number, number]; rotation?: number; scale?: [number, number] };
  const [sx, sy] = t.scale ?? [100, 100];
  return `translate(${t.position.join(" ")}) rotate(${t.rotation ?? 0}) scale(${sx / 100} ${sy / 100})`;
}

/** The area a draft layer covers in the scene, strokes included. */
function sceneBounds(layer: Draft, m: Matrix): Bounds | undefined {
  const b = layerBounds(layer as unknown as Layer);
  if (!b) return undefined;
  const pad = layer.stroke ? layer.stroke.width / 2 : 0;
  const corners = [
    [b.x - pad, b.y - pad],
    [b.x + b.width + pad, b.y - pad],
    [b.x - pad, b.y + b.height + pad],
    [b.x + b.width + pad, b.y + b.height + pad],
  ].map((p) => apply(m, p as [number, number]));
  const xs = corners.map((p) => p[0]);
  const ys = corners.map((p) => p[1]);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

function sanitizeId(id: string | undefined): string | undefined {
  if (!id) return undefined;
  let s = id.replace(/[^\w-]+/g, "-").replace(/^-+|-+$/g, "");
  if (!s) return undefined;
  if (!/^[A-Za-z]/.test(s)) s = `l-${s}`;
  return s;
}
