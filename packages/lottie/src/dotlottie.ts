import { strToU8, zipSync } from "fflate";
import type { LottieJSON } from "./compile.js";

/**
 * Pack a Lottie animation as a dotLottie (.lottie) file: a zip that's usually a
 * fraction of the JSON's size. Uses version 1 of the format, which every dotLottie
 * player reads (lottie-ios and lottie-android included).
 */
export function toDotLottie(lottie: LottieJSON, opts: { id?: string; loop?: boolean } = {}): Uint8Array {
  const id = (opts.id ?? "animation").replace(/[^\w-]+/g, "-") || "animation";
  const manifest = {
    version: "1.0",
    generator: "Keyform",
    author: "Keyform",
    animations: [{ id, loop: opts.loop ?? false, autoplay: true, speed: 1, direction: 1 }],
  };
  // A fixed date, so the same animation always gives the same file. (Zip dates start in 1980.)
  const mtime = new Date(1980, 0, 1, 12);
  return zipSync(
    { "manifest.json": strToU8(JSON.stringify(manifest)), [`animations/${id}.json`]: strToU8(JSON.stringify(lottie)) },
    { level: 9, mtime },
  );
}
