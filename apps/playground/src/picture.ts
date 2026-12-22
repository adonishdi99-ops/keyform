import { toDataUri } from "@keyform/core";
import { cutBackground, hasTransparency, type Pixels } from "@keyform/image";

/** Enough for a full-width picture on a phone, without huge Lottie files. */
const MAX_SIDE = 1280;

/** Read any picture the browser can open, turned upright and scaled down to fit `maxSide`. */
export async function readPicture(file: Blob, maxSide = MAX_SIDE): Promise<Pixels> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    throw new Error("this browser can't open that picture. Try a PNG or JPG");
  }
  const k = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const canvas = canvasOf(Math.max(1, Math.round(bitmap.width * k)), Math.max(1, Math.round(bitmap.height * k)));
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  return { data, width, height };
}

export interface EmbeddedPicture {
  src: string;
  width: number;
  height: number;
  removedBackground: string | null;
}

/** Get a picture ready to sit inside a scene. */
export async function embedPicture(file: Blob, removeBackground: boolean): Promise<EmbeddedPicture> {
  const original = await readPicture(file);
  const { pixels, removed } = removeBackground ? cutBackground(original) : { pixels: original, removed: null };
  const canvas = canvasOf(pixels.width, pixels.height);
  canvas.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(pixels.data), pixels.width, pixels.height), 0, 0);
  let bytes = await encode(canvas, "image/png");
  // PNG keeps see-through areas and sharp graphics. Photos are far smaller as JPEG.
  if (!hasTransparency(pixels)) {
    const jpeg = await encode(canvas, "image/jpeg");
    if (jpeg.length < bytes.length / 2) bytes = jpeg;
  }
  return { src: toDataUri(bytes), width: pixels.width, height: pixels.height, removedBackground: removed };
}

function canvasOf(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

async function encode(canvas: HTMLCanvasElement, type: string): Promise<Uint8Array> {
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.85));
  if (!blob) throw new Error("this browser couldn't read the picture");
  return new Uint8Array(await blob.arrayBuffer());
}
