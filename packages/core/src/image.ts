import type { Scene } from "./schema.js";

/** Picture formats every Lottie player can draw. */
export type ImageFormat = "png" | "jpeg";

export interface ImageInfo {
  format: ImageFormat;
  width: number;
  height: number;
  /** How a JPEG is stored, from its EXIF data: 1 is upright, 2-8 are flipped or turned. */
  orientation: number;
}

const DATA_URI = /^data:image\/(png|jpeg|jpg);base64,/;
const IMAGE_FILE = /\.(png|jpe?g)$/i;
/** The first bytes of each format, as base64. */
const MAGIC: Record<ImageFormat, string> = { png: "iVBORw0KGgo", jpeg: "/9j/" };

/** Whether `src` holds the picture itself, instead of naming a file. */
export function isEmbedded(src: string): boolean {
  return src.startsWith("data:");
}

/** What's wrong with an image layer's `src`, or undefined if it's fine. */
export function imageProblem(src: string): string | undefined {
  if (isEmbedded(src)) {
    const m = DATA_URI.exec(src);
    if (!m) return "must be a base64 PNG or JPEG (data:image/png;base64,...). Convert other formats first";
    const data = src.slice(m[0].length);
    if (!data || /[^A-Za-z0-9+/=]/.test(data)) return "the base64 data is empty or damaged";
    const format: ImageFormat = m[1] === "png" ? "png" : "jpeg";
    if (!data.startsWith(MAGIC[format])) return `the data isn't a ${format.toUpperCase()} picture`;
    return undefined;
  }
  if (/^[a-z][a-z\d+.-]+:/i.test(src)) return "web addresses aren't supported. Save the picture next to the scene and use its file name";
  if (!IMAGE_FILE.test(src)) return "must be a .png or .jpg file, or a data:image/png or data:image/jpeg URI";
  return undefined;
}

/** Read a picture's format and size from its bytes, or undefined if it's neither PNG nor JPEG. */
export function imageInfo(bytes: Uint8Array): ImageInfo | undefined {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  try {
    if (view.getUint32(0) === 0x89504e47) {
      return { format: "png", width: view.getUint32(16), height: view.getUint32(20), orientation: 1 };
    }
    if (view.getUint16(0) !== 0xffd8) return undefined;
    let orientation = 1;
    for (let at = 2; ; ) {
      if (view.getUint8(at) !== 0xff) return undefined;
      const marker = view.getUint8(at + 1);
      if (marker === 0xff) {
        at++; // padding
        continue;
      }
      const length = view.getUint16(at + 2);
      if (marker === 0xe1) orientation = exifOrientation(view, at + 4, length - 2) ?? orientation;
      // Start of frame: every SOF marker except DHT (c4), JPG (c8) and DAC (cc).
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { format: "jpeg", width: view.getUint16(at + 7), height: view.getUint16(at + 5), orientation };
      }
      at += 2 + length;
    }
  } catch {
    return undefined; // ran past the end
  }
}

function exifOrientation(view: DataView, start: number, length: number): number | undefined {
  if (length < 14 || view.getUint32(start) !== 0x45786966) return undefined; // "Exif"
  const tiff = start + 6;
  const little = view.getUint16(tiff) === 0x4949;
  const ifd = tiff + view.getUint32(tiff + 4, little);
  const entries = view.getUint16(ifd, little);
  for (let i = 0; i < entries; i++) {
    const entry = ifd + 2 + i * 12;
    if (entry + 12 > start + length) return undefined;
    if (view.getUint16(entry, little) === 0x0112) {
      const v = view.getUint16(entry + 8, little);
      return v >= 1 && v <= 8 ? v : undefined;
    }
  }
  return undefined;
}

/** A PNG or JPEG file's bytes as a data URI. */
export function toDataUri(bytes: Uint8Array): string {
  const info = imageInfo(bytes);
  if (!info) throw new Error("not a PNG or JPEG picture");
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:image/${info.format};base64,${btoa(binary)}`;
}

export function fromDataUri(uri: string): Uint8Array {
  return Uint8Array.from(atob(uri.slice(uri.indexOf(",") + 1)), (c) => c.charCodeAt(0));
}

/**
 * Put the pictures a scene names by file into the scene itself, which compiling
 * needs. `load` gets each file name once and returns the file's bytes.
 */
export async function embedImages(scene: Scene, load: (src: string) => Promise<Uint8Array>): Promise<Scene> {
  const loaded = new Map<string, Promise<string>>();
  const embed = (src: string) => {
    let uri = loaded.get(src);
    if (!uri) {
      uri = load(src).then((bytes) => {
        const info = imageInfo(bytes);
        if (!info) throw new Error(`"${src}" is not a PNG or JPEG picture`);
        // Players disagree on whether to turn these upright.
        if (info.orientation !== 1) throw new Error(`"${src}" is stored sideways, as phones do. Import it with import_image, which turns it upright`);
        return toDataUri(bytes);
      });
      loaded.set(src, uri);
    }
    return uri;
  };
  const layers = await Promise.all(
    scene.layers.map(async (l) => (l.type === "image" && !isEmbedded(l.src) ? { ...l, src: await embed(l.src) } : l)),
  );
  return { ...scene, layers };
}

/**
 * Swap embedded pictures for short stand-ins, for showing a scene to people or
 * agents: a photo is hundreds of kilobytes of base64. `restore` puts them back.
 */
export function shortenImages<T>(scene: T): { scene: T; restore: <U>(edited: U) => U } {
  const originals = new Map<string, string>();
  const names = new Map<string, string>();
  const short = mapSources(scene, (src) => {
    if (!isEmbedded(src)) return src;
    let name = names.get(src);
    if (!name) {
      name = `embedded-picture-${shortHash(src)} (${Math.round((src.length * 3) / 4 / 1024)} KB)`;
      names.set(src, name);
      originals.set(name, src);
    }
    return name;
  });
  return { scene: short, restore: (edited) => mapSources(edited, (src) => originals.get(src) ?? src) };
}

/** A few letters that stay the same for the same picture (FNV-1a). */
function shortHash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(36);
}

/** A copy of `value` with every layer's `src` changed by `fn`. */
function mapSources<T>(value: T, fn: (src: string) => string): T {
  const layers = (value as { layers?: unknown } | null)?.layers;
  if (!Array.isArray(layers)) return value;
  return {
    ...value,
    layers: layers.map((l) => (l && typeof l === "object" && typeof l.src === "string" ? { ...l, src: fn(l.src) } : l)),
  };
}
