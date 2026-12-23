# Keyform playground

A browser playground for Keyform: pick an example or import a photo or SVG, add motion presets, ask AI to animate it, change the timing on the timeline and download the Lottie JSON.

```sh
pnpm playground          # dev server
pnpm playground:build    # production build in apps/playground/dist
```

- Scenes are built and validated with `@keyform/core`, imported with `@keyform/image` and `@keyform/svg`, and compiled with `@keyform/lottie`, all in the browser.
- The preview uses lottie-web, loaded from cdnjs.
- **Import** has three choices, and dropping a file on the page works too. *Photo or picture* takes a PNG, JPG or anything else the browser opens. Logos and illustrations are [split into parts](../../docs/PICTURES.md) and get an *Animate everything* step; photos stay whole (at most 1280 pixels, turned upright) with some space around them for motion. It can cut out a plain background. *Picture in one piece* never splits. *SVG file* has no file-type filter, so phones open the Files app instead of the photo gallery; a picture picked there is imported as a picture.
- The JSON tab and Ask AI show pictures as short names, because their data is huge. The real ones are put back when edits are applied.
- Where the page may send images, Ask AI also sends a picture (`src/filmstrip.ts`): every part up close with its name under it, so the AI can tell which one is "the needle", then the scene at six moments. AIs with small limits get only the parts. A list says where each layer is.
- After each edit the AI is told which parts no longer end up where they were (`strayed` in `src/agent.ts`), and it can't say "done" if none of its edits were accepted.
- The model list leaves out models for other jobs, such as video, speech and live calls (`NOT_CHAT` in `src/providers.ts`), and picks a good first one where there is one (`GOOD`).
- The key field shows dots but isn't a password field, so browsers don't offer to save the key as a password.
- Fonts for SVG text are a separate file, loaded only when needed.
- Dropdowns are custom menus that open under their button (`src/dropdown.ts`), upgrading the native `<select>` elements in place. The model field is a text field with the same kind of menu.
- Every change is a step on top of a base scene, so steps can be removed and undone. State is kept in `localStorage`.
- `src/player.ts` is the preview and its controls: Space plays, the arrow keys step by frame (with Shift, by ten), Home and End jump, L loops, F fills the screen. `src/timeline.ts` draws the layers; dragging a bar moves everything that layer does. `src/motions.ts` shows each preset as a small animation made by Keyform itself.
- **Ask AI** needs an AI behind the page. Published as a claude.ai artifact, it uses that page's `sample` capability. Anywhere else, people connect their own: an API key, or a model on their computer (below). **Download** uses claude.ai's `downloads` there (which can't save `.lottie` files, so that choice is left out), and a normal browser download elsewhere.

**Set it up in my AI app** (`src/setup.ts`) shows how to use Keyform inside Claude Code, Codex, Cursor and others, with the exact command or settings to copy. `#setup` at the end of the address opens it.

## Your own AI

`src/providers.ts` talks to the AI straight from the browser; Keyform has no server. Anthropic goes through its official SDK, loaded only when used. Everything else uses the OpenAI-style `/chat/completions` format, so any address that speaks it works.

- The key goes only to the address it was entered for, over https (or to this computer). It's kept until the tab closes, or in `localStorage` if you tick *Remember*. *Disconnect* deletes it. It never enters scenes, exports or the chat.
- **Ollama** only answers web pages you allow. Set `OLLAMA_ORIGINS` to the playground's address (`https://adonishdi99-ops.github.io`) and restart it. **LM Studio** has a CORS switch in its server settings. The browser may also ask whether the page may reach your computer. If it refuses (some browsers block this from an https page), run the playground on your computer with `pnpm playground`.
- Pick a model that can use tools. One that can see pictures works best; for the others the picture is left out.
- Free plans and home computers take little at once, so Groq, Ollama and LM Studio get a short handbook instead of the whole scene format (`BRIEF` in `src/agent.ts`). Any other AI gets it too if the long one turns out to be too much. Every AI sees long outlines as short names, which are put back in its edits.
- When a free plan's limit per minute is reached, it waits as long as the provider asks, up to a minute, and goes on.

`.github/workflows/pages.yml` puts the build on GitHub Pages on every push to main.
