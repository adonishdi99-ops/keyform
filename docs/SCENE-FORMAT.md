# Keyform scene format (v1)

A Keyform scene is a JSON file (`*.keyform.json`) that compiles one-to-one to Lottie. It is designed for agents to read and edit:

- **Times are in seconds**, not frames.
- **Colors are hex** (`#22c55e`, `#22c55e80`).
- **Easings have names** (`out-back`, `in-out-cubic`) or are cubic-beziers.
- **Geometry is SVG path data** (`"M62 102 L88 128 L140 76"`).
- **Layers paint in order:** the first layer is at the bottom, the last on top (like SVG).

See [`examples/checkmark.keyform.json`](../examples/checkmark.keyform.json) for a complete scene.

## Scene

```json
{
  "keyform": 1,
  "name": "Success checkmark",
  "size": [200, 200],
  "fps": 60,
  "duration": 1.2,
  "layers": []
}
```

| Field | Meaning |
|---|---|
| `keyform` | Format version. Always `1` for now. |
| `size` | `[width, height]` in pixels |
| `fps` | Frames per second. Default `60`. |
| `duration` | Length in seconds |
| `background` | Preview only. Lottie files are transparent. |
| `layers` | Bottom to top |

## Animated values

Any value marked *animatable* is either a constant or a list of keyframes:

```json
"rotation": 45
```

```json
"rotation": [
  { "t": 0,   "v": 0,   "ease": "out-back" },
  { "t": 0.5, "v": 360 }
]
```

- `t` is the time in seconds, `v` is the value.
- `ease` shapes the motion **from this keyframe to the next**. The default is `in-out`. The last keyframe's `ease` is ignored.
- `"hold"` keeps the value until the next keyframe, then jumps.

### Easings

`linear`, `ease`, `in`, `out`, `in-out`, plus `in-`, `out-` and `in-out-` versions of `sine`, `quad`, `cubic`, `quart`, `expo` and `back`, and `hold`.

- `out-back` overshoots, then settles. Good for things popping in.
- `in-back` pulls back before moving. Good for things leaving.
- Or give a cubic-bezier: `[0.34, 1.56, 0.64, 1]`. The first and third numbers are 0–1; the others can go outside that to overshoot.

## Layers

All layers share these fields:

| Field | Meaning |
|---|---|
| `id` | Unique. Letters, digits, `-`, `_`. |
| `type` | `shape`, `image` or `null` |
| `parent` | Id of a layer whose transform this one inherits |
| `in`, `out` | Seconds when the layer appears and disappears |
| `transform` | See below |
| `hidden` | Exclude from rendering |

### Shape layers

```json
{
  "id": "check",
  "type": "shape",
  "shapes": [{ "type": "path", "d": "M62 102 L88 128 L140 76" }],
  "stroke": { "color": "#ffffff", "width": 14, "cap": "round" },
  "trim": { "end": [{ "t": 0.3, "v": 0 }, { "t": 0.8, "v": 100 }] }
}
```

A shape layer has one look (`fill`, `stroke`, `trim`) applied to all of its `shapes`. Use more layers for more colors, and a `null` parent to move them together.

**Shapes** (coordinates are in scene pixels):

| Type | Fields |
|---|---|
| `rect` | `center`, `size`, `radius` (all animatable) |
| `ellipse` | `center`, `size` (animatable) |
| `path` | `d`: SVG path data. All commands, including arcs. |

**Fill:** `color` or `gradient`, `opacity` (0–100), `rule` (`nonzero` or `evenodd`).

**Stroke:** `color` or `gradient`, `width`, `opacity`, `cap` (`butt`, `round`, `square`; default `round`), `join` (`miter`, `round`, `bevel`; default `round`).

**Trim:** `start`, `end` (0–100) and `offset` (degrees). Animate `end` from 0 to 100 to make a stroke draw itself.

**Gradient:** in place of `color`, on a fill or a stroke. `from` and `to` are animatable points in scene pixels; for `radial`, `from` is the center and `to` is on the edge.

```json
"fill": {
  "gradient": {
    "type": "linear",
    "from": [20, 20], "to": [100, 100],
    "stops": [{ "at": 0, "color": "#6366f1" }, { "at": 100, "color": "#ec4899" }]
  }
}
```

**Dashes:** `dash` on a stroke is a list of lengths: dash, gap, dash, gap... `[12, 8]` repeats. Animate `dashOffset` to make them march.

Alpha in a color (`#00000080`) is multiplied into the opacity, because Lottie ignores color alpha. This works for animated colors too.

### Image layers

```json
{ "id": "photo", "type": "image", "src": "photo.jpg", "size": [320, 240] }
```

| Field | Meaning |
|---|---|
| `src` | A `.png` or `.jpg` file, relative to the scene file. Or the picture itself, as a `data:image/png;base64,...` or `data:image/jpeg;base64,...` URI. |
| `size` | `[width, height]` to draw it at, in scene pixels. Not animatable: animate `scale` instead. |

The picture's top left corner is at the layer's `[0, 0]`, so `position` moves it. Presets find its center by themselves. `import_image` sets all of this up for photos ([designs are split into parts](PICTURES.md)), turns phone photos upright, and leaves some empty space around the picture so `pop-in`, `pulse` and `shake` aren't cut off (`margin: 0` fills the frame). A `spin` needs more space: make the scene as wide and tall as the picture's diagonal. Exported files have the pictures inside them, so keep pictures no bigger than they're shown.

### Masks

`mask` on a shape or image layer shows it only where another layer is solid:

```json
{ "id": "hole", "type": "shape", "shapes": [{ "type": "ellipse", "center": [160, 120], "size": [200, 200] }], "fill": { "color": "#ffffff" } },
{ "id": "photo", "type": "image", "src": "photo.jpg", "size": [320, 240], "mask": { "layer": "hole" } }
```

- The mask layer isn't drawn itself. Its color doesn't matter, but its opacity does: a gradient that fades to see-through (`#ffffff00`) fades the picture.
- It can be animated, and several layers can use the same one.
- `"inverted": true` hides where the mask is solid instead.
- To make the mask move along with the layer, give it that layer as its `parent`.

### Null layers

Invisible. Use them as parents to group and move other layers.

A null layer's `opacity` and `hidden` also apply to everything inside it, so you can fade a group as a whole. (Other parents only pass on position, scale and rotation, as in Lottie.) Keyform folds the group's opacity into its layers on export.

## Transform

| Field | Default | Meaning |
|---|---|---|
| `anchor` | `[0, 0]` | The point rotation and scale happen around |
| `position` | `[0, 0]` | Where the anchor sits |
| `scale` | `100` | Percent. A number, or `[x, y]`. |
| `rotation` | `0` | Degrees, clockwise |
| `opacity` | `100` | 0–100 |

**To rotate or scale around a point P, set `anchor` and `position` both to P.** For example, to scale a circle centered at `[100, 100]` from its center:

```json
"transform": { "anchor": [100, 100], "position": [100, 100], "scale": [{ "t": 0, "v": 0 }, { "t": 0.4, "v": 100 }] }
```

## Validation

`validateScene()` returns every problem with a path an agent can use to fix it:

```
layers[1].trim.end[1].t: keyframe times must increase (previous is 0.8s)
layers[0].parent: no layer with id "grup"
layers[0].transform.rotate: unknown field; check the spelling, or remove it
layers[2].shapes[0].d: Path "M5 5" draws nothing
```

Misspelled fields are errors, never silently ignored. Percentages must be 0–100, and sizes and stroke widths can't be negative.

## Not yet supported

Text layers, path morphing, repeaters and effects. For text, import an SVG that has it: its letters become shapes. Expressions are left out on purpose, because phones don't run them.
