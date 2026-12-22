import { parseScene, type Scene } from "@keyform/core";

export interface PictureSceneOptions {
  /** A picture file or data URI. See the scene format's image layers. */
  src: string;
  /** The picture's own size in pixels. */
  width: number;
  height: number;
  /** Width to draw it at. Default: its own, but at most 640. */
  drawWidth?: number;
  /**
   * Empty, see-through space on every side, in scene pixels. Default: 8% of the
   * longer side, enough for `pop-in`, `pulse` and `shake` to stay in the frame.
   */
  margin?: number;
  /** Seconds. Default 1. */
  duration?: number;
  name?: string;
}

/** The share of a picture's longer side that its default motion needs around it. */
const MARGIN = 0.08;

/** A scene that shows one picture with room around it to move, ready to animate. */
export function pictureScene({ src, width, height, drawWidth, margin, duration, name }: PictureSceneOptions): Scene {
  const w = Math.max(1, Math.round(drawWidth ?? Math.min(640, width)));
  const h = Math.max(1, Math.round((w * height) / width));
  const m = Math.round(margin ?? Math.max(w, h) * MARGIN);
  return parseScene({
    keyform: 1,
    ...(name ? { name } : {}),
    size: [w + 2 * m, h + 2 * m],
    duration: duration ?? 1,
    layers: [{ id: "picture", type: "image", src, size: [w, h], ...(m ? { transform: { position: [m, m] } } : {}) }],
  });
}
