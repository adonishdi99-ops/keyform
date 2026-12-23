// Put everything that goes on npm into out/npm, one folder per package.
// Usage: node scripts/prepare-npm.mjs [folder with the prebuilt renderers]
// The renderers are named as in a GitHub release (keyform-render-linux-x64, ...).
// Each gets a package of its own that only installs on its kind of computer.
//
// @keyform/mcp carries everything it needs in a few files, instead of asking npm for
// over a hundred packages: AI apps give a server about 30 seconds to start, and the
// first `npx` has to download it within that time.
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { assetName, binaryName, PLATFORMS } from "./platforms.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const out = join(root, "out/npm");
const binaries = process.argv[2];
const PACKAGES = ["core", "lottie", "svg", "image", "renderer", "mcp"]; // in the order they depend on each other
const PLAYWRIGHT = ["package.json", "browsers.json", "index.mjs", "index.js", "lib/bootstrap.js", "lib/package.js", "lib/coreBundle.js", "lib/utilsBundle.js", "lib/utilsBundle.js.LICENSE", "LICENSE", "NOTICE", "ThirdPartyNotices.txt"];
const json = (value) => `${JSON.stringify(value, null, 2)}\n`;
const read = (name) => JSON.parse(readFileSync(join(root, "packages", name, "package.json"), "utf8"));

const { version, license, repository } = read("mcp");
for (const name of PACKAGES) {
  if (read(name).version !== version) throw new Error(`packages/${name} is version ${read(name).version}, but the others are ${version}`);
  if (!existsSync(join(root, "packages", name, "dist/index.js"))) throw new Error("Build first: pnpm build");
}

rmSync(out, { recursive: true, force: true });
const order = [];
const renderers = {};
if (binaries) {
  for (const platform of Object.keys(PLATFORMS)) {
    const [os, cpu] = platform.split("-");
    const name = `@keyform/render-${platform}`;
    const dir = start(`render-${platform}`);
    cpSync(join(binaries, assetName(platform)), join(dir, binaryName(platform)));
    chmodSync(join(dir, binaryName(platform)), 0o755);
    writeFileSync(join(dir, "README.md"), `# ${name}\n\nThe native renderer for [Keyform](https://www.npmjs.com/package/@keyform/mcp), for ${platform}. Keyform installs it by itself.\n`);
    writeFileSync(
      join(dir, "package.json"),
      json({ name, version, description: `Keyform's native Lottie renderer for ${platform}`, license, repository, os: [os], cpu: [cpu], ...(os === "linux" ? { libc: ["glibc"] } : {}), files: [binaryName(platform)] }),
    );
    renderers[name] = version;
  }
}

for (const name of PACKAGES) {
  const { devDependencies: _, scripts: __, ...pkg } = read(name);
  const dir = start(name);
  if (name === "mcp") {
    await bundleMcp(dir);
    pkg.dependencies = {};
    delete pkg.exports["."].types;
    cpSync(join(root, "packages/mcp/bin"), join(dir, "bin"), { recursive: true });
    cpSync(join(root, "docs/SCENE-FORMAT.md"), join(dir, "docs/SCENE-FORMAT.md"));
    cpSync(join(root, "packages/mcp/README.md"), join(dir, "README.md"));
    pkg.files = [...pkg.files, "assets", "docs", "THIRD-PARTY-LICENSES.txt"];
  } else {
    // Source maps point at sources that aren't in the package.
    cpSync(join(root, "packages", name, "dist"), join(dir, "dist"), { recursive: true, filter: (f) => !/\.map$|\.tsbuildinfo$/.test(f) });
    writeFileSync(join(dir, "README.md"), `# ${pkg.name}\n\n${pkg.description}. Part of [Keyform](https://www.npmjs.com/package/@keyform/mcp).\n`);
  }
  for (const [dep, range] of Object.entries(pkg.dependencies)) {
    if (range.startsWith("workspace:")) pkg.dependencies[dep] = version;
  }
  for (const entry of Object.values(pkg.exports)) delete entry.source;
  if ((name === "renderer" || name === "mcp") && binaries) pkg.optionalDependencies = renderers;
  writeFileSync(join(dir, "package.json"), json(pkg));
}
writeFileSync(join(out, "order.txt"), order.join("\n") + "\n");
console.log(`Keyform ${version} is ready in out/npm: ${order.join(", ")}`);

function start(name) {
  const dir = join(out, name);
  mkdirSync(dir, { recursive: true });
  cpSync(join(root, "LICENSE"), join(dir, "LICENSE"));
  order.push(name);
  return dir;
}

/** Keyform and the libraries it uses as a few JavaScript files, with the font and player files they read. */
async function bundleMcp(dir) {
  const { metafile } = await build({
    absWorkingDir: root,
    entryPoints: ["index", "bin"].map((f) => join(root, `packages/mcp/dist/${f}.js`)),
    outdir: join(dir, "dist"),
    bundle: true,
    splitting: true,
    format: "esm",
    platform: "node",
    target: "node22",
    // It finds its own files by where they are, so it can't be bundled. It gets a folder of its own.
    plugins: [{ name: "playwright", setup: (b) => b.onResolve({ filter: /^playwright-core$/ }, () => ({ path: "../assets/playwright-core/index.mjs", external: true })) }],
    // Older libraries call require(), which modules don't have.
    banner: { js: 'import { createRequire as keyformRequire } from "node:module"; const require = keyformRequire(import.meta.url);' },
    metafile: true,
    logLevel: "warning",
  });

  const assets = join(dir, "assets");
  mkdirSync(assets);
  const inter = dirname(createRequire(join(root, "packages/svg/package.json")).resolve("@fontsource/inter/package.json"));
  for (const subset of ["latin", "latin-ext"]) {
    for (const weight of [400, 700]) {
      for (const style of ["normal", "italic"]) cpSync(join(inter, `files/inter-${subset}-${weight}-${style}.woff`), join(assets, `inter-${subset}-${weight}-${style}.woff`));
    }
  }
  const player = createRequire(join(root, "packages/renderer/package.json")).resolve("lottie-web/build/player/lottie.min.js");
  cpSync(player, join(assets, "lottie.min.js"));
  // What it takes to start a browser that's already there and use it: a quarter of the whole package.
  const playwright = dirname(createRequire(join(root, "packages/renderer/package.json")).resolve("playwright-core/package.json"));
  for (const file of PLAYWRIGHT) cpSync(join(playwright, file), join(assets, "playwright-core", file));

  // Their licenses ask for the text to come along.
  const used = new Map([inter, join(dirname(player), "../..")].map((d) => [d, true]));
  for (const file of Object.keys(metafile.inputs)) {
    const at = file.lastIndexOf("node_modules/");
    if (at < 0) continue;
    const name = /^node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(file.slice(at))[1];
    used.set(join(root, file.slice(0, at), "node_modules", name), true);
  }
  const notices = [...used.keys()].map((folder) => {
    const { name, version, license } = JSON.parse(readFileSync(join(folder, "package.json"), "utf8"));
    const texts = readdirSync(folder).filter((f) => /^(licen[cs]e|notice|copying)/i.test(f)).map((f) => readFileSync(join(folder, f), "utf8").trim());
    return { name, text: [`${name} ${version} (${license ?? "see below"})`, ...texts].join("\n\n") };
  });
  notices.sort((a, b) => a.name.localeCompare(b.name));
  writeFileSync(join(dir, "THIRD-PARTY-LICENSES.txt"), `@keyform/mcp includes these packages.\n\n${notices.map((n) => n.text).join(`\n\n${"-".repeat(72)}\n\n`)}\n`);
}
