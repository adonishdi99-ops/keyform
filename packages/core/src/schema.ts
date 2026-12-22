import { z } from "zod";
import { EASINGS } from "./easing.js";
import { HEX_COLOR } from "./color.js";
import { imageProblem } from "./image.js";

/**
 * The Keyform scene format.
 *
 * A thin, readable layer over Lottie: times are in seconds, colors are hex,
 * easings have names, and geometry is SVG path syntax. Everything compiles
 * one-to-one to Lottie.
 *
 * Objects are strict: a misspelled field is an error, never silently dropped.
 */

export const SCENE_VERSION = 1;

// ---------- values ----------

const finite = z.number().refine(Number.isFinite, "must be a finite number");

export const Vec2 = z.tuple([finite, finite]).describe("[x, y]");
export const Color = z.string().regex(HEX_COLOR, "use #rgb, #rrggbb or #rrggbbaa").describe("Hex color, e.g. #22c55e");
export const Percent = finite.min(0).max(100).describe("0-100");
const NonNegative = finite.min(0);
/** [width, height], neither negative. */
const Size = z.tuple([NonNegative, NonNegative]).describe("[width, height]");

const EasingName = z.enum([...(Object.keys(EASINGS) as [keyof typeof EASINGS]), "hold"]);
/** x is progress through time, so it can't leave 0-1 (y can: that's an overshoot). */
const BezierX = finite.min(0).max(1);
const BezierTuple = z.tuple([BezierX, finite, BezierX, finite]).describe("cubic-bezier [x1, y1, x2, y2]. x1 and x2 are 0-1.");
export const EasingSchema = z
  .union([EasingName, BezierTuple])
  .describe('Easing of the segment that starts at this keyframe. A name like "out-back" or a cubic-bezier.');

/** A keyframe: value `v` at time `t` (seconds), eased toward the next keyframe. */
export function keyframe<T extends z.ZodType>(value: T) {
  return z.strictObject({
    t: finite.min(0).describe("Time in seconds"),
    v: value,
    ease: EasingSchema.optional(),
  });
}

/** A value that is either constant, or animated by a list of keyframes. */
export function animatable<T extends z.ZodType>(value: T) {
  return z.union([value, z.array(keyframe(value)).min(1)]);
}

export const AnimNumber = animatable(finite);
export const AnimPercent = animatable(Percent);
export const AnimVec2 = animatable(Vec2);
const AnimLength = animatable(NonNegative);
const AnimSize = animatable(Size);
export const AnimColor = animatable(Color);
/** Scale accepts a single percentage (uniform) or [x, y]. */
export const AnimScale = animatable(z.union([finite, Vec2]));

// ---------- geometry ----------

export const RectShape = z.strictObject({
  type: z.literal("rect"),
  center: AnimVec2,
  size: AnimSize,
  radius: AnimLength.optional(),
});

export const EllipseShape = z.strictObject({
  type: z.literal("ellipse"),
  center: AnimVec2,
  size: AnimSize,
});

export const PathShape = z.strictObject({
  type: z.literal("path"),
  d: z.string().min(1).describe('SVG path data, e.g. "M60 105 L88 132 L142 74"'),
});

export const Shape = z.discriminatedUnion("type", [RectShape, EllipseShape, PathShape]);

// ---------- styling ----------

export const GradientStop = z.strictObject({
  at: Percent.describe("Where along the gradient, 0-100"),
  color: Color,
});

/** Blends colors along a line, or outward from a point. Coordinates are the layer's own. */
export const Gradient = z.strictObject({
  type: z.enum(["linear", "radial"]),
  from: AnimVec2.describe("linear: where the first color starts. radial: the center."),
  to: AnimVec2.describe("linear: where the last color ends. radial: a point on the outer edge."),
  stops: z.array(GradientStop).min(2).describe("At least two, in order"),
});

/** Every fill and stroke has either a `color` or a `gradient` (validateScene checks). */
export const Fill = z.strictObject({
  color: AnimColor.optional(),
  gradient: Gradient.optional().describe("Instead of color"),
  opacity: AnimPercent.optional(),
  rule: z.enum(["nonzero", "evenodd"]).optional(),
});

export const Stroke = z.strictObject({
  color: AnimColor.optional(),
  gradient: Gradient.optional().describe("Instead of color"),
  width: AnimLength,
  opacity: AnimPercent.optional(),
  cap: z.enum(["butt", "round", "square"]).optional(),
  join: z.enum(["miter", "round", "bevel"]).optional(),
  dash: z.array(NonNegative).min(1).max(16).optional().describe("Dash and gap lengths in pixels, repeating, e.g. [12, 8]"),
  dashOffset: AnimNumber.optional().describe("Pixels. Animate it to make dashes march along the path."),
});

/** Draws only part of each path. Animate `end` from 0 to 100 to make a stroke draw itself. */
export const Trim = z.strictObject({
  start: AnimPercent.optional(),
  end: AnimPercent.optional(),
  offset: AnimNumber.optional().describe("Degrees"),
});

// ---------- transform ----------

export const Transform = z
  .strictObject({
    anchor: AnimVec2.optional().describe("Point that rotation and scale happen around. Default [0, 0]."),
    position: AnimVec2.optional().describe("Where the anchor sits. Default [0, 0]."),
    scale: AnimScale.optional().describe("Percent. 100 = normal size."),
    rotation: AnimNumber.optional().describe("Degrees, clockwise"),
    opacity: AnimPercent.optional(),
  })
  .describe("To rotate or scale around point P, set anchor and position both to P.");

// ---------- layers ----------

const LayerBase = {
  id: z
    .string()
    .regex(/^[A-Za-z][\w-]*$/, "letters, digits, - and _, starting with a letter")
    .describe("Unique id"),
  name: z.string().optional(),
  parent: z.string().optional().describe("Id of a layer whose transform this layer inherits"),
  in: finite.min(0).optional().describe("Seconds. When the layer appears. Default 0."),
  out: finite.min(0).optional().describe("Seconds. When the layer disappears. Default: scene end."),
  transform: Transform.optional(),
  hidden: z.boolean().optional(),
};

/** Shows a layer only where another layer is. */
export const Mask = z.strictObject({
  layer: z.string().describe("Id of the shape or image layer to use as the mask. That layer isn't drawn itself."),
  inverted: z.boolean().optional().describe("Show this layer only where the mask is not"),
});

export const ShapeLayer = z.strictObject({
  ...LayerBase,
  type: z.literal("shape"),
  shapes: z.array(Shape).min(1),
  fill: Fill.optional(),
  stroke: Stroke.optional(),
  trim: Trim.optional(),
  mask: Mask.optional(),
});

/** A picture, such as a photo or a logo without an SVG. Its top-left corner is the layer's [0, 0]. */
export const ImageLayer = z.strictObject({
  ...LayerBase,
  type: z.literal("image"),
  src: z
    .string()
    .superRefine((src, ctx) => {
      const problem = imageProblem(src);
      if (problem) ctx.addIssue({ code: "custom", message: problem });
    })
    .describe("A .png or .jpg file, relative to the scene file, or a data:image/png or data:image/jpeg URI"),
  size: z.tuple([finite.positive(), finite.positive()]).describe("[width, height] to draw it at, in pixels"),
  mask: Mask.optional(),
});

/** An invisible layer, used as a parent to move several layers together. */
export const NullLayer = z.strictObject({
  ...LayerBase,
  type: z.literal("null"),
});

export const Layer = z.discriminatedUnion("type", [ShapeLayer, ImageLayer, NullLayer]);

// ---------- scene ----------

export const Scene = z.strictObject({
  keyform: z.literal(SCENE_VERSION),
  name: z.string().optional(),
  size: z.tuple([finite.positive(), finite.positive()]).describe("[width, height] in pixels"),
  fps: finite.positive().max(120).default(60),
  duration: finite.positive().describe("Seconds"),
  background: Color.optional().describe("Preview only. Lottie files are transparent."),
  layers: z.array(Layer).describe("Painted in order: the first layer is at the bottom, the last on top."),
});

export type Vec2 = z.infer<typeof Vec2>;
export type Keyframe<T> = { t: number; v: T; ease?: z.infer<typeof EasingSchema> };
export type Animatable<T> = T | Keyframe<T>[];
export type Shape = z.infer<typeof Shape>;
export type Fill = z.infer<typeof Fill>;
export type Stroke = z.infer<typeof Stroke>;
export type Gradient = z.infer<typeof Gradient>;
export type Mask = z.infer<typeof Mask>;
export type Trim = z.infer<typeof Trim>;
export type Transform = z.infer<typeof Transform>;
export type ShapeLayer = z.infer<typeof ShapeLayer>;
export type ImageLayer = z.infer<typeof ImageLayer>;
export type NullLayer = z.infer<typeof NullLayer>;
export type Layer = z.infer<typeof Layer>;
export type Scene = z.infer<typeof Scene>;
export type SceneInput = z.input<typeof Scene>;
