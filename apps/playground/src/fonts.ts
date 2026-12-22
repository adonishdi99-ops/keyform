// The fonts for text in SVGs. Loaded only when an SVG has text: they're big.
import { FontSet } from "@keyform/svg";
import bold from "@fontsource/inter/files/inter-latin-700-normal.woff?inline";
import boldExt from "@fontsource/inter/files/inter-latin-ext-700-normal.woff?inline";
import boldItalic from "@fontsource/inter/files/inter-latin-700-italic.woff?inline";
import italic from "@fontsource/inter/files/inter-latin-400-italic.woff?inline";
import regular from "@fontsource/inter/files/inter-latin-400-normal.woff?inline";
import regularExt from "@fontsource/inter/files/inter-latin-ext-400-normal.woff?inline";

const file = (uri: string, weight: number, isItalic = false) => ({
  bytes: Uint8Array.from(atob(uri.slice(uri.indexOf(",") + 1)), (c) => c.charCodeAt(0)),
  family: "Inter",
  weight,
  italic: isItalic,
});

export const fonts = new FontSet([
  file(regular, 400),
  file(bold, 700),
  file(italic, 400, true),
  file(boldItalic, 700, true),
  file(regularExt, 400),
  file(boldExt, 700),
]);
