// Install @keyform/mcp from out/npm in an empty folder, the way npx would, and use it:
// import an SVG with text and a picture, draw frames, export.
// Usage: node scripts/prepare-npm.mjs [renderers] && node scripts/check-npm.mjs
import { execSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const load = (from, name) => import(pathToFileURL(createRequire(join(root, from, "package.json")).resolve(name)).href);
const { Client } = await load("packages/mcp", "@modelcontextprotocol/sdk/client/index.js");
const { StdioClientTransport } = await load("packages/mcp", "@modelcontextprotocol/sdk/client/stdio.js");
/** Each one is another download before the server can start. AI apps wait about 30 seconds. */
const MOST_PACKAGES = 2;

const folder = mkdtempSync(join(tmpdir(), "keyform-npm-"));
try {
  writeFileSync(join(folder, "package.json"), "{}");
  install("mcp", "--omit=optional");
  await use("browser", {});
  const native = `render-${process.platform}-${process.arch}`;
  if (existsSync(join(root, "out/npm", native))) {
    install(native);
    // With no browser to fall back on, only the native renderer can draw.
    await use("native", { KEYFORM_CHROMIUM: join(folder, "no-browser") });
  }
} finally {
  rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}

function install(name, flags = "") {
  const packed = JSON.parse(execSync(`npm pack --json --pack-destination "${folder}"`, { cwd: join(root, "out/npm", name), encoding: "utf8" }))[0];
  const start = Date.now();
  execSync(`npm install --no-audit --no-fund ${flags} "${join(folder, packed.filename)}"`, { cwd: folder, stdio: ["ignore", "ignore", "inherit"] });
  const { packages } = JSON.parse(readFileSync(join(folder, "node_modules/.package-lock.json"), "utf8"));
  const count = Object.keys(packages).length;
  console.log(`${packed.name}: ${(packed.size / 1e6).toFixed(2)} MB, installed in ${((Date.now() - start) / 1000).toFixed(1)}s. ${count} packages in all.`);
  if (count > MOST_PACKAGES) throw new Error(`Installing Keyform takes ${count} packages, and should take ${MOST_PACKAGES} at most: ${Object.keys(packages).join(", ")}`);
}

async function use(renderer, env) {
  const start = Date.now();
  const client = new Client({ name: "check-npm", version: "0" });
  const own = { ...process.env, ...env };
  delete own.KEYFORM_ROOT;
  delete own.KEYFORM_RENDER_BIN;
  await client.connect(new StdioClientTransport({ command: "node", args: [join(folder, "node_modules/@keyform/mcp/bin/keyform-mcp.mjs")], cwd: folder, env: own }));
  console.log(`Started in ${Date.now() - start} ms, version ${client.getServerVersion().version}.`);
  const call = async (name, args) => {
    const r = await client.callTool({ name, arguments: args }, undefined, { timeout: 120_000 });
    const said = r.content.map((c) => c.text ?? "").join("\n");
    if (r.isError) throw new Error(`${name} failed: ${said}`);
    return { said, picture: r.content.find((c) => c.type === "image")?.data };
  };
  try {
    const guide = await call("guide", {});
    if (!guide.said.includes("Scene")) throw new Error("The guide is missing the scene format");
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect width="200" height="100" fill="#fff"/><circle cx="40" cy="50" r="25" fill="#5b3df5"/><text x="80" y="60" font-size="32" font-weight="700">Hi ő</text></svg>';
    await call("import_svg", { path: "logo.keyform.json", svg_text: svg, overwrite: true });
    const frame = await call("render_frame", { path: "logo.keyform.json", time: 0 });
    if (!frame.picture) throw new Error("No picture came back");
    writeFileSync(join(folder, "logo.png"), Buffer.from(frame.picture, "base64"));
    const split = await call("import_image", { path: "picture.keyform.json", image_path: "logo.png", overwrite: true });
    if (!/Split logo\.png into \d+ parts/.test(split.said)) throw new Error(`The picture wasn't split: ${split.said}`);
    if (!split.picture) throw new Error("No picture of the parts came back");
    await call("edit_scene", { path: "picture.keyform.json", ops: [{ op: "assemble" }] });
    if (!(await call("render_parts", { path: "picture.keyform.json" })).picture) throw new Error("No picture of the parts came back");
    await call("render_contact_sheet", { path: "picture.keyform.json", count: 4 });
    for (const out of ["logo.json", "logo.lottie"]) await call("export_lottie", { path: "picture.keyform.json", out });
    console.log(`Works with the ${renderer} renderer: ${split.said.split("\n")[0]}`);
  } finally {
    await client.close();
  }
}
