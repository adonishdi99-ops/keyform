import * as opentype from "opentype.js";
import type { Font } from "opentype.js";

// Node sees opentype.js as CommonJS, with everything on `default`. Bundlers see named exports.
const { parse } = (opentype as { default?: typeof opentype }).default ?? opentype;

/** A font file (.ttf, .otf or .woff) for turning text into shapes. */
export interface FontFile {
  bytes: Uint8Array;
  /** Family name to match. Default: the name inside the file. */
  family?: string;
  /** 100-900. Default 400. */
  weight?: number;
  italic?: boolean;
}

interface Face {
  font: Font;
  family: string;
  weight: number;
  italic: boolean;
}

export interface PickedFont {
  /** The best face first, then others in the same style that may have missing characters. */
  faces: Font[];
  family: string;
  /** Whether it's the family the SVG asked for. */
  exact: boolean;
}

/** Fonts to draw text with. The first family is used for text in fonts we don't have. */
export class FontSet {
  private readonly faces: Face[];

  constructor(files: FontFile[]) {
    this.faces = files.map(({ bytes, family, weight, italic }) => {
      let font: Font;
      try {
        font = parse(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
      } catch (e) {
        throw new Error(`Can't read the font: ${(e as Error).message}. Use a .ttf, .otf or .woff file`);
      }
      return {
        font,
        family: family ?? font.getEnglishName("fontFamily") ?? "",
        weight: weight ?? 400,
        italic: italic ?? false,
      };
    });
  }

  pick(families: string[], weight: number, italic: boolean): PickedFont | undefined {
    if (!this.faces.length) return undefined;
    const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
    const wanted = families.find((f) => this.faces.some((x) => same(x.family, f)));
    const family = wanted ?? this.faces[0]!.family;
    const cost = (x: Face) => (x.italic === italic ? 0 : 1000) + Math.abs(x.weight - weight);
    const ranked = this.faces.filter((x) => same(x.family, family)).sort((a, b) => cost(a) - cost(b));
    // Then every other font, so a character one lacks can come from another.
    const others = this.faces.filter((x) => !same(x.family, family)).sort((a, b) => cost(a) - cost(b));
    return { faces: [...ranked, ...others].map((x) => x.font), family, exact: wanted !== undefined };
  }
}
