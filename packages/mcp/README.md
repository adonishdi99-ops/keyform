# Keyform

**Motion design for AI agents.** An MCP server that lets Claude Code, Codex, Cursor, Antigravity and other AI apps make [Lottie](https://airbnb.io/lottie/) animations: they describe the motion, look at rendered frames to check their work, and export a file for web, iOS and Android.

You need [Node.js](https://nodejs.org) 22 or newer.

**Claude Code**, from the folder where your animations should live:

```sh
claude mcp add keyform -- npx -y @keyform/mcp
```

If an older Claude Code on Windows can't connect: `claude mcp add keyform -- cmd /c npx -y @keyform/mcp`

**Codex:** `codex mcp add keyform --env KEYFORM_ROOT=/path/to/your/project -- npx -y @keyform/mcp`

**Cursor, Antigravity and other clients:**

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

Then ask for things like "make a bouncy green checkmark that draws itself in 600ms", "animate logo.svg", "split logo.jpg into parts and animate it like a brand intro", or "make photo.jpg pop in".

- Starts from nothing, an SVG, or a PNG or JPG picture. Logos and illustrations are split into parts that move on their own.
- Named motions such as `pop-in`, `slide-in`, `draw-on` and `pulse`, or your own keyframes.
- Exports Lottie JSON and `.lottie`, and says what won't play on which platform.
- Only reads and writes inside `KEYFORM_ROOT` (default: the folder it starts in).

Frames are drawn by a native renderer on Linux, macOS and Windows. Elsewhere, Keyform uses the Google Chrome or Microsoft Edge you have installed.

Built by [Adonis](https://adonisbuilds.vercel.app/).
