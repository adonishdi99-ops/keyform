# Keyform

![A flat logo is dropped in, Keyform splits it into 19 parts, and each part moves on its own](docs/images/launch.gif)

**Motion design for agents.** Keyform is a free, open-source MCP server and browser playground that makes [Lottie](https://airbnb.io/lottie/) animations. Describe one, or start from a [PNG, JPG or SVG logo](https://adonishdi99-ops.github.io/keyform/png-to-lottie/). An AI agent builds it, renders frames to check its own work, and hands you a production-ready file.

> "Make a bouncy green checkmark that draws itself in 600ms."
> → `checkmark.lottie`, checked against what web, iOS and Android players support.

- **Works with the AI you already use:** Claude Code, Codex, Cursor, Antigravity, or anything else that supports [MCP](https://modelcontextprotocol.io).
- **Starts from what you have:** nothing, an SVG, or a PNG or JPG that it [takes apart](docs/PICTURES.md) into pieces that move on their own.
- **The AI sees its own work.** It renders frames, looks at them and fixes what's wrong, before you see it.
- **Runs on your computer.** Free, MIT licensed, no account.

## Try it in your browser

![A picture of a rocket, split into 17 parts and animated in the Keyform playground](docs/images/playground.gif)

*One flat PNG in. Keyform splits it into parts, brings them in one by one, and exports Lottie.*

**[Open the playground](https://adonishdi99-ops.github.io/keyform/)**: import a picture or SVG, add motions, drag layers on the timeline, and download the Lottie file. In **Ask AI**, describe the motion you want, using your own API key (OpenAI, Anthropic, Google, OpenRouter, Groq and others) or a model on your computer (Ollama, LM Studio). Your pictures stay in your browser unless you use Ask AI: then your scene goes straight to the AI you picked. Its source is in [`apps/playground`](apps/playground); run it yourself with `pnpm playground`.

1. **Import** a logo, picture or SVG at the top, or pick one of the examples. Logos and illustrations are split into parts.
2. **Make it move.** In **Ask AI**, say what you want ("bring the parts in one by one"). Or do it yourself in **Motions**: press *Animate everything*, or pick a motion and the layers it's for.
3. **Fix the timing** on the **timeline**. Each bar is a layer: drag it to start earlier or later. Undo is next to the play button.
4. **Export** the Lottie file and use it on your website or in your app.

The **JSON** tab shows the scene as text, if you'd rather edit that.

## Use it with your AI

Keyform runs as an MCP server on your computer. Your AI writes scenes, renders frames to look at its work, and exports Lottie files. You only need [Node.js](https://nodejs.org) 22 or newer.

**Easiest: [pick your AI app here](https://adonishdi99-ops.github.io/keyform/#setup)** and copy what it shows. Or by hand:

**1. Connect it.** Claude Code, from the folder where your animations should live:

```sh
claude mcp add keyform -- npx -y @keyform/mcp
```

If an older Claude Code on Windows can't connect: `claude mcp add keyform -- cmd /c npx -y @keyform/mcp`

Codex:

```sh
codex mcp add keyform --env KEYFORM_ROOT=/path/to/your/project -- npx -y @keyform/mcp
```

Cursor (`.cursor/mcp.json`), Antigravity (`~/.gemini/config/mcp_config.json`), Claude Desktop (`claude_desktop_config.json`) and most others:

```json
{
  "mcpServers": {
    "keyform": {
      "command": "npx",
      "args": ["-y", "@keyform/mcp"],
      "env": { "KEYFORM_ROOT": "/path/to/your/project" }
    }
  }
}
```

Using a local model? Any app that runs it and supports MCP works the same way. Pick a model that can call tools.

**2. Ask.** "Make a bouncy green checkmark that draws itself in 600ms", "animate logo.svg", or "split logo.png into parts and animate it like a brand intro". Put the picture in your project folder first and use its real name.

The server only reads and writes inside `KEYFORM_ROOT` (default: the folder it starts in), and doesn't follow links out of it. This repo's `.mcp.json` already sets it up for working on Keyform itself.

| Tool | What it does |
|---|---|
| `guide` | The scene format, easings and tips |
| `write_scene` | Create or replace a `*.keyform.json` scene (saved only if valid) |
| `import_svg` | Start a scene from an SVG logo or icon ([docs](docs/SVG-IMPORT.md)) |
| `import_image` | Start a scene from a PNG or JPG. Logos and illustrations are split into parts that move on their own; photos stay whole ([docs](docs/PICTURES.md)) |
| `apply_preset` | Named motion: `pop-in`, `slide-in`, `draw-on`, `pulse`, ... with stagger ([docs](docs/PRESETS.md)) |
| `edit_scene` | Small edits by layer id: add, update, move, remove, or `assemble` the whole drawing part by part (all or nothing) |
| `read_scene`, `validate_scene` | Inspect a scene |
| `render_frame` | Image of one moment |
| `render_parts` | Every part up close with its name under it, so the AI animates the right one |
| `render_contact_sheet` | Labeled grid of frames, to judge motion |
| `check_compat` | What won't play on web, iOS, Android, React Native or dotLottie players |
| `export_lottie` | Write Lottie JSON or `.lottie`, and check it (never over a file that isn't a Lottie) |

## Try it without an AI

Get the code, and you can also run Keyform from the command line, or change it. You need [git](https://git-scm.com) too.

```sh
git clone https://github.com/adonishdi99-ops/keyform.git
cd keyform
corepack enable
pnpm install
```

Rendering frames uses the fast native renderer if it's there: download it with `pnpm renderer:download`, or build it with [Rust](https://rustup.rs) (`cargo build --release`). Otherwise it uses Google Chrome or Microsoft Edge, whichever is installed, with nothing to download. Set `KEYFORM_CHROMIUM` to use a specific Chrome or Chromium.

**Windows:** clone into a short path such as `C:\dev\keyform`. pnpm's nested folders can pass Windows' 260-character path limit when the repo sits deep inside your user folder.

Windows 11's Smart App Control may block the native renderer, because it isn't signed. Leave Smart App Control on: Keyform notices and uses Chrome or Edge instead.

```sh
pnpm renderer:download                          # fast native renderer (optional)
pnpm compile examples/checkmark.keyform.json   # → examples/checkmark.lottie.json
pnpm compile examples/checkmark.keyform.json out.lottie    # the smaller .lottie format
pnpm render examples/checkmark.keyform.json    # → examples/checkmark.png (contact sheet)
pnpm render examples/checkmark.keyform.json out.png --at 0.5   # one frame
pnpm test
```

Rendering uses the native Rust renderer when it's there, and otherwise lottie-web in your installed Chrome or Edge. Pick one with `--engine native` or `--engine browser`.

| Renderer | First frame | Each frame | 8-frame contact sheet (2×) |
|---|---|---|---|
| Native (Rust, dotlottie-rs) | 19 ms | 7 ms | 47 ms |
| Browser (lottie-web) | 659 ms | 206 ms | 279 ms |

The native renderer is also a standalone CLI:

```sh
./target/release/keyform-render anim.lottie.json --at 0.5 -o frame.png
./target/release/keyform-render anim.lottie.json --count 8 --scale 2 -o sheet.png
```

If you update Keyform and use the native renderer, download or build it again.

Settings: `KEYFORM_RENDER_BIN` points at a specific `keyform-render` binary; `KEYFORM_CHROMIUM` points the browser renderer at a specific Chrome or Chromium (by default it finds Chrome or Edge).

![Checkmark contact sheet](docs/images/checkmark-sheet.png)

## Packages

| Package | What it does |
|---|---|
| `@keyform/core` | Scene schema, validation, easings, edit operations, presets |
| `@keyform/svg` | SVG → scene layers |
| `@keyform/image` | PNG and JPG → scene: splitting into parts, background removal |
| `@keyform/lottie` | Scene → Lottie JSON and `.lottie`, compatibility check |
| `@keyform/mcp` | MCP server for agents |
| `apps/playground` | Browser playground (Vite) |
| `@keyform/renderer` | Frames and contact sheets: native (Rust) or browser (lottie-web) |
| `keyform-render` (Rust crate) | Native renderer on dotlottie-rs / ThorVG, the engine behind LottieFiles' players |

### Releasing

Set the same new version in every `packages/*/package.json`, merge, then run the **Release** workflow on GitHub (Actions → Release → Run workflow). It builds the native renderer for every platform, puts them in a GitHub release, and publishes to npm if the repository has an `NPM_TOKEN` secret. That token needs an npm account that owns the `keyform` organization.

## The idea

Tools like After Effects were built for people with a mouse; today's AI integrations script them from the outside. Keyform is built for agents from the start:

- **The project is a text file.** A readable [scene format](docs/SCENE-FORMAT.md) that converts to Lottie with nothing lost. Easy for agents to edit, easy to track in git.
- **The agent can look at its work.** It renders single frames or contact sheets and checks them, then fixes what it sees.
- **Motion words, not bezier handles.** [`pop-in`, `slide-in`, `draw-on`, `float`](docs/PRESETS.md), with stagger.
- **"Will it run on iOS?"** Every export is checked against what each Lottie player supports.

## What's next

Early days: it works, and things will still change. Planned: text layers, launch videos made from a code repo, and an installable app. Ideas and bug reports are welcome in [issues](https://github.com/adonishdi99-ops/keyform/issues). How it's built, and why: [hand-off.md](hand-off.md) and [docs/BRAINSTORM.md](docs/BRAINSTORM.md).

Built by [Adonis](https://adonisbuilds.vercel.app/).

[![Keyform MCP server](https://mcprush.com/badge/keyform-mcp/card.svg)](https://mcprush.com/to/keyform-mcp?ref=badge)

## License

MIT
