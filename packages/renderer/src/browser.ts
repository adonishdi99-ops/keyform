import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import type { Browser, LaunchOptions } from "playwright-core";
import type { LottieJSON } from "@keyform/lottie";
import { parseBackground, sheetTimes } from "./options.js";
import type { ContactSheetOptions, FrameRenderer, RenderOptions } from "./types.js";

const require = createRequire(import.meta.url);
/** How long a page may take to load and draw its frames before we give up. */
const TIMEOUT_MS = 30_000;
const CHECKER = "repeating-conic-gradient(#e5e7eb 0% 25%, #ffffff 0% 50%) 50% / 16px 16px";

/** The player script: @keyform/mcp on npm carries its own copy, elsewhere it's in lottie-web. */
function lottiePlayer(): string {
  const own = fileURLToPath(new URL("../assets/lottie.min.js", import.meta.url));
  return existsSync(own) ? own : require.resolve("lottie-web/build/player/lottie.min.js");
}

/**
 * Browsers to try, in order. playwright-core drives a browser that's already
 * installed, so nothing needs downloading: Chrome or Edge (always present on Windows).
 */
export function browserCandidates(explicit?: string): { name: string; options: LaunchOptions }[] {
  if (explicit) return [{ name: explicit, options: { executablePath: explicit } }];
  return [
    { name: "Google Chrome", options: { channel: "chrome" } },
    { name: "Microsoft Edge", options: { channel: "msedge" } },
    { name: "Playwright's Chromium", options: {} },
  ];
}

export interface BrowserRendererOptions {
  /** Path to a Chrome/Chromium binary. Default: env KEYFORM_CHROMIUM, else installed Chrome, then Edge. */
  executablePath?: string;
}

/**
 * Renders Lottie frames with lottie-web in a headless browser,
 * so the images match what ships on the web. Slower than NativeRenderer;
 * use it to double-check web output.
 */
export class BrowserRenderer implements FrameRenderer {
  readonly engine = "browser";
  private browser: Promise<Browser> | null = null;

  constructor(private readonly options: BrowserRendererOptions = {}) {}

  async renderFrame(lottie: LottieJSON, seconds: number, opts: RenderOptions = {}): Promise<Buffer> {
    return this.renderGrid(lottie, [seconds], { ...opts, columns: 1, labels: false });
  }

  async contactSheet(lottie: LottieJSON, opts: ContactSheetOptions = {}): Promise<Buffer> {
    const times = sheetTimes(lottie, opts);
    return this.renderGrid(lottie, times, { ...opts, columns: Math.min(opts.columns ?? 4, times.length), labels: true });
  }

  async close(): Promise<void> {
    const browser = this.browser;
    this.browser = null;
    await (await browser?.catch(() => null))?.close();
  }

  /** The running browser, started on first use. Renders at the same time share one. */
  private getBrowser(): Promise<Browser> {
    if (this.browser) return this.browser;
    const starting = this.launch();
    this.browser = starting;
    const forget = () => {
      if (this.browser === starting) this.browser = null;
    };
    // If it can't start, or crashes later, the next render tries a new one.
    starting.then((b) => b.on("disconnected", forget), forget);
    return starting;
  }

  private async launch(): Promise<Browser> {
    const explicit = this.options.executablePath ?? process.env.KEYFORM_CHROMIUM;
    // Loaded only when a browser is needed: it takes about a second.
    const { chromium } = await import("playwright-core");
    const tried: string[] = [];
    for (const { name, options } of browserCandidates(explicit)) {
      try {
        return await chromium.launch({ ...options, headless: true });
      } catch (e) {
        tried.push(`${name}: ${String((e as Error).message).split("\n")[0]}`);
      }
    }
    throw new Error(
      explicit
        ? `Couldn't start the browser at KEYFORM_CHROMIUM (${explicit}): ${tried[0]}`
        : "No browser found for rendering. Install Google Chrome or Microsoft Edge, build the native renderer " +
            "(cargo build --release), or set KEYFORM_CHROMIUM to a Chrome or Chromium executable.\nTried:\n" +
            tried.map((t) => `  ${t}`).join("\n"),
    );
  }

  private async renderGrid(
    lottie: LottieJSON,
    times: number[],
    opts: RenderOptions & { columns: number; labels: boolean },
  ): Promise<Buffer> {
    const background = parseBackground(opts.background);
    const browser = await this.getBrowser();
    const page = await browser.newPage({ deviceScaleFactor: opts.scale ?? 1 });
    try {
      const w = lottie.w as number;
      const h = lottie.h as number;
      const cellW = Math.max(1, Math.round(opts.width ?? w));
      const cellH = Math.max(1, Math.round((cellW * h) / w));
      const bg = background === "checker" ? CHECKER : background;
      const pageBg = background === "none" ? "transparent" : "#f9fafb";

      await page.setContent(`<!doctype html><html><head><style>
        body { margin: 0; font: 12px ui-monospace, monospace; color: #374151; background: ${pageBg}; }
        #grid { display: inline-grid; grid-template-columns: repeat(${opts.columns}, ${cellW}px); gap: ${opts.labels ? 12 : 0}px; padding: ${opts.labels ? 12 : 0}px; }
        .frame { width: ${cellW}px; height: ${cellH}px; background: ${bg}; overflow: hidden; }
        .label { text-align: center; padding-top: 4px; }
      </style></head><body><div id="grid"></div></body></html>`);
      const errors: string[] = [];
      page.on("pageerror", (e) => errors.push(e.message));
      await page.addScriptTag({ path: lottiePlayer() });

      await page.evaluate(
        async ({ data, times, labels, timeout }) => {
          const lottie = (window as unknown as { lottie: any }).lottie;
          const grid = document.getElementById("grid")!;
          const fr = data.fr as number;
          await Promise.all(
            times.map(
              (t) =>
                new Promise<void>((resolve, reject) => {
                  setTimeout(() => reject(new Error("the Lottie player could not load this animation")), timeout);
                  const cell = document.createElement("div");
                  const frame = document.createElement("div");
                  frame.className = "frame";
                  cell.appendChild(frame);
                  if (labels) {
                    const label = document.createElement("div");
                    label.className = "label";
                    label.textContent = `${t.toFixed(2)}s`;
                    cell.appendChild(label);
                  }
                  grid.appendChild(cell);
                  // lottie-web mutates its input, so each player gets its own copy.
                  const anim = lottie.loadAnimation({
                    container: frame,
                    renderer: "svg",
                    loop: false,
                    autoplay: false,
                    animationData: structuredClone(data),
                  });
                  anim.addEventListener("DOMLoaded", () => {
                    // Past the last frame lottie-web draws nothing; show the last frame instead.
                    anim.goToAndStop(Math.min(t * fr, Math.max(0, anim.totalFrames - 1)), true);
                    resolve();
                  });
                }),
            ),
          );
        },
        { data: lottie, times, labels: opts.labels, timeout: TIMEOUT_MS },
      );

      if (errors.length) throw new Error("Lottie player error: " + errors.join("; "));
      return await page.locator("#grid").screenshot({ omitBackground: background === "none", timeout: TIMEOUT_MS });
    } finally {
      await page.close();
    }
  }
}
