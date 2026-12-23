# Pictures

Keyform turns a flat PNG or JPG into an animation. The picture is taken apart into parts automatically, on your computer, usually in a few seconds. No AI is involved, so it costs no tokens.

![A JPG of a rocket, split into parts and assembled](images/rocket-sheet.png)

*One JPG in. Split into 17 parts and brought in by `assemble`, with no hand-written keyframes.*

## What happens to a picture

| Picture | Result |
|---|---|
| Logos, icons, flat illustrations | Each area becomes a sharp vector shape: true circles, round corners, straight sides, smooth curves, plain colors or gradients |
| Rich designs (glass, soft shading, texture) | Each area is cut out of the picture with soft edges, so it keeps its look |
| Photos | Kept whole, as one layer |

One picture can have both kinds of parts. At rest, the result looks like the original.

- **Parts are layers.** They have names like `background`, `blue-1` and `red-2`, inside a group called `image`.
- **Hidden areas are filled in.** When a part moves away, the space behind it shows a guess based on the colors around it, not a hole.
- **JPG blur is cleaned up**, so soft edges don't become extra shapes.
- **Colored edges on Windows text are evened out**, so a screenshot of a logo splits into letters, not letters and thin orange and blue lines.

## Using it

**From an agent:** `import_image` splits designs by itself, and shows the agent every part with its name under it, so "the needle" is found even if it's called `dark-blue-1`. `render_parts` shows that again later, for any scene. `split: false` keeps a picture whole, `split: true` splits it even if it looks like a photo, `parts` limits how many there are, and `remove_background` cuts away a plain background.

**In the playground:** Import → *Photo or picture*. It adds an *Animate everything* step for you. *Picture in one piece* never splits.

**From code:**

```js
import { splitPicture } from "@keyform/image";
import { decodeImage } from "@keyform/image/node";
import { importSvg } from "@keyform/svg";

const result = splitPicture(decodeImage(bytes)); // null for a photo
const { scene } = importSvg(result.svg, { duration: 2 });
```

`result.svg` is a normal SVG, if that's all you need.

## Then animate it

`{ "op": "assemble" }` in `edit_scene` brings everything in with a motion that suits each part. See [Presets](PRESETS.md#a-whole-drawing-at-once). Build on it, or ask the agent to.

## Limits

- Overlapping things of the same color become one part. A person's arm in front of their shirt isn't separate if both are blue.
- What was behind a part is a guess. It's fine while things move, but don't leave a part away for long.
- Text becomes shapes, not editable text.
- Pictures are worked on at 1000 pixels at most.
- Very small or blurry pictures give rougher parts. An SVG is always better, if you have one.
