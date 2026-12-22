/** The computers a prebuilt native renderer exists for: npm's name for each, and Rust's. */
export const PLATFORMS = {
  "linux-x64": "x86_64-unknown-linux-gnu",
  "linux-arm64": "aarch64-unknown-linux-gnu",
  "darwin-arm64": "aarch64-apple-darwin",
  "darwin-x64": "x86_64-apple-darwin",
  "win32-x64": "x86_64-pc-windows-msvc",
};

export const binaryName = (platform) => (platform.startsWith("win32") ? "keyform-render.exe" : "keyform-render");
/** The file's name in a GitHub release. */
export const assetName = (platform) => `keyform-render-${platform}${platform.startsWith("win32") ? ".exe" : ""}`;
