import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { FontSet, type FontFile } from "./fonts.js";

const require = createRequire(import.meta.url);

/** A font file: @keyform/mcp on npm carries its own copies, elsewhere they're in @fontsource/inter. */
function interFile(name: string): string {
  const own = fileURLToPath(new URL(`../assets/${name}`, import.meta.url));
  return existsSync(own) ? own : require.resolve(`@fontsource/inter/files/${name}`);
}

/**
 * Fonts for text in SVGs: any you give, then Inter (regular and bold, upright and
 * italic, Latin letters), which comes with Keyform.
 */
export function loadFonts(extra: FontFile[] = []): FontSet {
  const inter = ["latin", "latin-ext"].flatMap((subset) =>
    [400, 700].flatMap((weight) =>
      [false, true].map((italic) => ({
        bytes: readFileSync(interFile(`inter-${subset}-${weight}-${italic ? "italic" : "normal"}.woff`)),
        family: "Inter",
        weight,
        italic,
      })),
    ),
  );
  return new FontSet([...extra, ...inter]);
}
