import jpeg from "jpeg-js";
import { PNG } from "pngjs";
import { imageInfo } from "@keyform/core";
import { cutBackground, hasTransparency, shrink, upright, type Pixels } from "./pixels.js";

/** Pictures bigger than this take gigabytes to unpack. */
const MAX_PIXELS = 100_000_000;
/** Enough for a full-width picture on a phone, without huge Lottie files. */
const MAX_SIDE = 1280;
/** From this size, see whether a PNG would be much smaller as a JPEG. */
const BIG_PNG = 200_000;

/** Decode a PNG or JPEG file, turned upright. */
export function decodeImage(bytes: Uint8Array): Pixels {
  const info = imageInfo(bytes);
  if (!info) throw new Error("not a PNG or JPEG picture. Convert it to PNG or JPG first");
  if (info.width * info.height > MAX_PIXELS) throw new Error(`the picture is too big (${info.width}×${info.height})`);
  try {
    if (info.format === "png") {
      const { width, height, data } = PNG.sync.read(Buffer.from(bytes));
      return { width, height, data: new Uint8ClampedArray(data) };
    }
    const { width, height, data } = jpeg.decode(bytes, { useTArray: true, maxMemoryUsageInMB: 2048 });
    return upright({ width, height, data: new Uint8ClampedArray(data) }, info.orientation);
  } catch (e) {
    throw new Error(`the picture is damaged (${(e as Error).message})`);
  }
}

export function encodePng({ width, height, data }: Pixels): Uint8Array {
  const png = new PNG({ width, height });
  png.data = Buffer.from(data);
  return PNG.sync.write(png);
}

export function encodeJpeg({ width, height, data }: Pixels, quality = 85): Uint8Array {
  return jpeg.encode({ width, height, data: Buffer.from(data) }, quality).data;
}

export interface PreparedPicture {
  bytes: Uint8Array;
  ext: "png" | "jpg";
  width: number;
  height: number;
  /** False if the original file can be used as it is. */
  changed: boolean;
  removedBackground: string | null;
}

/** Get a picture file ready for an animation: upright, not oversized, and cut out if asked. */
export function preparePicture(bytes: Uint8Array, opts: { removeBackground?: boolean } = {}): PreparedPicture {
  const original = decodeImage(bytes);
  const { format, orientation } = imageInfo(bytes)!;
  const small = shrink(original, MAX_SIDE);
  const { pixels, removed } = opts.removeBackground ? cutBackground(small) : { pixels: small, removed: null };
  const { width, height } = pixels;
  const changed = small !== original || removed !== null || orientation !== 1;
  let best = changed ? undefined : bytes;
  let ext: "png" | "jpg" = format === "png" ? "png" : "jpg";
  // PNG keeps see-through areas and sharp graphics. Photos are far smaller as JPEG.
  if (hasTransparency(pixels)) {
    if (changed) [best, ext] = [encodePng(pixels), "png"];
  } else if (format === "jpeg") {
    best ??= encodeJpeg(pixels);
  } else {
    best ??= encodePng(pixels);
    if (best.length > BIG_PNG) {
      const jpg = encodeJpeg(pixels);
      if (jpg.length < best.length / 2) [best, ext] = [jpg, "jpg"];
    }
  }
  return { bytes: best!, ext, width, height, changed: best !== bytes, removedBackground: removed };
}
