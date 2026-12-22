// Download the prebuilt native renderer for this computer from GitHub Releases.
// Usage: pnpm renderer:download
// While the repository is private, GitHub wants to know who's asking: sign in with
// the GitHub CLI (gh auth login), or set GITHUB_TOKEN.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { assetName, binaryName, PLATFORMS } from "./platforms.mjs";

const REPO = "adonishdi99-ops/keyform";
const platform = `${process.platform}-${process.arch}`;
const target = fileURLToPath(new URL(`../packages/renderer/bin/${binaryName(platform)}`, import.meta.url));

try {
  if (!PLATFORMS[platform]) {
    throw new Error(`There's no prebuilt renderer for ${platform}. Build it with: cargo build --release`);
  }
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || ghToken();
  const release = await (await get(`https://api.github.com/repos/${REPO}/releases/latest`, "application/vnd.github+json", token)).json();
  const download = async (name) => {
    const asset = release.assets.find((a) => a.name === name);
    if (!asset) throw new Error(`Release ${release.tag_name} has no ${name}. Build it with: cargo build --release`);
    return Buffer.from(await (await get(asset.url, "application/octet-stream", token)).arrayBuffer());
  };
  const name = assetName(platform);
  const [binary, sums] = await Promise.all([download(name), download("SHA256SUMS")]);
  const expected = sums.toString().split("\n").map((l) => l.trim().split(/\s+/)).find(([, file]) => file === name)?.[0];
  if (createHash("sha256").update(binary).digest("hex") !== expected) throw new Error("The download is damaged. Try again.");

  // Written beside its final place first, so a renderer in use is replaced in one go.
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(`${target}.new`, binary);
  chmodSync(`${target}.new`, 0o755);
  renameSync(`${target}.new`, target);
  console.log(`Installed the native renderer ${release.tag_name} for ${platform}.`);
} catch (e) {
  console.error(e.message);
  process.exit(1);
}

async function get(url, accept, token) {
  const res = await fetch(url, { headers: { accept, "user-agent": "keyform", ...(token ? { authorization: `Bearer ${token}` } : {}) } });
  if (res.ok) return res;
  if ([401, 403, 404].includes(res.status)) {
    throw new Error(
      token
        ? "GitHub didn't find a release you can open. There may be none yet; build the renderer with: cargo build --release"
        : "GitHub needs to know who you are, as the repository is private. Run `gh auth login`, or set GITHUB_TOKEN, and try again.",
    );
  }
  throw new Error(`GitHub answered ${res.status} ${res.statusText}. Try again later.`);
}

function ghToken() {
  try {
    return execFileSync("gh", ["auth", "token"], { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
  } catch {
    return undefined;
  }
}
