# Keyform hand-off

Where Keyform stands as of 22 December 2026, so the next person (or agent) can pick it up without re-reading the whole history.

## What it is

Keyform is **motion design for AI agents**. An agent describes an animation as a readable JSON scene. Keyform checks it, renders frames so the agent can look at its own work, and exports a production-ready **Lottie** file for web, iOS and Android apps. It's aimed at developers, works through MCP (Claude Code, Codex, Cursor, Antigravity, ...), and has a browser playground.

Why it exists: several After Effects MCP servers exist (kumoproductions/mcp-aftereffects, Dakkshin/after-effects-mcp and forks, aftr, OpenShowreel, Motion MCP), but they all need a paid After Effects and script a mouse-first app. Code-first tools (Remotion, Motion Canvas) aren't editors and give agents no way to look at frames. Keyform is agent-first, free (MIT) and Lottie-native.

## Where things are

| What | Where |
|---|---|
| Repo | https://github.com/adonishdi99-ops/keyform (main is up to date) |
| Browser playground | https://adonishdi99-ops.github.io/keyform/ (GitHub Pages, from `apps/playground`) |
| Plans and decisions | [`docs/BRAINSTORM.md`](docs/BRAINSTORM.md) |
| Scene format | [`docs/SCENE-FORMAT.md`](docs/SCENE-FORMAT.md) |
| Presets | [`docs/PRESETS.md`](docs/PRESETS.md) |
| SVG import | [`docs/SVG-IMPORT.md`](docs/SVG-IMPORT.md) |
| Releasing | [README](README.md#releasing): `native.yml` and `release.yml` in `.github/workflows` |

## Run it

Needs Node 22+ and pnpm (`corepack enable`). Rust is optional.

```sh
pnpm install              # installs and builds every package to dist/ (prepare script)
pnpm renderer:download    # optional: native renderer, ~30x faster frames (or: cargo build --release)
pnpm test                 # builds, then runs all tests (vitest)
pnpm typecheck            # whole repo, against the TypeScript sources
cargo test --release      # Rust tests
pnpm mcp                  # start the MCP server (stdio)
pnpm render examples/checkmark.keyform.json out.png [--at 0.5] [--engine native|browser]
pnpm compile examples/checkmark.keyform.json out.json
pnpm playground           # playground dev server; pnpm playground:build for dist/
```

Using the MCP server: start Claude Code inside the repo (`.mcp.json` registers it), or from any project run
`claude mcp add keyform -- node /path/to/keyform/packages/mcp/bin/keyform-mcp.mjs`. The server only reads and writes inside `KEYFORM_ROOT` (default: the folder it starts in).

## How it's built

```
packages/
  core/       Scene schema (Zod), validation, easings, edit ops, presets, bounds, pictures, SVG path → beziers
  lottie/     Scene → Lottie JSON and .lottie; compat.ts knows what each player can't do
  svg/        SVG → scene layers (style, color, geometry, paint, text; ./node loads the fonts)
  image/      PNG/JPG → scene, splitting into parts, background removal (./node decodes and encodes files)
  renderer/   PNG frames and contact sheets: NativeRenderer (Rust binary) or BrowserRenderer (lottie-web + playwright-core)
  mcp/        MCP server: bin/keyform-mcp.mjs → dist/bin.js; tools in src/server.ts
crates/
  keyform-render/  Rust renderer + CLI on dotlottie-rs (ThorVG)
apps/
  playground/      Vite app: examples, import, motions, timeline, Ask AI, JSON editor, player, download
scripts/           render.mjs, compile.mjs (run the built packages); fetch-renderer.mjs; prepare-npm.mjs (what goes on npm → out/npm); check-npm.mjs (installs that in an empty folder and uses it)
examples/          checkmark, payment-sent, logo.svg, logo-reveal
```

Dependency order: core → lottie, svg, image → renderer → mcp. Build is `tsc -b` with project references.

**MCP tools:** `guide`, `write_scene`, `import_svg`, `import_image`, `read_scene`, `edit_scene`, `apply_preset`, `validate_scene`, `render_frame`, `render_parts`, `render_contact_sheet`, `check_compat`, `export_lottie`.

**Edit ops** (`core/src/ops.ts`), all or nothing, validated after: `add_layer`, `update_layer` (JSON merge patch), `remove_layer`, `move_layer`, `update_scene`, `apply_preset`, `assemble` (`core/src/assemble.ts`: a whole drawing, part by part).

**Presets** (`core/src/presets.ts`): fade-in/out, pop-in/out, zoom-in, stretch-in, slide-in/out, draw-on/off, spin, pulse, float, shake. Options: layers (one or many, with stagger), start, duration, ease, direction, distance, turns, amount, count, origin.

CI (`.github/workflows/ci.yml`) runs all of this on every push and pull request.

## Decisions worth knowing

- **The scene format is a thin, readable layer over Lottie**: seconds instead of frames, hex colors, named easings, SVG path strings. The first layer paints at the bottom (Lottie is reversed on export). Every keyframe's `ease` shapes the segment that leaves it.
- **Presets replace keyframes inside their own time window** and keep the rest, so they stack (pop-in at 0s plus pulse at 1s). Presets that scale or rotate move the anchor to the layer's center, or to the center of a group's children, and shift position so nothing jumps.
- **Entrances land where the layer is while visible.** Values set while opacity is 0 are the far end of an entrance or exit, so `presets.ts → visibleValue` skips them. That's what makes pop-out then pop-in work.
- **Group opacity is Keyform's, not Lottie's.** Lottie parents don't pass on opacity or `hd`, so the compiler folds a null layer's opacity and `hidden` into the layers inside (`core/src/track.ts → multiplyPercents`).
- **The scene schema is strict.** Unknown fields are errors, so a typo can't silently lose an agent's work. Adding a field to the format means adding it to `schema.ts`.
- **The MCP server handles files one tool call at a time** (`Workspace.exclusive`), because agents send edits in parallel.
- **Validation errors explain themselves.** Zod's "Invalid input" on unions is replaced by the most likely intended branch (`validate.ts → explain`), so agents get paths like `layers[1].stroke.width: expected number, received string`.
- **Rust only where speed matters.** That's the renderer (dotlottie-rs, the engine behind LottieFiles' players), and later Tauri, video encoding and a relay server. Format, compiler and MCP stay TypeScript: they do tiny JSON work and must run in the browser.
- **Plain JavaScript at runtime.** Packages export `dist/` to Node and their source under a `source` condition (tests, type checking, playground). This removed tsx/esbuild at runtime, which broke on Windows' path length limit.
- **`@keyform/mcp` on npm has no dependencies, only the native renderer.** Claude Code gives a server 30 seconds to start, and the first `npx` downloads it within that time. Version 0.1.1 asked npm for 119 packages, which took over 100 seconds on the owner's laptop, so the first try failed. `prepare-npm.mjs` bundles everything with esbuild and puts the fonts, the Lottie player and the part of playwright-core that's used in `assets/`. Code that reads such a file looks in `../assets` first (`renderer/src/browser.ts → lottiePlayer`, `svg/src/node.ts → interFile`). `check-npm.mjs` fails if the number of packages grows.
- **Browser rendering uses an installed browser**: `KEYFORM_CHROMIUM` → Google Chrome → Microsoft Edge → Playwright's Chromium, through `playwright-core`. Nothing gets downloaded.
- **The playground previews with lottie-web from cdnjs, not dotLottie WASM.** Artifact pages can't fetch from CDNs, so WASM would have to ship as a 1.2 MB binary that can't be reviewed before publishing. The repo's browser renderer uses lottie-web too, so previews still match.
- **Designs are split, photos stay whole** (`image/src/split.ts`, [docs/PICTURES.md](docs/PICTURES.md)). The first version traced with imagetracerjs: ten flat colors, one layer per color, wobbly edges. It looked hand-drawn and couldn't move in parts. Now: find areas (`regions.ts`), work out each one's paint (`paint.ts`), draw clean outlines (`outline.ts`), order them by who covers whom, and fill in what was hidden. Areas no gradient matches, or whose details would get lost, are cut out of the picture. `smoothness` decides what's a photo: real photos scored 0.86 or less, designs 0.947 or more, and the line is at 0.9.
- **Splitting uses no AI**, so it's free and works offline. An AI is only asked for the motion, and `assemble` gives a good first version without it.
- **Windows' colored text edges are evened out first** (`image/src/subpixel.ts`). ClearType leaves an orange line on one side of each letter and a blue one on the other, and in screenshots those became 17 extra parts in one logo. Only pictures with that pattern are changed.
- **Pictures are turned upright on import**, because players disagree about sideways JPEGs.
- **Players disagree about stretched pictures** (some fit, some stretch), so the compiler keeps the asset's own shape and stretches with the layer's scale (`compile.ts → unstretch`).
- **Masks are alpha mattes only.** lottie-ios and lottie-android don't do brightness (luma) mattes, so the SVG importer turns brightness into opacity. Each masked layer gets its own copy of the mask right above it, which is where phones look for it.
- **The SVG importer is judged by Chrome.** Its output was compared pixel by pixel with Chrome's own drawing of the same SVG; tests check that both renderers agree on each feature.

## The playground

- `.github/workflows/pages.yml` puts it on GitHub Pages on every push to main. Settings → Pages → Source has to be *GitHub Actions*.
- It can also run as a claude.ai artifact, where **Ask AI** uses the page's own AI. Everywhere else people connect their own key or local model (`src/providers.ts`, `src/connect.ts`); artifact pages can't reach other hosts, so that form isn't shown there. Built from `apps/playground` (`pnpm playground:build` → `apps/playground/dist`). Update it by republishing `dist/index.html` and `dist/assets/*` to the same artifact with mode `replace` (asset filenames change on each build). The build is `index.html`, one JS file, one CSS file and the fonts (loaded only for SVG text).
- Declared capabilities: `downloads` (Download Lottie / scene, `.json` only), `sample` with `images: true` (Ask AI, which gets a picture of the scene), `ui: {claims: "all"}` (the header is a `<claude-header>`). Keep them when republishing.
- Artifact limits: no service workers (so no installable PWA there), no fetch to other hosts, downloads only through the capability. GitHub Pages has none of these limits.
- Dropdowns are custom menus (`src/dropdown.ts`) that upgrade native `<select>` elements in place, so menus drop from their button instead of opening the phone's system picker. **Import** has *Photo or picture*, *Picture in one piece* and *SVG file* (no `accept` filter, so Android opens Files, not Photos).

## Open items

**To confirm first**
- **Ask AI and Download in the artifact version** need a try on claude.ai itself; the tests use a stand-in.

**Next, roughly in order**
1. **Publish to npm without a saved key.** Version 0.1.1 went out with a short-lived `NPM_TOKEN`. Set up npm's trusted publishing for each of the 11 packages (repository `adonishdi99-ops/keyform`, workflow `release.yml`, direct publishing allowed), give the release job `id-token: write` and npm 11.5.1 or newer, then delete the secret. A new setup expires if nothing is published within 2 days, so do it right before a release.
2. **Launch videos generated from a code repo** (the agreed second feature): video encoding, likely in Rust
3. Text layers in the scene format (SVG text already becomes shapes)
4. Try exported files in real iOS and Android apps. `check_compat` goes by the players' source code, not by running them.
5. Installable PWA, Tauri desktop app, phone remote control
6. Calling Rust from Node directly (napi-rs) instead of a process per render (~7 ms → ~1 ms), and Rust as WASM for the editor

**Known rough edges**
- The Windows renderer isn't signed, so Smart App Control blocks it on some Windows 11 PCs (seen in testing). Keyform then uses the browser (`renderer/src/index.ts → AutoRenderer`). Code signing would fix it.
- Strokes with round caps show a dot at the very start or end of `draw-on`/trim. All Lottie players draw it this way.
- Split pictures: strokes only about 3 pixels thick, as in small copies of a logo, get slightly soft ends. `outline.ts → smoothPath` compares its drawing with the picture and puts back corners it missed. Playground scenes keep the outlines they were imported with, so import a picture again to get better ones.
- Split pictures: touching things of the same color become one part, and what was behind a part is a guess.
- The native renderer rounds the edges of pictures to whole pixels, so they can be a pixel off from the browser's.
- `pnpm test` runs a build first, because the stdio test starts the real launcher from `dist/`.
