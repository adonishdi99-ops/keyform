import { defaultClientConditions, defineConfig } from "vite";

export default defineConfig({
  // Relative paths, so the build works from any folder (artifact page, GitHub Pages, a file server).
  base: "./",
  // Use the packages' TypeScript sources directly (their "source" export condition).
  resolve: { conditions: ["source", ...defaultClientConditions] },
  build: {
    outDir: "dist",
    target: "es2022",
    // Readable output: whoever edits the published page can follow it.
    minify: false,
    assetsInlineLimit: 0,
  },
  server: { fs: { allow: ["../.."] } },
});
