# Presets

Presets are named motions. Instead of writing keyframes, an agent (or you) says *what* should happen:

```json
{ "op": "apply_preset", "preset": "pop-in", "layers": "badge", "start": 0.25 }
```

Each preset writes keyframes onto the layer between `start` and `start + duration`. It replaces keyframes already in that window and keeps the rest, so presets combine: `pop-in` at 0s and `pulse` at 1s on the same layer works. So does `pop-out` followed later by `pop-in`: the layer comes back to where it was before it left.

Presets that scale or rotate (`pop-in`, `pop-out`, `zoom-in`, `spin`, `pulse`, `shake`) move the layer's anchor to its center first, adjusting position so nothing jumps. Layers parented to it follow along.

Presets work on groups (`null` layers) too, fades included.

## The presets

| Preset | Default length | What it does | Options |
|---|---|---|---|
| `fade-in` | 0.3s | Opacity from 0 to its resting value | |
| `fade-out` | 0.3s | Opacity to 0 | |
| `pop-in` | 0.45s | Grows from nothing with a small overshoot, fading in | |
| `pop-out` | 0.3s | Pulls in slightly, then shrinks to nothing | |
| `zoom-in` | 0.6s | Grows gently from slightly smaller, fading in. Calmer than `pop-in`, good for big shapes | `amount` (% smaller at first, default 12) |
| `stretch-in` | 0.5s | Stretches out from one side: bars growing, lines extending | `direction` (the side it grows from) |
| `slide-in` | 0.5s | Moves in from an offset while fading in | `direction` (where it comes from), `distance` |
| `slide-out` | 0.4s | Moves away while fading out | `direction` (where it goes), `distance` |
| `draw-on` | 0.6s | The stroke draws itself | |
| `draw-off` | 0.5s | The stroke erases itself from the start | |
| `spin` | 1s | Rotates around the center | `turns` (negative: counter-clockwise) |
| `pulse` | 0.6s | Briefly grows and settles | `amount` (% growth, default 10), `count` |
| `float` | 2s | Drifts gently and comes back, for life once things have arrived | `direction`, `distance`, `count` |
| `shake` | 0.5s | Wobbles and settles, e.g. for an error | `amount` (degrees, default 10), `count` |

## Options every preset takes

| Option | Meaning |
|---|---|
| `layers` | A layer id, or a list of ids |
| `start` | Seconds. Default 0. |
| `duration` | Seconds. Default: the preset's own length. |
| `stagger` | Seconds between each layer's start, when `layers` is a list |
| `ease` | Override the preset's easing |
| `origin` | `[x, y]` to scale and rotate around instead of the center |

## A whole drawing at once

`assemble` is an edit of its own. It looks at the size and place of every part and brings the drawing in like a short piece of choreography:

```json
{ "op": "assemble", "start": 0, "duration": 1.6 }
```

- The background stays where it is.
- Big shapes come first, sliding or zooming in. What sits on them follows, and small details pop in last.
- Rows go one after another: letters rise, bars grow from their base. Lines stretch out.
- Groups move as one. `layers` limits it to some layers.
- It ends on the drawing exactly as it was, and makes the scene longer if there isn't at least 1.2 seconds to look at it.

The result is ordinary keyframes, so presets and edits can build on it.

## Example

[`examples/payment-sent.keyform.json`](../examples/payment-sent.keyform.json) was built from five static shapes with only these presets:

```json
[
  { "op": "apply_preset", "preset": "slide-in", "layers": "card", "direction": "down", "distance": 30 },
  { "op": "apply_preset", "preset": "pop-in", "layers": "badge", "start": 0.25 },
  { "op": "apply_preset", "preset": "draw-on", "layers": "check", "start": 0.55, "duration": 0.4 },
  { "op": "apply_preset", "preset": "slide-in", "layers": ["line1", "line2"], "start": 0.35, "stagger": 0.08, "direction": "right", "distance": 20 },
  { "op": "apply_preset", "preset": "pulse", "layers": "badge", "start": 1.05, "duration": 0.4, "amount": 8 }
]
```

![Payment sent contact sheet](images/payment-sent-sheet.png)
