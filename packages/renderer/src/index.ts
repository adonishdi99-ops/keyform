import { BrowserRenderer } from "./browser.js";
import type { LottieJSON } from "@keyform/lottie";
import { NativeRenderer, NativeStartError, findNativeBinary } from "./native.js";
import type { ContactSheetOptions, FrameRenderer, RenderOptions } from "./types.js";

export { BrowserRenderer, browserCandidates, type BrowserRendererOptions } from "./browser.js";
export { NativeRenderer, NativeStartError, findNativeBinary } from "./native.js";
export type { ContactSheetOptions, FrameRenderer, RenderOptions } from "./types.js";

/**
 * The native renderer, until it turns out this computer won't run it (Windows'
 * Smart App Control blocks programs it doesn't know). Then the browser, for good.
 */
class AutoRenderer implements FrameRenderer {
  private current: FrameRenderer = new NativeRenderer();

  get engine() {
    return this.current.engine;
  }

  renderFrame(lottie: LottieJSON, seconds: number, opts?: RenderOptions): Promise<Buffer> {
    return this.draw((renderer) => renderer.renderFrame(lottie, seconds, opts));
  }

  contactSheet(lottie: LottieJSON, opts?: ContactSheetOptions): Promise<Buffer> {
    return this.draw((renderer) => renderer.contactSheet(lottie, opts));
  }

  close(): Promise<void> {
    return this.current.close();
  }

  private async draw(render: (renderer: FrameRenderer) => Promise<Buffer>): Promise<Buffer> {
    try {
      return await render(this.current);
    } catch (error) {
      if (!(error instanceof NativeStartError)) throw error;
      // Frames can be drawn at the same time: only the first failure switches.
      if (this.current.engine === "native") this.current = new BrowserRenderer();
      return render(this.current);
    }
  }
}

/**
 * Pick a renderer. "auto" (the default) uses the fast native renderer when it's
 * there and runs, and otherwise the browser renderer.
 */
export function createRenderer(engine: "auto" | "native" | "browser" = "auto"): FrameRenderer {
  if (engine === "browser") return new BrowserRenderer();
  if (engine === "native") return new NativeRenderer();
  return findNativeBinary() ? new AutoRenderer() : new BrowserRenderer();
}
