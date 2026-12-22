import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { FontSet, type FontFile } from "./fonts.js";

const require = createRequire(import.meta.url);

/**
 * Fonts for text in SVGs: any you give, then Inter (regular and bold, upright and
 * italic, Latin letters), which comes with Keyform.
 */
export function loadFonts(extra: FontFile[] = []): FontSet {
  const inter = ["latin", "latin-ext"].flatMap((subset) =>
    [400, 700].flatMap((weight) =>
      [false, true].map((italic) => ({
        bytes: readFileSync(require.resolve(`@fontsource/inter/files/inter-${subset}-${weight}-${italic ? "italic" : "normal"}.woff`)),
        family: "Inter",
        weight,
        italic,
      })),
    ),
  );
  return new FontSet([...extra, ...inter]);
}
