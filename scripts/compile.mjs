// Usage: pnpm compile <scene.keyform.json> [out.json | out.lottie]
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { checkCompat, describeCompat, toDotLottie } from "@keyform/lottie";
import { loadLottie } from "./load.mjs";

const [input, output] = process.argv.slice(2);
if (!input) {
  console.error("Usage: pnpm compile <scene.keyform.json> [out.json | out.lottie]");
  process.exit(1);
}
try {
  const out = output ?? input.replace(/(\.keyform)?\.json$/, ".lottie.json");
  if (resolve(out) === resolve(input)) throw new Error(`That would overwrite ${input}. Give an output path.`);
  const { lottie } = await loadLottie(input);
  const data = Buffer.from(out.endsWith(".lottie") ? toDotLottie(lottie, { id: String(lottie.nm) }) : JSON.stringify(lottie));
  writeFileSync(out, data);
  console.log(`Wrote ${out} (${(data.length / 1024).toFixed(1)} KB)\n${describeCompat(checkCompat(lottie))}`);
} catch (e) {
  console.error(e.message);
  process.exit(1);
}
