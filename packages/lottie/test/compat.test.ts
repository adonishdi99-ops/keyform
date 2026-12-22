import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { checkCompat, compileToLottie, describeCompat, toDotLottie } from "../src/index.js";
import checkmark from "../../../examples/checkmark.keyform.json";

const lottie = compileToLottie(checkmark);
const withLayer = (layer: Record<string, unknown>) => ({ ...lottie, layers: [{ nm: "x", ty: 4, ...layer }] });

describe("checkCompat", () => {
  it("finds nothing wrong with what Keyform makes", () => {
    expect(checkCompat(lottie)).toEqual([]);
    expect(describeCompat([])).toMatch(/^No known problems on web, dotlottie, ios, android, react-native/);
  });

  it("names the platforms and layers a feature is missing on", () => {
    expect(checkCompat(withLayer({ tt: 3 }))).toMatchObject([{ level: "missing", platforms: ["ios", "android", "react-native"], layers: ["x"] }]);
    expect(checkCompat(withLayer({ ks: { r: { a: 0, k: 0, x: "time*9" } } }))[0]).toMatchObject({ message: expect.stringMatching(/expressions/) });
    expect(checkCompat(withLayer({ shapes: [{ ty: "gr", it: [{ ty: "mm" }] }] })).flatMap((i) => i.platforms)).toEqual(["android", "react-native", "ios"]);
    expect(checkCompat(withLayer({ ty: 5 }))[0]?.platforms).toContain("web");
  });

  it("checks only the platforms asked about", () => {
    expect(checkCompat(withLayer({ tt: 3 }), ["web"])).toEqual([]);
    expect(checkCompat(withLayer({ tt: 3 }), ["ios", "web"])[0]?.platforms).toEqual(["ios"]);
  });

  it("warns about things that play slowly", () => {
    const layers = Array.from({ length: 5 }, (_, i) => ({ nm: `${i}`, ty: 4, tt: 1 }));
    expect(describeCompat(checkCompat({ ...lottie, layers }))).toMatch(/android, react-native: 5 masks.*\[slow\]/);
  });

  it("looks inside nested compositions and at separate pictures", () => {
    const nested = { ...lottie, assets: [{ id: "c", layers: [{ nm: "deep", ty: 4, tt: 4 }] }, { id: "p", p: "img.png", u: "images/" }] };
    expect(checkCompat(nested, ["ios"])).toMatchObject([{ layers: ["deep"] }, { message: expect.stringMatching(/img\.png is a separate file/) }]);
  });
});

describe("toDotLottie", () => {
  it("packs the animation with a manifest", () => {
    const files = unzipSync(toDotLottie(lottie, { id: "My check!" }));
    expect(Object.keys(files)).toEqual(["manifest.json", "animations/My-check-.json"]);
    expect(JSON.parse(strFromU8(files["manifest.json"]!))).toMatchObject({ version: "1.0", animations: [{ id: "My-check-" }] });
    expect(JSON.parse(strFromU8(files["animations/My-check-.json"]!))).toEqual(lottie);
  });

  it("gives the same file every time, smaller than the JSON", () => {
    expect(Buffer.from(toDotLottie(lottie)).equals(toDotLottie(lottie))).toBe(true);
    expect(toDotLottie(lottie).length).toBeLessThan(JSON.stringify(lottie).length);
  });
});
