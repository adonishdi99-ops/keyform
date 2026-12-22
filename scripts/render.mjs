// Usage: pnpm render <scene.keyform.json> [out.png] [--count 8] [--from s] [--to s] [--columns 4] [--at s] [--engine auto|native|browser]
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { createRenderer } from "@keyform/renderer";
import { loadLottie } from "./load.mjs";

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    count: { type: "string" },
    from: { type: "string" },
    to: { type: "string" },
    columns: { type: "string" },
    at: { type: "string" },
    engine: { type: "string" },
  },
});
const [input, output] = positionals;
if (!input) {
  console.error("Usage: pnpm render <scene.keyform.json> [out.png] [--count 8] [--from s] [--to s] [--columns 4] [--at s] [--engine auto|native|browser]");
  process.exit(1);
}
const num = (name) => {
  if (values[name] === undefined) return undefined;
  const n = Number(values[name]);
  if (values[name].trim() === "" || !Number.isFinite(n) || n < 0) throw new Error(`--${name} must be a number, 0 or more; got "${values[name]}"`);
  return n;
};
let renderer;
try {
  const out = output ?? input.replace(/(\.keyform)?\.json$/, ".png");
  if (resolve(out) === resolve(input)) throw new Error(`That would overwrite ${input}. Give an output path.`);
  const engine = values.engine ?? "auto";
  if (!["auto", "native", "browser"].includes(engine)) throw new Error(`--engine must be auto, native or browser; got "${engine}"`);
  const at = num("at");
  const sheet = { count: num("count"), from: num("from"), to: num("to"), columns: num("columns") };
  renderer = createRenderer(engine);
  const { scene, lottie } = await loadLottie(input);
  const png =
    at !== undefined
      ? await renderer.renderFrame(lottie, at, { scale: 2, background: scene.background })
      : await renderer.contactSheet(lottie, { scale: 2, background: scene.background, ...sheet });
  writeFileSync(out, png);
  console.log(`Wrote ${out} (${renderer.engine} renderer)`);
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally {
  await renderer?.close();
}
