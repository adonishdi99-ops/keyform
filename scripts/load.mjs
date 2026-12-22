import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { embedImages, parseScene } from "@keyform/core";
import { compileToLottie } from "@keyform/lottie";

/** Read a scene file, with the pictures it names, and compile it. */
export async function loadLottie(file) {
  const scene = parseScene(JSON.parse(await readFile(file, "utf8")));
  const lottie = compileToLottie(await embedImages(scene, (src) => readFile(resolve(dirname(file), src))));
  return { scene, lottie };
}
