# SVG import

Turn an SVG logo, icon or illustration into a Keyform scene, then animate it with [presets](PRESETS.md).

```ts
import { importSvg } from "@keyform/svg";
const { scene, warnings } = importSvg(svgText, { width: 480, duration: 1.6 });
```

Agents use the `import_svg` MCP tool, with an `.svg` file in the workspace or the SVG markup itself.

## What you get

- **One static layer per shape**, in paint order (first is at the bottom). Layers keep the SVG element's `id` when it has one, so `<path id="k-stem">` becomes layer `k-stem`.
- **Groups with an `id` become parent layers.** Animate the group and everything inside moves with it. Presets that scale or rotate a group use the center of its contents.
- **Transforms are baked into the geometry**, so every layer starts with a clean transform that presets can build on. Stroke widths scale with the transform.
- **The scene is sized from the `viewBox`** (or `width`/`height`), rounded to whole pixels. Pass `width` to scale it; height keeps the aspect ratio.

- **Clip paths and masks become [mask layers](SCENE-FORMAT.md#masks).** One on a shape moves with the shape; one on a group stays put while the things in the group move. Clip paths that cut nothing, which design tools add around everything, are left out.

## Supported

- Elements: `path`, `rect` (including rounded corners), `circle`, `ellipse`, `line`, `polyline`, `polygon`, `text`, `tspan`, `image` (embedded PNG or JPEG), `g`, `use`, `symbol`, nested `svg` (placed and scaled, but not clipped), `a`
- Lengths in `px`, `%`, `pt`, `pc`, `in`, `cm`, `mm`, `em` and `rem` (16px)
- Styles from attributes, `style="..."`, and `<style>` rules with class selectors (what Figma and Illustrator export). Inline styles beat classes, which beat attributes. Group styles inherit.
- Fill and stroke colors (hex, `rgb()`, `hsl()`, with or without alpha, CSS names, `currentColor` and `color`), linear and radial gradients, `opacity`, `fill-opacity`, `stroke-opacity`, `fill-rule`, `stroke-width`, `stroke-linecap`, `stroke-linejoin`, `stroke-dasharray`, `stroke-dashoffset`, `display`, `visibility`
- `clip-path` and `mask`, including `clip-rule`, `mask-type` and sizes measured by the shape's box

### Text

Letters become shapes, so the animation needs no font. Inter comes with Keyform, and stands in for fonts it doesn't have (with a warning). To use the real one, pass a font file: `font_path` in the MCP tool, or in code:

```ts
import { loadFonts } from "@keyform/svg/node";
importSvg(svgText, { fonts: loadFonts([{ bytes: await readFile("Brand-Bold.ttf") }]) });
```

## Not exact

These are skipped or simplified, and every case is reported in `warnings`:

- Patterns: the fallback color is used, or no fill. Filters are ignored.
- Gradients: oval ones are made round, an off-center focus is centered, and `reflect` and `repeat` just end.
- Masks with several shades are simplified to one, and an element inside several clip paths is cut to the innermost (boxes inside boxes work).
- Text along a path, and letters turned one by one.
- Pictures that aren't embedded, or aren't PNG or JPEG.
- CSS selectors other than `.class`.
- Path data with a mistake in it: the part before the mistake is used, as in browsers.
- `polyline`: filled only if the SVG gives it a fill. (Browsers fill it black by default.)

## Example

[`examples/logo.svg`](../examples/logo.svg) imported, then animated with five presets ([`examples/logo-reveal.keyform.json`](../examples/logo-reveal.keyform.json)):

```json
[
  { "op": "apply_preset", "preset": "pop-in", "layers": "mark", "duration": 0.5 },
  { "op": "apply_preset", "preset": "draw-on", "layers": ["k-stem", "k-arms"], "start": 0.3, "stagger": 0.15, "duration": 0.4 },
  { "op": "apply_preset", "preset": "pop-in", "layers": "dot", "start": 0.75, "duration": 0.35 },
  { "op": "apply_preset", "preset": "slide-in", "layers": ["bar1", "bar2"], "start": 0.45, "stagger": 0.1, "direction": "left", "distance": 24 },
  { "op": "apply_preset", "preset": "pulse", "layers": "dot", "start": 1.15, "duration": 0.35, "amount": 25 }
]
```

![Logo reveal contact sheet](images/logo-reveal-sheet.png)
