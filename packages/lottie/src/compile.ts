import {
  fromDataUri,
  imageInfo,
  isEmbedded,
  isKeyframes,
  multiplyPercents,
  parseColor,
  parseScene,
  resolveEasing,
  svgPathToBeziers,
  type Animatable,
  type Fill,
  type Gradient,
  type ImageLayer,
  type Layer,
  type Scene,
  type Shape,
  type Stroke,
  type Transform,
  type Trim,
} from "@keyform/core";

/** Lottie JSON. Kept loose on purpose: Lottie has hundreds of optional fields. */
export type LottieJSON = Record<string, unknown> & { layers: Record<string, unknown>[] };

const LOTTIE_VERSION = "5.12.0";

/**
 * Compile a Keyform scene into Lottie JSON.
 * Accepts raw input: it is validated first, and an invalid scene throws.
 */
export function compileToLottie(input: unknown): LottieJSON {
  const scene = parseScene(input);
  const fps = scene.fps;
  const frame = (seconds: number) => Math.round(seconds * fps * 1000) / 1000;
  const indexOf = new Map(scene.layers.map((l, i) => [l.id, i + 1]));

  const assets = new Map<string, Record<string, unknown>>();
  const compile = (layer: Layer, ind: number, asMask = false) => compileLayer(layer, ind, scene, frame, indexOf, assets, asMask);

  const masks = new Set(scene.layers.flatMap((l) => (l.type !== "null" && l.mask ? [l.mask.layer] : [])));
  let nextInd = scene.layers.length;
  const layers = scene.layers.flatMap((layer, i) => {
    // A mask layer isn't drawn, but may still move the layers parented to it.
    if (masks.has(layer.id)) return scene.layers.some((l) => l.parent === layer.id) ? [compile(asNull(layer), i + 1)] : [];
    const [compiled, ...carriers] = unstretch(layer, compile(layer, i + 1), () => ++nextInd);
    if (layer.type === "null" || !layer.mask || compiled!.hd) return [...carriers, compiled!];
    // Lottie wants the mask right above each layer that uses it, so each gets a copy.
    const source = scene.layers.find((l) => l.id === layer.mask!.layer)!;
    const [mask, ...maskCarriers] = unstretch(source, compile(source, ++nextInd, true), () => ++nextInd);
    return [
      ...carriers,
      ...maskCarriers,
      { ...compiled, tt: layer.mask.inverted ? 2 : 1, tp: mask!.ind },
      { ...mask, td: 1 },
    ];
  });

  return {
    v: LOTTIE_VERSION,
    nm: scene.name ?? "Keyform",
    fr: fps,
    ip: 0,
    op: frame(scene.duration),
    // Some players (lottie-android) only read whole numbers here.
    w: Math.max(1, Math.round(scene.size[0])),
    h: Math.max(1, Math.round(scene.size[1])),
    ddd: 0,
    assets: [...assets.values()],
    markers: [],
    meta: { g: "Keyform" },
    // Lottie paints the first layer on top; Keyform paints it at the bottom.
    layers: layers.reverse(),
  };
}

type FrameFn = (seconds: number) => number;

function compileLayer(
  layer: Layer,
  ind: number,
  scene: Scene,
  frame: FrameFn,
  indexOf: Map<string, number>,
  assets: Map<string, Record<string, unknown>>,
  asMask: boolean,
): Record<string, unknown> {
  // A fading group already fades what's behind the mask; fading the mask too would count twice.
  const groups = asMask ? [] : groupsAbove(layer, scene);
  const base: Record<string, unknown> = {
    ddd: 0,
    ind,
    nm: layer.name ?? layer.id,
    sr: 1,
    ks: compileTransform(layer.transform, opacityWithGroups(layer, groups), frame),
    ao: 0,
    ip: frame(layer.in ?? 0),
    op: frame(layer.out ?? scene.duration),
    st: 0,
    bm: 0,
  };
  if (layer.parent) base.parent = indexOf.get(layer.parent);
  if (layer.hidden || groups.some((g) => g.hidden)) base.hd = true;

  if (layer.type === "null") return { ...base, ty: 3 };
  if (layer.type === "image") return { ...base, ty: 2, refId: imageAsset(layer, assets) };

  const items: Record<string, unknown>[] = layer.shapes.flatMap((s) => compileShape(s, frame));
  if (layer.trim) items.push(compileTrim(layer.trim, frame));
  if (layer.stroke) items.push(compileStroke(layer.stroke, frame));
  if (layer.fill) items.push(compileFill(layer.fill, frame));
  items.push(groupTransform());

  return {
    ...base,
    ty: 4,
    shapes: [{ ty: "gr", nm: layer.id, np: items.length - 1, it: items }],
  };
}

function asNull(layer: Layer): Layer {
  const { id, name, parent, in: start, out, transform } = layer;
  return { id, name, parent, in: start, out, transform, type: "null" };
}

/**
 * Some players fit a picture into its box instead of stretching it. So where the box
 * has another shape than the picture, an invisible layer carries the motion and the
 * picture hangs off it, stretched by its own scale. Returns the picture layer first.
 */
function unstretch(layer: Layer, compiled: Record<string, unknown>, newInd: () => number): Record<string, unknown>[] {
  const info = layer.type === "image" ? imageInfo(fromDataUri(layer.src)) : undefined;
  if (layer.type !== "image" || !info) return [compiled];
  const [w, h] = layer.size;
  const natural = (w * info.height) / info.width;
  // Sizes are rounded to whole pixels, which isn't a stretch anyone can see.
  if (Math.abs(natural - h) <= 1) return [compiled];
  const { refId: _refId, hd: _hd, ...carrier } = compiled;
  const { o } = compiled.ks as { o: unknown };
  const still = compileTransform({ scale: [100, round((h / natural) * 100)] }, 100, () => 0);
  return [
    { ...compiled, ind: newInd(), parent: compiled.ind, ks: { ...still, o } },
    { ...carrier, ty: 3 },
  ];
}

/** Add a layer's picture to the file (once, however many layers show it) and return its id. */
function imageAsset(layer: ImageLayer, assets: Map<string, Record<string, unknown>>): string {
  if (!isEmbedded(layer.src)) {
    throw new Error(`The picture "${layer.src}" in layer "${layer.id}" isn't loaded. Embed it first (embedImages).`);
  }
  const [w] = layer.size;
  const info = imageInfo(fromDataUri(layer.src));
  const natural = info ? (w * info.height) / info.width : layer.size[1];
  const h = Math.abs(natural - layer.size[1]) <= 1 ? layer.size[1] : round(natural); // see unstretch
  const key = `${w}x${h} ${layer.src}`;
  let asset = assets.get(key);
  if (!asset) {
    // Players stretch the picture to w x h. lottie-web would crop it instead, without `pr`.
    asset = { id: `image_${assets.size}`, w, h, u: "", p: layer.src, e: 1, pr: "none" };
    assets.set(key, asset);
  }
  return asset.id as string;
}

// ---------- groups ----------

/** The null layers this layer sits in, through any chain of parents. */
function groupsAbove(layer: Layer, scene: Scene): Layer[] {
  const out: Layer[] = [];
  for (let cur: Layer | undefined = layer; cur?.parent; ) {
    const id: string = cur.parent;
    cur = scene.layers.find((l) => l.id === id);
    if (cur?.type === "null") out.push(cur);
  }
  return out;
}

/**
 * Lottie children inherit their parent's movement but not its opacity, so fading a
 * group would do nothing. Fold the groups' opacity into the layers that draw.
 */
function opacityWithGroups(layer: Layer, groups: Layer[]): Animatable<number> {
  const own = layer.transform?.opacity ?? 100;
  if (layer.type === "null") return own;
  const inherited = groups.flatMap((g) => (g.transform?.opacity === undefined ? [] : [g.transform.opacity]));
  return inherited.length ? multiplyPercents([own, ...inherited]) : own;
}

// ---------- properties ----------

/**
 * Turn a constant or keyframed value into a Lottie property.
 * `toArray` maps a Keyform value to Lottie's numeric array form.
 */
function prop<T>(value: Animatable<T>, frame: FrameFn, toArray: (v: T) => number[], scalar = false) {
  const kfs = isKeyframes(value) ? value : null;
  if (!kfs) {
    const arr = toArray(value as T);
    return { a: 0, k: scalar ? arr[0] : arr };
  }
  if (kfs.length === 1) {
    const arr = toArray(kfs[0]!.v);
    return { a: 0, k: scalar ? arr[0] : arr };
  }
  return {
    a: 1,
    k: kfs.map((kf, idx) => {
      const s = toArray(kf.v);
      const out: Record<string, unknown> = { t: frame(kf.t), s };
      if (idx === kfs.length - 1) return out;
      const ease = resolveEasing(kf.ease);
      if (ease === "hold") {
        out.h = 1;
      } else {
        const dims = s.length;
        const fill = (n: number) => Array(dims).fill(n);
        out.o = { x: fill(ease[0]), y: fill(ease[1]) };
        out.i = { x: fill(ease[2]), y: fill(ease[3]) };
      }
      return out;
    }),
  };
}

const num = (v: number) => [v];
const vec3 = (z: number) => (v: [number, number]) => [v[0], v[1], z];
const vec2 = (v: [number, number]) => [v[0], v[1]];
const scale3 = (v: number | [number, number]) => (typeof v === "number" ? [v, v, 100] : [v[0], v[1], 100]);
const color = (v: string) => parseColor(v);

// ---------- transform ----------

function compileTransform(t: Transform | undefined, opacity: Animatable<number>, frame: FrameFn) {
  return {
    a: prop(t?.anchor ?? [0, 0], frame, vec3(0)),
    p: prop(t?.position ?? [0, 0], frame, vec3(0)),
    s: prop(t?.scale ?? [100, 100], frame, scale3),
    r: prop(t?.rotation ?? 0, frame, num, true),
    o: prop(opacity, frame, num, true),
  };
}

function groupTransform() {
  return {
    ty: "tr",
    p: { a: 0, k: [0, 0] },
    a: { a: 0, k: [0, 0] },
    s: { a: 0, k: [100, 100] },
    r: { a: 0, k: 0 },
    o: { a: 0, k: 100 },
    sk: { a: 0, k: 0 },
    sa: { a: 0, k: 0 },
  };
}

// ---------- shapes ----------

function compileShape(shape: Shape, frame: FrameFn): Record<string, unknown>[] {
  switch (shape.type) {
    case "rect":
      return [
        {
          ty: "rc",
          d: 1,
          p: prop(shape.center, frame, vec2),
          s: prop(shape.size, frame, vec2),
          r: prop(shape.radius ?? 0, frame, num, true),
        },
      ];
    case "ellipse":
      return [{ ty: "el", d: 1, p: prop(shape.center, frame, vec2), s: prop(shape.size, frame, vec2) }];
    case "path":
      return svgPathToBeziers(shape.d).map((ks) => ({ ty: "sh", d: 1, ks: { a: 0, k: ks } }));
  }
}

// ---------- styling ----------

/** Lottie ignores color alpha, so the alpha in #rrggbbaa colors is multiplied into the opacity. */
function opacityFor(colorValue: Animatable<string>, opacity: Animatable<number> = 100, frame: FrameFn) {
  const alpha = (hex: string) => Math.round(parseColor(hex)[3] * 1000) / 10;
  const alphas: Animatable<number> = isKeyframes(colorValue)
    ? colorValue.map((k) => ({ ...k, v: alpha(k.v) }))
    : alpha(colorValue as string);
  const opaque = isKeyframes(alphas) ? alphas.every((k) => k.v === 100) : alphas === 100;
  return prop(opaque ? opacity : multiplyPercents([alphas, opacity]), frame, num, true);
}

/** The color or gradient of a fill or stroke. validateScene makes sure it has exactly one. */
function compilePaint(paint: Fill | Stroke, frame: FrameFn): { gradient: boolean; fields: Record<string, unknown> } {
  if (paint.gradient) {
    return { gradient: true, fields: { ...compileGradient(paint.gradient, frame), o: prop(paint.opacity ?? 100, frame, num, true) } };
  }
  return { gradient: false, fields: { c: prop(paint.color!, frame, color), o: opacityFor(paint.color!, paint.opacity, frame) } };
}

/**
 * Lottie lists a gradient's colors as [offset, r, g, b, ...] and, only if some are
 * see-through, its alphas after them as [offset, alpha, ...].
 */
function compileGradient(g: Gradient, frame: FrameFn): Record<string, unknown> {
  const at = (percent: number) => Math.round(percent * 100) / 10000;
  const stops = g.stops.map((s) => ({ at: at(s.at), rgba: parseColor(s.color) }));
  const colors = stops.flatMap((s) => [s.at, ...s.rgba.slice(0, 3)]);
  const alphas = stops.some((s) => s.rgba[3] < 1) ? stops.flatMap((s) => [s.at, s.rgba[3]]) : [];
  return {
    t: g.type === "radial" ? 2 : 1,
    s: prop(g.from, frame, vec2),
    e: prop(g.to, frame, vec2),
    ...(g.type === "radial" ? { h: { a: 0, k: 0 }, a: { a: 0, k: 0 } } : {}),
    g: { p: stops.length, k: { a: 0, k: [...colors, ...alphas] } },
  };
}

function compileFill(fill: Fill, frame: FrameFn) {
  const { gradient, fields } = compilePaint(fill, frame);
  return { ty: gradient ? "gf" : "fl", ...fields, r: fill.rule === "evenodd" ? 2 : 1 };
}

const CAPS = { butt: 1, round: 2, square: 3 } as const;
const JOINS = { miter: 1, round: 2, bevel: 3 } as const;

function compileStroke(stroke: Stroke, frame: FrameFn) {
  const { gradient, fields } = compilePaint(stroke, frame);
  return {
    ty: gradient ? "gs" : "st",
    ...fields,
    w: prop(stroke.width, frame, num, true),
    lc: CAPS[stroke.cap ?? "round"],
    lj: JOINS[stroke.join ?? "round"],
    ml: 4,
    ...(stroke.dash ? { d: compileDash(stroke.dash, stroke.dashOffset, frame) } : {}),
  };
}

function compileDash(dash: number[], offset: Animatable<number> | undefined, frame: FrameFn) {
  // As in SVG, an odd list repeats itself so every dash has a gap.
  const lengths = dash.length % 2 ? [...dash, ...dash] : dash;
  return [
    // Names must differ: lottie-web makes a property of each and fails on duplicates.
    ...lengths.map((v, i) => ({ n: i % 2 ? "g" : "d", nm: `${i % 2 ? "gap" : "dash"}${i >> 1 || ""}`, v: { a: 0, k: v } })),
    { n: "o", nm: "offset", v: prop(offset ?? 0, frame, num, true) },
  ];
}

function compileTrim(trim: Trim, frame: FrameFn) {
  return {
    ty: "tm",
    s: prop(trim.start ?? 0, frame, num, true),
    e: prop(trim.end ?? 100, frame, num, true),
    o: prop(trim.offset ?? 0, frame, num, true),
    m: 1,
  };
}

function round(n: number): number {
  return Math.round(n * 1000) / 1000 || 0;
}
