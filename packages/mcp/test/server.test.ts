import { mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../src/index.js";
import { decodeImage, encodePng } from "@keyform/image/node";
import checkmark from "../../../examples/checkmark.keyform.json";

let root: string;
let client: Client;
let close: () => Promise<void>;

type Content = { type: string; text?: string; data?: string; mimeType?: string };
type Result = { content: Content[]; isError?: boolean };

const call = async (name: string, args: Record<string, unknown> = {}) =>
  (await client.callTool({ name, arguments: args })) as Result;
const textOf = (r: Result) => r.content.filter((c) => c.type === "text").map((c) => c.text).join("\n");

beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), "keyform-mcp-"));
  const created = createServer({ root });
  close = created.close;
  const [a, b] = InMemoryTransport.createLinkedPair();
  await created.server.connect(a);
  client = new Client({ name: "test", version: "0" });
  await client.connect(b);
});

afterAll(async () => {
  await client.close();
  await close();
  await rm(root, { recursive: true, force: true });
});

describe("keyform MCP server", () => {
  it("lists its tools and gives instructions", async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      "apply_preset",
      "check_compat",
      "edit_scene",
      "export_lottie",
      "guide",
      "import_image",
      "import_svg",
      "read_scene",
      "render_contact_sheet",
      "render_frame",
      "render_parts",
      "validate_scene",
      "write_scene",
    ]);
    expect(client.getInstructions()).toMatch(/render_contact_sheet/);
  });

  // Directories such as Glama grade this, and agents pick tools by it.
  it("explains every tool and every option", async () => {
    const { tools } = await client.listTools();
    for (const tool of tools) {
      expect(tool.description, tool.name).toBeTruthy();
      for (const [option, schema] of Object.entries(tool.inputSchema.properties ?? {})) {
        expect((schema as { description?: string }).description, `${tool.name}.${option}`).toBeTruthy();
      }
    }
  });

  it("serves the guide", async () => {
    const r = await call("guide");
    expect(textOf(r)).toMatch(/out-back/);
    expect(textOf(r)).toMatch(/Keyform scene format/);
    expect(textOf(r)).toMatch(/- pop-in \(0.45s\)/);
  });

  it("writes, reads and validates a scene", async () => {
    const w = await call("write_scene", { path: "anims/check.keyform.json", scene: checkmark });
    expect(w.isError).toBeFalsy();
    expect(textOf(w)).toMatch(/2 layers, bottom to top: circle \(shape, ellipse\), check \(shape, path, parent circle\)/);
    const saved = JSON.parse(await readFile(path.join(root, "anims/check.keyform.json"), "utf8"));
    expect(saved.layers).toHaveLength(2);
    expect(textOf(await call("read_scene", { path: "anims/check.keyform.json" }))).toMatch(/"keyform": 1/);
    expect(textOf(await call("validate_scene", { path: "anims/check.keyform.json" }))).toMatch(/^Valid/);
  });

  it("does not save an invalid scene", async () => {
    const r = await call("write_scene", { path: "bad.keyform.json", scene: { ...checkmark, duration: -1 } });
    expect(r.isError).toBe(true);
    expect(textOf(r)).toMatch(/Not saved[\s\S]*duration/);
    await expect(readFile(path.join(root, "bad.keyform.json"))).rejects.toThrow();
  });

  it("edits a scene", async () => {
    const r = await call("edit_scene", {
      path: "anims/check.keyform.json",
      ops: [{ op: "update_layer", id: "circle", set: { fill: { color: "#3b82f6" } } }],
    });
    expect(textOf(r)).toMatch(/Applied 1 edit/);
    const saved = JSON.parse(await readFile(path.join(root, "anims/check.keyform.json"), "utf8"));
    expect(saved.layers[0].fill.color).toBe("#3b82f6");
  });

  it("reports failed edits without saving", async () => {
    const r = await call("edit_scene", { path: "anims/check.keyform.json", ops: [{ op: "remove_layer", id: "ghost" }] });
    expect(r.isError).toBe(true);
    expect(textOf(r)).toMatch(/ops\[0\]\.id: no layer "ghost"/);
  });

  it("applies presets", async () => {
    await call("write_scene", {
      path: "dots.keyform.json",
      scene: {
        keyform: 1,
        size: [120, 40],
        duration: 1,
        layers: [0, 1, 2].map((i) => ({
          id: `dot${i}`,
          type: "shape",
          shapes: [{ type: "ellipse", center: [30 + i * 30, 20], size: [12, 12] }],
          fill: { color: "#6366f1" },
        })),
      },
    });
    const r = await call("apply_preset", { path: "dots.keyform.json", preset: "pop-in", layers: ["dot0", "dot1", "dot2"], stagger: 0.1 });
    expect(textOf(r)).toMatch(/Applied pop-in to dot0, dot1, dot2/);
    const saved = JSON.parse(await readFile(path.join(root, "dots.keyform.json"), "utf8"));
    expect(saved.layers[2].transform.scale[0].t).toBe(0.2);
    expect(saved.layers[2].transform.anchor).toEqual([90, 20]);
  });

  it("explains preset errors", async () => {
    const r = await call("apply_preset", { path: "dots.keyform.json", preset: "draw-on", layers: "dot0" });
    expect(r.isError).toBe(true);
    expect(textOf(r)).toMatch(/- draw-on: draw-on needs a shape layer with a stroke/);
  });

  it("imports an SVG file and refuses to overwrite by accident", async () => {
    await writeFile(path.join(root, "icon.svg"), '<svg viewBox="0 0 24 24"><g id="icon"><circle cx="12" cy="12" r="10" fill="#f59e0b"/></g><text y="9">x</text><foreignObject/></svg>');
    const r = await call("import_svg", { path: "icon.keyform.json", svg_path: "icon.svg", width: 96 });
    expect(textOf(r)).toMatch(/Imported into icon\.keyform\.json[\s\S]*96×96[\s\S]*icon \(null\), circle-1 \(shape, path, parent icon\), text-1/);
    expect(textOf(r)).toMatch(/<foreignObject> is not supported/);
    const again = await call("import_svg", { path: "icon.keyform.json", svg_path: "icon.svg" });
    expect(textOf(again)).toMatch(/already exists/);
    const inline = await call("import_svg", { path: "icon.keyform.json", svg_text: '<svg viewBox="0 0 10 10"><rect width="10" height="10"/></svg>', overwrite: true });
    expect(inline.isError).toBeFalsy();
    expect(textOf(await call("import_svg", { path: "x.keyform.json" }))).toMatch(/exactly one of svg_path or svg_text/);
  });

  it("renders a frame and a contact sheet as PNG images", async () => {
    for (const r of [
      await call("render_frame", { path: "anims/check.keyform.json", time: 0.6 }),
      await call("render_contact_sheet", { path: "anims/check.keyform.json", count: 4 }),
    ]) {
      expect(r.isError).toBeFalsy();
      const img = r.content.find((c) => c.type === "image")!;
      expect(img.mimeType).toBe("image/png");
      expect(Buffer.from(img.data!, "base64").subarray(1, 4).toString()).toBe("PNG");
    }
  });

  it("exports Lottie JSON", async () => {
    const r = await call("export_lottie", { path: "anims/check.keyform.json" });
    expect(textOf(r)).toMatch(/Exported anims\/check\.lottie\.json/);
    const lottie = JSON.parse(await readFile(path.join(root, "anims/check.lottie.json"), "utf8"));
    expect(lottie).toMatchObject({ fr: 60, w: 200, h: 200, op: 72 });
  });

  it("exports .lottie, and says what won't play", async () => {
    const r = await call("export_lottie", { path: "anims/check.keyform.json", out: "check.lottie" });
    expect(textOf(r)).toMatch(/Exported check\.lottie[\s\S]*No known problems on web/);
    expect((await readFile(path.join(root, "check.lottie"))).subarray(0, 2).toString()).toBe("PK");
    expect((await call("export_lottie", { path: "anims/check.keyform.json", out: "check.lottie" })).isError).toBeFalsy();
    await writeFile(path.join(root, "mine.lottie"), "not a zip");
    expect(textOf(await call("export_lottie", { path: "anims/check.keyform.json", out: "mine.lottie" }))).toMatch(/isn't a Lottie file/);
  });

  it("checks scenes and other Lottie files for compatibility", async () => {
    expect(textOf(await call("check_compat", { path: "anims/check.keyform.json" }))).toMatch(/No known problems/);
    await writeFile(path.join(root, "other.json"), JSON.stringify({ v: "5", fr: 30, ip: 0, op: 9, w: 9, h: 9, layers: [{ nm: "glow", ty: 4, tt: 3 }] }));
    expect(textOf(await call("check_compat", { path: "other.json" }))).toMatch(/ios, android, react-native: brightness.*\(glow\)/);
    expect(textOf(await call("check_compat", { path: "other.json", platforms: ["web"] }))).toBe("No known problems on web.");
    expect(textOf(await call("check_compat", { path: "mine.lottie" }))).toMatch(/isn't a Lottie file/);
  });

  describe("pictures", () => {
    const pixels = (width: number, height: number) => {
      const data = new Uint8ClampedArray(width * height * 4).fill(255);
      for (let y = height / 4; y < (height * 3) / 4; y++) for (let x = width / 4; x < (width * 3) / 4; x++) data.set([220, 30, 60, 255], (y * width + x) * 4);
      return { width, height, data };
    };
    const scene = async (name: string) => JSON.parse(await readFile(path.join(root, name), "utf8"));

    it("imports a picture as it is, animates and renders it", async () => {
      await writeFile(path.join(root, "logo.png"), encodePng(pixels(80, 40)));
      const r = await call("import_image", { path: "pics/logo.keyform.json", image_path: "logo.png", split: false });
      expect(textOf(r)).toMatch(/92×52[\s\S]*picture \(image\)/);
      expect((await scene("pics/logo.keyform.json")).layers[0].src).toBe("../logo.png");
      expect((await call("apply_preset", { path: "pics/logo.keyform.json", preset: "pop-in", layers: "picture" })).isError).toBeFalsy();
      const frame = await call("render_frame", { path: "pics/logo.keyform.json", time: 1, background: "#000000" });
      const drawn = decodeImage(Buffer.from(frame.content.find((c) => c.type === "image")!.data!, "base64"));
      const middle = ((drawn.height >> 1) * drawn.width + (drawn.width >> 1)) * 4;
      expect([...drawn.data.subarray(middle, middle + 3)].map((v, i) => Math.abs(v - [220, 30, 60][i]!) < 4)).toEqual([true, true, true]);
      expect(textOf(await call("export_lottie", { path: "pics/logo.keyform.json" }))).toMatch(/Exported/);
    });

    it("cuts out the background into a new file, without touching yours", async () => {
      const r = await call("import_image", { path: "cut.keyform.json", image_path: "logo.png", remove_background: true });
      expect(textOf(r)).toMatch(/adjusted copy as cut\.picture\.png[\s\S]*Removed the #ffffff background/);
      expect((await scene("cut.keyform.json")).layers[0].src).toBe("cut.picture.png");
      expect(decodeImage(await readFile(path.join(root, "cut.picture.png"))).data[3]).toBe(0);
      expect(decodeImage(await readFile(path.join(root, "logo.png"))).data[3]).toBe(255);
    });

    it("takes a design apart and brings it in part by part", async () => {
      const r = await call("import_image", { path: "parts.keyform.json", image_path: "logo.png", split: true });
      expect(textOf(r)).toMatch(/Split logo\.png into 2 parts[\s\S]*- background: #ffffff[\s\S]*- red-1: #dc1e3c, /);
      expect(textOf(r)).toMatch(/The picture shows which part is what/);
      const [sheet, ...more] = r.content.filter((c) => c.type === "image");
      expect(more).toEqual([]);
      const seen = decodeImage(Buffer.from(sheet!.data!, "base64"));
      expect([seen.width, seen.height]).toEqual([482, 148]);
      const at = (x: number, y: number) => [...seen.data.subarray((y * seen.width + x) * 4, (y * seen.width + x) * 4 + 3)];
      const near = (a: number[], b: number[]) => a.every((v, i) => Math.abs(v - b[i]!) < 6);
      // Everything; the background alone, with the red part missing; and the red part alone, on a faded background.
      expect(near(at(83, 64), [220, 30, 60]), String(at(83, 64))).toBe(true);
      expect(near(at(241, 64), [255, 255, 255]), String(at(241, 64))).toBe(true);
      expect(near(at(399, 64), [220, 30, 60]), String(at(399, 64))).toBe(true);
      const faded = at(399, 30);
      expect(near(faded, [164, 168, 175]), String(faded)).toBe(true);
      const e = await call("edit_scene", { path: "parts.keyform.json", ops: [{ op: "assemble" }] });
      expect(e.isError).toBeFalsy();
      const saved = await scene("parts.keyform.json");
      expect(saved.duration).toBeGreaterThan(2);
      expect(saved.layers.find((l: { id: string }) => l.id === "red-1").transform.opacity).toHaveLength(2);
    });

    it("shows parts where they land, even when they start out of sight", async () => {
      const [before, after] = ["parts.keyform.json", "still.keyform.json"];
      await call("import_image", { path: after, image_path: "logo.png", split: true });
      const pixels = async (file: string) => {
        const r = await call("render_parts", { path: file });
        expect(textOf(r)).toMatch(/with its id under it/);
        return decodeImage(Buffer.from(r.content.find((c) => c.type === "image")!.data!, "base64")).data;
      };
      expect(Buffer.compare(Buffer.from(await pixels(before)), Buffer.from(await pixels(after)))).toBe(0);
    });

    it("refuses missing files, other formats and overwriting", async () => {
      expect(textOf(await call("import_image", { path: "x.keyform.json", image_path: "gone.png" }))).toMatch(/Can't read "gone\.png"/);
      expect(textOf(await call("import_image", { path: "x.keyform.json", image_path: "icon.svg" }))).toMatch(/not a PNG or JPEG/);
      expect(textOf(await call("import_image", { path: "cut.keyform.json", image_path: "logo.png" }))).toMatch(/already exists/);
      expect(textOf(await call("import_image", { path: "x.keyform.json", image_path: "../logo.png" }))).toMatch(/outside the workspace/);
    });

    it("doesn't read pictures outside the workspace", async () => {
      const layers = [{ id: "p", type: "image", src: "../../secret.png", size: [9, 9] }];
      await call("write_scene", { path: "sneaky.keyform.json", scene: { keyform: 1, size: [9, 9], duration: 1, layers } });
      expect(textOf(await call("render_frame", { path: "sneaky.keyform.json", time: 0 }))).toMatch(/outside the workspace/);
    });
  });

  it("stays inside the workspace", async () => {
    const r = await call("write_scene", { path: "../escape.keyform.json", scene: checkmark });
    expect(r.isError).toBe(true);
    expect(textOf(r)).toMatch(/outside the workspace/);
    const e = await call("export_lottie", { path: "anims/check.keyform.json", out: "/tmp/elsewhere.json" });
    expect(textOf(e)).toMatch(/outside the workspace/);
  });

  it.skipIf(process.platform === "win32")("doesn't follow links out of the workspace", async () => {
    const outside = await mkdtemp(path.join(tmpdir(), "keyform-outside-"));
    await symlink(outside, path.join(root, "link"));
    await symlink(path.join(outside, "new.keyform.json"), path.join(root, "dangling.keyform.json"));
    expect(textOf(await call("write_scene", { path: "link/x.keyform.json", scene: checkmark }))).toMatch(/outside the workspace/);
    expect((await call("write_scene", { path: "dangling.keyform.json", scene: checkmark })).isError).toBe(true);
    await rm(outside, { recursive: true });
  });

  it("keeps every edit when several arrive at once", async () => {
    const dot = (id: string) => ({ id, type: "shape", shapes: [{ type: "ellipse", center: [5, 5], size: [4, 4] }], fill: { color: "#000" } });
    const ids = ["a", "b", "c", "d", "e"];
    await call("write_scene", { path: "busy.keyform.json", scene: { keyform: 1, size: [10, 10], duration: 1, layers: ids.map(dot) } });
    await Promise.all(ids.map((id) => call("apply_preset", { path: "busy.keyform.json", preset: "fade-in", layers: id })));
    const saved = JSON.parse(await readFile(path.join(root, "busy.keyform.json"), "utf8"));
    expect(saved.layers.filter((l: any) => l.transform?.opacity)).toHaveLength(5);
  });

  it("rejects misspelled arguments", async () => {
    const r = await call("apply_preset", { path: "dots.keyform.json", preset: "spin", layers: "dot0", delay: 1 });
    expect(r.isError).toBe(true);
    expect(textOf(r)).toMatch(/delay/);
  });

  it("re-exports over a Lottie file, but not over anything else", async () => {
    const out = "anims/again.json";
    expect((await call("export_lottie", { path: "anims/check.keyform.json", out })).isError).toBeFalsy();
    expect((await call("export_lottie", { path: "anims/check.keyform.json", out })).isError).toBeFalsy();
    await writeFile(path.join(root, "package.json"), '{"name":"app"}');
    expect(textOf(await call("export_lottie", { path: "anims/check.keyform.json", out: "package.json" }))).toMatch(/isn't a Lottie file/);
    expect(await readFile(path.join(root, "package.json"), "utf8")).toBe('{"name":"app"}');
  });

  it("only writes scene files and .json exports", async () => {
    expect(textOf(await call("write_scene", { path: "notes.txt", scene: checkmark }))).toMatch(/must end in \.keyform\.json/);
    expect(textOf(await call("export_lottie", { path: "anims/check.keyform.json", out: "x.keyform.json" }))).toMatch(/Output must end/);
  });

  it("explains broken files", async () => {
    await writeFile(path.join(root, "broken.keyform.json"), "{ nope");
    expect(textOf(await call("read_scene", { path: "broken.keyform.json" }))).toMatch(/not valid JSON/);
    expect(textOf(await call("render_frame", { path: "missing.keyform.json", time: 0 }))).toMatch(/No scene at/);
  });
});
