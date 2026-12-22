import type { LottieJSON } from "@keyform/lottie";

export interface RenderOptions {
  /** Output width in CSS pixels for each frame. Default: the animation's own width. */
  width?: number;
  /** "checker" (the default, so transparency is visible), "none", or a hex color. */
  background?: string;
  /** Pixel density. Default 1. Use 2 for images people will look at. */
  scale?: number;
}

export interface ContactSheetOptions extends RenderOptions {
  /** Number of frames. Default 8. */
  count?: number;
  /** Start time in seconds. Default 0. */
  from?: number;
  /** End time in seconds. Default: end of the animation. */
  to?: number;
  /** Frames per row. Default 4. */
  columns?: number;
}

/** Turns Lottie JSON into PNG images. */
export interface FrameRenderer {
  readonly engine: "native" | "browser";
  renderFrame(lottie: LottieJSON, seconds: number, opts?: RenderOptions): Promise<Buffer>;
  contactSheet(lottie: LottieJSON, opts?: ContactSheetOptions): Promise<Buffer>;
  close(): Promise<void>;
}
