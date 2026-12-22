// Put everything that goes on npm into out/npm, one folder per package.
// Usage: node scripts/prepare-npm.mjs [folder with the prebuilt renderers]
// The renderers are named as in a GitHub release (keyform-render-linux-x64, ...).
// Each gets a package of its own that only installs on its kind of computer.
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { assetName, binaryName, PLATFORMS } from "./platforms.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const out = join(root, "out/npm");
const binaries = process.argv[2];
const PACKAGES = ["core", "lottie", "svg", "image", "renderer", "mcp"]; // in the order they depend on each other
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
  // Source maps point at sources that aren't in the package.
  cpSync(join(root, "packages", name, "dist"), join(dir, "dist"), { recursive: true, filter: (f) => !/\.map$|\.tsbuildinfo$/.test(f) });
  if (name === "mcp") {
    cpSync(join(root, "packages/mcp/bin"), join(dir, "bin"), { recursive: true });
    cpSync(join(root, "docs/SCENE-FORMAT.md"), join(dir, "docs/SCENE-FORMAT.md"));
    cpSync(join(root, "packages/mcp/README.md"), join(dir, "README.md"));
    pkg.files = [...pkg.files, "docs"];
  } else {
    writeFileSync(join(dir, "README.md"), `# ${pkg.name}\n\n${pkg.description}. Part of [Keyform](https://www.npmjs.com/package/@keyform/mcp).\n`);
  }
  for (const [dep, range] of Object.entries(pkg.dependencies)) {
    if (range.startsWith("workspace:")) pkg.dependencies[dep] = version;
  }
  for (const entry of Object.values(pkg.exports)) delete entry.source;
  if (name === "renderer" && binaries) pkg.optionalDependencies = renderers;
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
