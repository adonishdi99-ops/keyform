import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { compileToLottie } from "@keyform/lottie";
import { BrowserRenderer, NativeRenderer, NativeStartError, browserCandidates, createRenderer, findNativeBinary, type FrameRenderer } from "../src/index.js";
import { importSvg } from "@keyform/svg";
import { loadFonts } from "@keyform/svg/node";
import { applyPreset, toDataUri } from "@keyform/core";
import { pictureScene, splitPicture } from "@keyform/image";
import { decodeImage, encodePng } from "@keyform/image/node";
import checkmark from "../../../examples/checkmark.keyform.json";

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
const size = (png: Buffer) => [png.readUInt32BE(16), png.readUInt32BE(20)];
const lottie = compileToLottie(checkmark);

const engines: [string, () => FrameRenderer, boolean][] = [
  ["native", () => new NativeRenderer(), !findNativeBinary()],
  ["browser", () => new BrowserRenderer(), false],
];

describe.each(engines)("%s renderer", (_name, make, skip) => {
  const renderer = skip ? undefined : make();
  afterAll(() => renderer?.close());

  it.skipIf(skip)("renders a frame at the animation's size", async () => {
    const png = await renderer!.renderFrame(lottie, 0.6);
    expect(png.subarray(0, 4)).toEqual(PNG);
    expect(size(png)).toEqual([200, 200]);
  });

  it.skipIf(skip)("applies width and scale", async () => {
    const png = await renderer!.renderFrame(lottie, 0.6, { width: 100, scale: 2 });
    expect(size(png)).toEqual([200, 200]);
  });

  it.skipIf(skip)("renders a contact sheet", async () => {
    const png = await renderer!.contactSheet(lottie, { count: 4, columns: 2, width: 100 });
    expect(png.subarray(0, 4)).toEqual(PNG);
    expect(size(png)[0]).toBe(12 + 100 + 12 + 100 + 12);
    // No empty columns when there are fewer frames than columns.
    expect(size(await renderer!.contactSheet(lottie, { count: 1, width: 100 }))[0]).toBe(12 + 100 + 12);
  });

  it.skipIf(skip)("shows the last frame at and past the end", async () => {
    const [last, end, past] = [1.2 - 1 / 60, 1.2, 99].map((t) => renderer!.renderFrame(lottie, t));
    expect((await end!).equals(await last!)).toBe(true);
    expect((await past!).equals(await last!)).toBe(true);
  });

  it.skipIf(skip)("takes checker, none or a hex color as background, and fractional widths", async () => {
    const [standard, checker, none] = [undefined, "checker", "none"].map((background) => renderer!.renderFrame(lottie, 0.6, { background }));
    expect((await checker!).equals(await standard!)).toBe(true);
    expect((await none!).equals(await standard!)).toBe(false);
    await expect(renderer!.renderFrame(lottie, 0.6, { background: "red; }</style>" })).rejects.toThrow(/must be checker, none, or a hex color/);
    expect(size(await renderer!.renderFrame(lottie, 0.6, { width: 33.4 }))).toEqual([33, 33]);
  });

  it.skipIf(skip)("draws an empty scene", async () => {
    const empty = compileToLottie({ keyform: 1, size: [20, 10], duration: 1, layers: [] });
    expect(size(await renderer!.renderFrame(empty, 0))).toEqual([20, 10]);
  });
}, 60_000);

describe("NativeRenderer errors", () => {
  it.skipIf(!findNativeBinary())("reports the binary's error message", async () => {
    await expect(new NativeRenderer().renderFrame({ layers: [] }, 0)).rejects.toThrow(/invalid Lottie/);
  });
});

describe("NativeRenderer process", () => {
  it.skipIf(process.platform === "win32")("survives a binary that quits before reading its input", async () => {
    // Bigger than a pipe's buffer, so the write is still going when the binary exits.
    const big = { ...lottie, padding: "x".repeat(5_000_000) };
    await expect(new NativeRenderer("/bin/false").renderFrame(big, 0)).rejects.toThrow(/exited with code 1/);
  });

  it("reports a KEYFORM_RENDER_BIN that isn't there", () => {
    vi.stubEnv("KEYFORM_RENDER_BIN", "/nope/keyform-render");
    expect(() => createRenderer()).toThrow(/KEYFORM_RENDER_BIN points at/);
    vi.unstubAllEnvs();
  });
});

describe("createRenderer", () => {
  it("picks native when built, browser otherwise", () => {
    expect(createRenderer().engine).toBe(findNativeBinary() ? "native" : "browser");
    expect(createRenderer("browser").engine).toBe("browser");
  });
});

describe("a native renderer this computer won't run", () => {
  // Not a program, so starting it fails, as it does when Windows' Smart App Control blocks it.
  const dir = mkdtempSync(join(tmpdir(), "keyform-blocked-"));
  const blocked = join(dir, "keyform-render.exe");
  writeFileSync(blocked, "not a program", { mode: 0o644 });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("falls back to the browser, also for frames drawn at the same time", async () => {
    vi.stubEnv("KEYFORM_RENDER_BIN", blocked);
    const renderer = createRenderer();
    vi.unstubAllEnvs();
    try {
      expect(renderer.engine).toBe("native");
      const images = await Promise.all([renderer.renderFrame(lottie, 0), renderer.renderFrame(lottie, 0.5), renderer.contactSheet(lottie, { count: 2 })]);
      for (const png of images) expect(png.subarray(0, 4)).toEqual(PNG);
      expect(renderer.engine).toBe("browser");
    } finally {
      await renderer.close();
    }
  }, 60_000);

  it("says so when native was asked for", async () => {
    await expect(new NativeRenderer(blocked).renderFrame(lottie, 0)).rejects.toThrow(/couldn't start/);
    // Some failures are thrown by spawn itself.
    await expect(new NativeRenderer("\0").renderFrame(lottie, 0)).rejects.toThrow(NativeStartError);
  });

  it.skipIf(!findNativeBinary())("doesn't hide other errors behind the browser", async () => {
    const renderer = createRenderer();
    await expect(renderer.renderFrame({ layers: [] }, 0)).rejects.toThrow(/invalid Lottie/);
    expect(renderer.engine).toBe("native");
  });
});

describe("an imported picture", () => {
  const renderer = createRenderer();
  afterAll(() => renderer.close());
  const src = toDataUri(encodePng({ width: 2, height: 2, data: new Uint8ClampedArray(16).fill(255) }));
  /** Is anything drawn along the edges of the frame at any moment? */
  const touchesEdge = async (preset: "pop-in" | "pulse" | "shake", height: number, margin?: number) => {
    const scene = applyPreset(pictureScene({ src, width: 200, height, margin }), { preset, layers: "picture" });
    const file = compileToLottie(scene);
    for (const t of [0.1, 0.2, 0.3, 0.4, 0.5]) {
      const { data, width: w, height: h } = decodeImage(await renderer.renderFrame(file, t, { background: "#000000" }));
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x += y === 0 || y === h - 1 ? 1 : w - 1) if (data[(y * w + x) * 4]! > 8) return true;
    }
    return false;
  };

  it.each(["pop-in", "pulse", "shake"] as const)("has room for %s", async (preset) => {
    for (const height of [60, 350]) expect(await touchesEdge(preset, height)).toBe(false);
    expect(await touchesEdge(preset, 200, 0)).toBe(true);
  }, 60_000);

  const oval = (a: number, b: number) => (x: number, y: number) => Math.hypot(x / a, y / b) < 1;
  const square = (r: number) => (x: number, y: number) => Math.max(Math.abs(x), Math.abs(y)) < r;
  it.each([
    ["a circle in a circle", oval(52, 52), oval(16, 16), 4],
    ["an oval in an oval", oval(80, 52), oval(30, 16), 4],
    ["a circle in a square", square(52), oval(16, 16), 2],
    ["a square in a circle", oval(52, 52), square(16), 2],
  ])("keeps the hole in a part: %s", async (_name, outside, hole, arcs) => {
    const SIZE = 1000; // big enough for the hole not to become a part of its own
    const data = new Uint8ClampedArray(SIZE * SIZE * 4);
    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++) {
        // Soft edges, as real pictures have.
        let dark = 0;
        for (const i of [0.125, 0.375, 0.625, 0.875]) {
          for (const j of [0.125, 0.375, 0.625, 0.875]) {
            const [u, v] = [x - SIZE / 2 + i, y - SIZE / 2 + j];
            if (outside(u, v) && !hole(u, v)) dark += 1 / 16;
          }
        }
        data.set([250 - 230 * dark, 243 - 213 * dark, 224 - 164 * dark, 255], (y * SIZE + x) * 4);
      }
    }
    const split = splitPicture({ width: SIZE, height: SIZE, data })!;
    expect(split.parts).toHaveLength(2);
    expect(split.svg.match(/A[\d.]+ [\d.]+ 0 1 [01]/g)).toHaveLength(arcs); // two for each circle or oval
    const { scene } = importSvg(split.svg);
    const frame = decodeImage(await renderer.renderFrame(compileToLottie(scene), 0, { width: SIZE }));
    expect([frame.width, frame.height]).toEqual([SIZE, SIZE]);
    const red = (x: number, y: number) => frame.data[(y * SIZE + x) * 4]!;
    expect(red(500, 500)).toBeGreaterThan(230); // the background, through the hole
    expect(red(500, 466)).toBeLessThan(40); // the part itself
    expect(red(20, 20)).toBeGreaterThan(230);
  }, 60_000);
});

describe("browserCandidates", () => {
  it("tries installed Chrome, then Edge, then Playwright's Chromium", () => {
    expect(browserCandidates().map((c) => c.name)).toEqual(["Google Chrome", "Microsoft Edge", "Playwright's Chromium"]);
    expect(browserCandidates()[1]!.options).toEqual({ channel: "msedge" });
  });

  it("uses only an explicit path when one is given", () => {
    expect(browserCandidates("C:\\\\Chrome\\\\chrome.exe")).toEqual([
      { name: "C:\\\\Chrome\\\\chrome.exe", options: { executablePath: "C:\\\\Chrome\\\\chrome.exe" } },
    ]);
  });
});

describe("BrowserRenderer browser", () => {
  it("shares one browser between simultaneous renders, and starts again after closing", async () => {
    const r = new BrowserRenderer();
    const launch = vi.spyOn(r as unknown as { launch: () => Promise<unknown> }, "launch");
    await Promise.all([r.renderFrame(lottie, 0), r.renderFrame(lottie, 0.5)]);
    expect(launch).toHaveBeenCalledTimes(1);
    await r.close();
    await r.renderFrame(lottie, 0);
    expect(launch).toHaveBeenCalledTimes(2);
    await r.close();
  });
});

describe("BrowserRenderer errors", () => {
  it("names the bad path", async () => {
    const r = new BrowserRenderer({ executablePath: "/nope/chrome" });
    await expect(r.renderFrame(lottie, 0)).rejects.toThrow(/Couldn't start the browser at KEYFORM_CHROMIUM \(\/nope\/chrome\)/);
    await r.close();
  });
});

// Both engines should draw everything the SVG importer makes the same way.
describe.skipIf(!findNativeBinary())("native and browser renderers agree", () => {
  const browser = new BrowserRenderer();
  afterAll(() => browser.close());
  // Left half red, right half blue.
  const pixels = Array.from({ length: 80 * 40 }, (_, i) => (i % 80 < 40 ? [255, 0, 0, 255] : [0, 0, 255, 255])).flat();
  const picture = toDataUri(encodePng({ width: 80, height: 40, data: new Uint8ClampedArray(pixels) }));
  const stops = '<stop stop-color="#f00"/><stop offset="1" stop-color="#00f" stop-opacity=".2"/>';

  it.each([
    ["linear gradients", `<linearGradient id="a" x2="1" y2="1">${stops}</linearGradient><rect width="100" height="60" fill="url(#a)"/>`],
    ["radial gradients", `<radialGradient id="a">${stops}</radialGradient><circle cx="50" cy="50" r="40" fill="url(#a)"/>`],
    ["gradient strokes", `<linearGradient id="a">${stops}</linearGradient><circle cx="50" cy="50" r="35" fill="none" stroke="url(#a)" stroke-width="12"/>`],
    ["dashes", '<path d="M10 50H90" stroke="#000" stroke-width="8" stroke-dasharray="12 6 4" stroke-dashoffset="3"/>'],
    ["stretched, turned pictures", `<image href="${picture}" x="30" y="10" width="40" height="60" preserveAspectRatio="none" transform="rotate(20 50 50)"/>`],
    ["clip paths", '<clipPath id="c"><circle cx="50" cy="50" r="30"/></clipPath><g clip-path="url(#c)"><rect width="50" height="100" fill="red"/><rect x="50" width="50" height="100"/></g>'],
    ["fading masks", '<linearGradient id="a"><stop stop-color="#fff"/><stop offset="1"/></linearGradient><mask id="m"><rect width="100" height="100" fill="url(#a)"/></mask><rect width="100" height="100" fill="red" mask="url(#m)"/>'],
    ["text", '<text x="50" y="60" text-anchor="middle" font-family="Inter" font-weight="700" font-size="30">Hey</text>'],
  ])("on %s", async (_name, body) => {
    const { scene } = importSvg(`<svg viewBox="0 0 100 100">${body}</svg>`, { fonts: loadFonts() });
    const file = compileToLottie(scene);
    const [a, b] = (await Promise.all([new NativeRenderer(), browser].map((r) => r.renderFrame(file, 0, { background: "#ffffff" })))).map(decodeImage);
    let different = 0;
    let drawn = 0;
    for (let i = 0; i < a!.data.length; i += 4) {
      const gap = (p: ArrayLike<number>) => Math.max(...[0, 1, 2].map((c) => Math.abs(a!.data[i + c]! - p[c]!)));
      if (gap([...b!.data.subarray(i, i + 3)]) > 60) different++;
      if (gap([255, 255, 255]) > 60) drawn++;
    }
    expect(drawn).toBeGreaterThan(200);
    // Edges are smoothed a little differently, and ThorVG rounds pictures to whole pixels.
    expect(different / 10_000).toBeLessThan(0.04);
  });
}, 60_000);
