# Keyform brainstorm

Living doc. Decisions move up to "Decided" once we agree on them.

## Decided

| Topic | Decision |
|---|---|
| Name | Keyform |
| Audience | Developers who want animations in their apps and sites |
| First output | Lottie (`.json` and `.lottie`) |
| Second feature | Launch videos generated from a code repo |
| Platforms | Browser PWA (desktop + phone), Tauri desktop download, phone as remote control |
| Languages | TypeScript for the format, compiler, editor and MCP server; Rust where speed matters |
| Renderer | Rust `keyform-render` on dotlottie-rs (ThorVG); lottie-web kept as a web reference check |
| Agent | Bring your own agent over MCP first; built-in agent with your own API key later |
| Phone remote | Same Wi-Fi via QR code first; relay server later |
| Scene format | Thin, readable layer over Lottie for exact export |
| Text | Converted to shapes on export |
| SVG import | In v0.1 |
| License | MIT |
| Day-one demo | Your SVG logo → animated Lottie in one prompt, verified for iOS and Android |

## Why this, and not another After Effects MCP

After Effects MCP servers already exist (kumoproductions/mcp-aftereffects, Dakkshin/after-effects-mcp and forks, aftr, OpenShowreel, Motion MCP). They all need a paid After Effects license and drive a mouse-first app through scripting. Code-first tools (Remotion, Motion Canvas) aren't editors and give the agent no way to look at frames. Keyform is agent-first, free, and Lottie-native.

## Proposed architecture

```
packages/
  core/       scene schema (Zod), edit operations, undo/redo
  lottie/     scene ⇄ Lottie JSON / .lottie conversion + platform checks
  renderer/   frame renders: native (Rust) or browser (lottie-web)
  presets/    named motion: pop-in, overshoot, stagger, draw-on, shimmer...
  mcp/        MCP server for Claude Code, Codex, Cursor, etc.
  sync/       live sync between agent, editor and phone (Yjs)
crates/
  keyform-render/  Rust renderer (dotlottie-rs / ThorVG) + CLI
apps/
  editor/     React + Vite PWA: canvas, timeline, layers
  desktop/    Tauri wrapper
```

### Agent tools

Built: `guide`, `write_scene`, `import_svg`, `edit_scene`, `apply_preset`, `read_scene`, `validate_scene`, `render_frame`, `render_contact_sheet`, `export_lottie`.

Still to come:
- `check_compat(platforms)`: what won't work on web / iOS / Android / React Native
- dotLottie (`.lottie`) export
- Text layers (convert text to shapes on export)
- Gradients, dashed strokes and masks (SVG import skips them today)

## Open questions

1. **Calling Rust from Node.** Today the renderer runs as a process per render (~7 ms). A Node addon (napi-rs) would cut that to ~1 ms. Worth it once the MCP server exists.
2. **Rust in the browser.** Compile the renderer to WASM so the editor previews with the same engine.
3. **Where else Rust pays off:** Tauri desktop app, video encoding for launch videos, phone relay server.
