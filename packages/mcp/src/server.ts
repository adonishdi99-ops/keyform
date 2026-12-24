import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import path from "node:path";
import {
  applyOps,
  Color,
  EASING_NAMES,
  embedImages,
  PRESETS,
  PresetRequest,
  SceneOp,
  shortenImages,
  validateScene,
  type Scene,
  type SceneIssue,
} from "@keyform/core";
import { pictureScene, splitPicture } from "@keyform/image";
import { decodeImage, preparePicture } from "@keyform/image/node";
import { checkCompat, compileToLottie, describeCompat, PLATFORM_NAMES, toDotLottie, type LottieJSON, type Platform } from "@keyform/lottie";
import { createRenderer, type FrameRenderer } from "@keyform/renderer";
import { importSvg, type FontSet } from "@keyform/svg";
import { loadFonts } from "@keyform/svg/node";
import { PARTS_BACKDROP, partsSheet } from "./parts.js";
import { SCENE_EXT, Workspace } from "./workspace.js";

export interface ServerOptions {
  /** Folder the server reads and writes in. Default: the current directory. */
  root?: string;
  /** Renderer to use. Default: native if built, else browser. */
  renderer?: FrameRenderer;
}

/** The path every tool for an existing scene takes. */
const scenePath = z.string().describe(`An existing scene in the workspace, ending in ${SCENE_EXT}`);

const VERSION = (JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string }).version;

const INSTRUCTIONS = `Keyform makes Lottie animations from scenes: readable JSON files ending in ${SCENE_EXT}.
Workflow:
1. Call guide once to learn the scene format.
2. Create a scene with write_scene (draw the shapes at rest first), or start from an existing SVG with import_svg, or from a picture (PNG, JPG) with import_image, which takes designs apart into movable parts.
   Names like dark-blue-14 don't say what a part is: look at render_parts, which shows every part with its id, before you pick the one someone means.
   Add motion with edit_scene's assemble op (a whole entrance at once) or apply_preset (pop-in, slide-in, draw-on, stagger...) and fine-tune with edit_scene, or write keyframes yourself.
3. After every change, call render_contact_sheet and look at the frames. Check timing, spacing and that nothing is cut off. Use render_frame to inspect one moment closely.
4. When it looks right, call export_lottie. It also reports anything that won't play on web, iOS or Android.`;

/** The published package carries its own copy of the guide; in the repository it's in docs/. */
const GUIDE_PATHS = ["../docs/SCENE-FORMAT.md", "../../../docs/SCENE-FORMAT.md"].map((p) => fileURLToPath(new URL(p, import.meta.url)));

function guideText(): string {
  const file = GUIDE_PATHS.find((p) => existsSync(p));
  const format = file ? readFileSync(file, "utf8") : "(The scene format document is missing from this install.)";
  return [
    INSTRUCTIONS,
    "",
    `Easing names: ${EASING_NAMES.join(", ")}`,
    "",
    "Tips:",
    "- Design in the scene's own pixel coordinates. Keep shapes inside the canvas with some margin.",
    "- To scale or rotate around a shape's center, set transform.anchor and transform.position to that center.",
    "- Use out-back for things appearing with a bounce, out-cubic for smooth arrivals, in-cubic for exits.",
    "- Stagger related elements by 0.05-0.1s so motion reads as one gesture.",
    "- Most UI animations are 0.3-1.5s long. A logo or illustration can take 1.5-3s, and should then hold still for about a second.",
    "- One bounce of the whole picture looks cheap. Move the parts: big shapes first, then what sits on them, details last, overlapping in time.",
    "- For a whole drawing, start with edit_scene {\"op\":\"assemble\"} and adjust from there.",
    "- To move or fade several layers as one, parent them to a null layer and animate that.",
    "",
    "Presets (apply_preset):",
    ...Object.entries(PRESETS).map(([name, p]) => `- ${name} (${p.duration}s): ${p.about}`),
    "All presets take layers (one id, or several with stagger), start, duration and ease.",
    "",
    format,
  ].join("\n");
}

export function createServer(opts: ServerOptions = {}): { server: McpServer; close: () => Promise<void> } {
  const ws = new Workspace(opts.root ?? process.cwd());
  let renderer = opts.renderer;
  const getRenderer = () => (renderer ??= createRenderer());
  let fonts: FontSet | undefined;
  const getFonts = () => (fonts ??= loadFonts());
  /** Make sure a new scene doesn't replace one by accident. */
  const checkNew = async (path: string, overwrite: boolean | undefined) => {
    if (!overwrite && (await ws.exists(ws.scenePath(path)))) {
      throw new Error(`"${path}" already exists. Pass overwrite: true to replace it.`);
    }
  };
  /** Every part with its id under it, as a picture. */
  const drawParts = async (path: string, scene: Scene): Promise<CallToolResult> => {
    const sheet = partsSheet(await embed(ws, path, scene), getFonts());
    const png = await getRenderer().renderFrame(sheet.lottie, 0, { width: sheet.width, background: PARTS_BACKDROP });
    const left = sheet.left.length ? ` Too small to be shown: ${sheet.left.join(", ")}.` : "";
    return image(png, `Every part of ${path} up close with its id under it, bottom to top, the rest faded. Ids are only names: go by what you see.${left}`);
  };
  /** Run a tool that touches files: one at a time, with errors turned into replies. */
  const withFiles = (fn: () => Promise<CallToolResult>) => run(() => ws.exclusive(fn));

  const server = new McpServer({ name: "keyform", version: VERSION }, { instructions: INSTRUCTIONS });

  server.registerTool(
    "guide",
    {
      title: "Keyform guide",
      description: "Get the Keyform manual: the scene format, easing names, every preset, and animation tips. Read it once before you write_scene or edit_scene; later calls return the same text. To see what is in an existing scene, use read_scene.",
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () => text(guideText()),
  );

  server.registerTool(
    "write_scene",
    {
      title: "Write scene",
      description: "Save a complete scene that you wrote yourself, as a new file or in place of the one at path, which is replaced without asking. The scene is checked first: if anything is wrong, nothing is saved and you get each problem with its location. To change part of a scene, use edit_scene. To start from a drawing or photo, use import_svg or import_image.",
      inputSchema: z.strictObject({
        path: z.string().describe(`File path inside the workspace, ending in ${SCENE_EXT}`),
        scene: z.record(z.string(), z.unknown()).describe("The full scene. See guide for the format."),
      }),
      annotations: { destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    ({ path, scene }) =>
      withFiles(async () => {
        const result = validateScene(scene);
        if (!result.ok) return notSaved(result.issues);
        await ws.writeScene(path, result.scene);
        return text(`Saved ${path}.\n${describe(result.scene)}\nNext: render_contact_sheet to check it.`);
      }),
  );

  server.registerTool(
    "import_svg",
    {
      title: "Import SVG",
      description:
        "Turn an SVG (a logo, icon or illustration) into a new scene with one static layer per shape. Groups with an id become layers you can animate as a unit. Give exactly one of svg_path or svg_text. Fails if path already exists, unless overwrite is true. The reply lists the layers and anything that couldn't be imported exactly. Then add motion with apply_preset. For a PNG or JPG, use import_image.",
      inputSchema: z.strictObject({
        path: z.string().describe(`New scene path, ending in ${SCENE_EXT}`),
        svg_path: z.string().optional().describe("An .svg file inside the workspace"),
        svg_text: z.string().optional().describe("Or the SVG markup itself"),
        font_path: z.string().optional().describe("A .ttf, .otf or .woff file for the SVG's text. Default: Inter."),
        width: z.number().positive().max(4096).optional().describe("Scene width in pixels. Default: the SVG's width."),
        duration: z.number().positive().optional().describe("Seconds. Default 1; change it later with edit_scene."),
        name: z.string().optional().describe("A title for the animation, saved in the scene. It isn't drawn."),
        overwrite: z.boolean().optional().describe("Replace an existing scene at path. Default false."),
      }),
      annotations: { destructiveHint: true, openWorldHint: false },
    },
    ({ path, svg_path, svg_text, font_path, width, duration, name, overwrite }) =>
      withFiles(async () => {
        if ((svg_path === undefined) === (svg_text === undefined)) throw new Error("Give exactly one of svg_path or svg_text");
        await checkNew(path, overwrite);
        const svg = svg_text ?? (await ws.readText(ws.resolve(svg_path!)));
        const { scene, warnings } = importSvg(svg, { width, duration, name, fonts: font_path ? await customFont(ws, font_path) : getFonts() });
        await ws.writeScene(path, scene);
        const notes = warnings.length ? `\nNot imported exactly:\n${warnings.map((w) => `- ${w}`).join("\n")}` : "";
        return text(`Imported into ${path}.\n${describe(scene)}${notes}\nNext: render_parts to see which layer is what, apply_preset to add motion, then render_contact_sheet.`);
      }),
  );

  server.registerTool(
    "import_image",
    {
      title: "Import image",
      description: [
        "Turn a PNG or JPG into a new scene. Logos, icons, illustrations and other designs are taken apart into separate parts you can animate one by one: plain colors and gradients become sharp vector shapes, richer areas (glass, texture) are cut out of the picture. At rest it looks like the original.",
        "Photos stay whole, as one layer to move, fade, pop or mask.",
        "Returns the parts with their ids, and usually a picture of them. Fails if path already exists, unless overwrite is true. The original picture isn't changed.",
        "Then edit_scene with {\"op\":\"assemble\"} brings all parts in with a motion that suits each one. Look at it and fine-tune. If you have the logo as an SVG, import_svg is more exact.",
      ].join("\n"),
      inputSchema: z.strictObject({
        path: z.string().describe(`New scene path, ending in ${SCENE_EXT}`),
        image_path: z.string().describe("A .png or .jpg file inside the workspace"),
        split: z.boolean().optional().describe("true: take it apart even if it looks like a photo. false: keep it whole. Default: designs are split, photos aren't."),
        parts: z.number().int().min(2).max(100).optional().describe("At most this many parts; the smallest join the ones around them. Default 40."),
        remove_background: z.boolean().optional().describe("Cut away a plain background around the edges, for a logo that will sit on a page. Default false."),
        width: z.number().positive().max(4096).optional().describe("Width to draw the picture at, in pixels. Default: its own, up to 640."),
        margin: z.number().min(0).max(1024).optional().describe("Empty, see-through space around the picture in pixels, so motion isn't cut off at the edges. Default: 8% of its longer side. Use 0 for a picture that should fill the frame. A design that's split with its background fills the frame by default."),
        duration: z.number().positive().optional().describe("Seconds. Default 1; change it later with edit_scene."),
        name: z.string().optional().describe("A title for the animation, saved in the scene. It isn't drawn."),
        overwrite: z.boolean().optional().describe("Replace an existing scene at path. Default false."),
      }),
      annotations: { destructiveHint: true, openWorldHint: false },
    },
    ({ path: target, image_path, split, parts, remove_background, width, margin, duration, name, overwrite }) =>
      withFiles(async () => {
        await checkNew(target, overwrite);
        const file = ws.resolve(image_path);
        const bytes = await ws.readBytes(file);
        const explain = (e: unknown) => new Error(`Can't use "${image_path}": ${(e as Error).message}`);

        if (split !== false) {
          let result;
          try {
            result = splitPicture(decodeImage(bytes), { parts, removeBackground: remove_background, margin, force: split });
          } catch (e) {
            throw explain(e);
          }
          // One part is no better than the picture itself.
          if (result && (split || result.parts.length > 1)) {
            const drawWidth = width ?? Math.min(640, result.width);
            const { scene } = importSvg(result.svg, { width: drawWidth, duration, name });
            await ws.writeScene(target, scene);
            const k = drawWidth / result.width;
            const list = result.parts.map((p) => `- ${p.id}: ${p.color}${p.kind === "picture" ? ", cut from the picture" : ""}, ${Math.round(p.box[2] * k)}×${Math.round(p.box[3] * k)} at ${Math.round((p.box[0] + result.margin) * k)},${Math.round((p.box[1] + result.margin) * k)}`);
            // Without a browser or renderer the import still counts.
            const picture = await drawParts(target, scene).catch(() => null);
            const said = text(
              [
                `Split ${image_path} into ${result.parts.length} parts in ${target}.${result.removedBackground ? ` Removed the ${result.removedBackground} background.` : ""}`,
                `${scene.size[0]}×${scene.size[1]}, ${scene.duration}s. Parts, bottom to top, all inside the group "image":`,
                ...list,
                `${picture ? "The picture shows which part is what." : "Next: render_parts to see which part is what."} Then edit_scene with {"op":"assemble"} for an entrance to build on, or apply_preset. Group parts that belong together under a null layer.`,
              ].join("\n"),
            );
            return picture ? { content: [...picture.content, ...said.content] } : said;
          }
        }

        let picture;
        try {
          picture = preparePicture(bytes, { removeBackground: remove_background });
        } catch (e) {
          throw explain(e);
        }
        let shown = file;
        const notes: string[] = [];
        if (picture.changed) {
          shown = ws.resolve(`${target.slice(0, -SCENE_EXT.length)}.picture.${picture.ext}`);
          if (!overwrite && (await ws.exists(shown))) throw new Error(`"${ws.relative(shown)}" already exists. Pass overwrite: true to replace it.`);
          await ws.write(shown, picture.bytes);
          notes.push(`Saved an adjusted copy as ${ws.relative(shown)} (${picture.width}×${picture.height}).`);
        }
        if (picture.removedBackground) notes.push(`Removed the ${picture.removedBackground} background.`);
        else if (remove_background) notes.push("The background isn't one plain color, so it was left in.");
        const src = path.relative(path.dirname(ws.scenePath(target)), shown).split(path.sep).join("/");
        const scene = pictureScene({ src, width: picture.width, height: picture.height, drawWidth: width, margin, duration, name });
        await ws.writeScene(target, scene);
        return text([`Imported into ${target} as one picture.`, ...notes, describe(scene), "Next: apply_preset to add motion, then render_contact_sheet."].join("\n"));
      }),
  );

  server.registerTool(
    "read_scene",
    {
      title: "Read scene",
      description: "Get what is in a scene file: a one-line summary (size, length, layer ids) and the full JSON. Use it to look up layer ids and current values before edit_scene. Works on a scene with mistakes too, and lists them first. Pictures stored inside the scene are shortened. To see the scene, use render_frame.",
      inputSchema: z.strictObject({ path: scenePath }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ path }) =>
      withFiles(async () => {
        const raw = await ws.readScene(path);
        const result = validateScene(raw);
        const head = result.ok ? describe(result.scene) : `This scene has problems:\n${formatIssues(result.issues)}`;
        // Pictures inside the scene are huge and unreadable, so only their size is shown.
        return text(`${head}\n\n${JSON.stringify(shortenImages(raw).scene, null, 2)}`);
      }),
  );

  server.registerTool(
    "edit_scene",
    {
      title: "Edit scene",
      description: [
        "Change parts of an existing scene and keep the rest: add, update, move or remove layers, or animate the whole drawing. Edits run in order, all or nothing: if one fails or the result isn't valid, the file stays as it was. For one preset on some layers, apply_preset is simpler. To replace the whole scene, use write_scene.",
        "Operations (layers are addressed by id; patches merge objects, replace arrays and values, and null deletes):",
        '- {"op":"add_layer","layer":{...},"above":"id"|"below":"id"|"index":n}  (default: on top)',
        '- {"op":"update_layer","id":"circle","set":{"fill":{"color":"#f00"}}}',
        '- {"op":"remove_layer","id":"circle"}',
        '- {"op":"move_layer","id":"circle","above":"id"|"below":"id"|"index":n}',
        '- {"op":"update_scene","set":{"duration":2}}',
        '- {"op":"apply_preset","preset":"pop-in","layers":"circle","start":0.2}  (same fields as apply_preset)',
        '- {"op":"assemble"}  brings the whole drawing in part by part, choosing a motion for each. Optional: layers, start, duration.',
      ].join("\n"),
      inputSchema: z.strictObject({
        path: scenePath,
        ops: z.array(SceneOp).min(1).describe("The edits, applied in this order"),
      }),
      annotations: { destructiveHint: true, openWorldHint: false },
    },
    ({ path, ops }) =>
      withFiles(async () => {
        const raw = await ws.readScene(path);
        const result = applyOps(raw, ops);
        if (!result.ok) return notSaved(result.issues);
        await ws.writeScene(path, result.scene);
        return text(`Applied ${ops.length} edit${ops.length === 1 ? "" : "s"} to ${path}.\n${describe(result.scene)}`);
      }),
  );

  server.registerTool(
    "apply_preset",
    {
      title: "Apply preset",
      description: [
        "Add a named motion to one or more layers of an existing scene, instead of writing keyframes by hand. Saves the scene. Fails without changing it if a layer doesn't exist or the motion would run past the end of the scene. To bring in a whole drawing at once, use edit_scene with {\"op\":\"assemble\"}.",
        ...Object.entries(PRESETS).map(([name, p]) => `- ${name}: ${p.about}`),
        "Pass several layer ids with stagger to animate them one after another.",
        "Presets replace keyframes in their time window and keep the rest, so they can be combined (e.g. pop-in at 0s, pulse at 1s).",
      ].join("\n"),
      inputSchema: PresetRequest.extend({ path: scenePath, preset: PresetRequest.shape.preset.describe("Which motion to add; each is described above") }),
      annotations: { destructiveHint: true, openWorldHint: false },
    },
    ({ path, ...request }) =>
      withFiles(async () => {
        const raw = await ws.readScene(path);
        const result = applyOps(raw, [{ op: "apply_preset", ...request }]);
        if (!result.ok) return notSaved(result.issues.map((i) => ({ ...i, path: i.path === "ops[0]" ? request.preset : i.path })));
        await ws.writeScene(path, result.scene);
        const ids = typeof request.layers === "string" ? [request.layers] : request.layers;
        return text(`Applied ${request.preset} to ${ids.join(", ")} in ${path}. Next: render_contact_sheet to check the motion.`);
      }),
  );

  server.registerTool(
    "validate_scene",
    {
      title: "Validate scene",
      description: "Check a scene file for mistakes, such as unknown fields, wrong values or missing layers, and list each with its location. Use it after a scene was edited by hand: write_scene, edit_scene and apply_preset already check before saving. It says nothing about how the scene looks (render_contact_sheet) or where it plays (check_compat).",
      inputSchema: z.strictObject({ path: scenePath }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ path }) =>
      withFiles(async () => {
        const result = validateScene(await ws.readScene(path));
        return result.ok ? text(`Valid.\n${describe(result.scene)}`) : text(`Problems:\n${formatIssues(result.issues)}`);
      }),
  );

  const renderStyle = {
    width: z.number().int().min(16).max(2048).optional().describe("Width of each frame in pixels. Default: the scene's own, up to 400 for one frame and 180 in a contact sheet."),
    scale: z.number().min(0.25).max(4).optional().describe("Pixel density. Default 1."),
    background: z
      .union([z.enum(["checker", "none"]), Color])
      .optional()
      .describe('"checker" (default), "none", or a hex color'),
  };

  server.registerTool(
    "render_frame",
    {
      title: "Render frame",
      description: "See one moment of a scene as a PNG image, drawn from the same Lottie that export_lottie writes. Use it to inspect details at a given time. To judge motion and timing, use render_contact_sheet; to find out which layer is which, render_parts. Saves no file.",
      inputSchema: z.strictObject({
        path: scenePath,
        time: z.number().min(0).describe("The moment to show, in seconds from the start"),
        ...renderStyle,
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ path, time, ...style }) =>
      run(async () => {
        const { scene, lottie } = await ws.exclusive(() => compileFile(ws, path));
        const png = await getRenderer().renderFrame(lottie, time, { width: style.width ?? defaultWidth(scene, 400), ...rest(style) });
        const t = Math.min(time, scene.duration);
        return image(png, `${path} at ${t.toFixed(2)}s of ${scene.duration}s`);
      }),
  );

  server.registerTool(
    "render_parts",
    {
      title: "Render parts",
      description: "See which layer is which: a picture of every part up close with its id under it. Use it before animating a part someone describes (\"the needle\"), because ids alone don't tell. Shows each part's shape, not its motion or timing: for those, use render_contact_sheet. Saves no file.",
      inputSchema: z.strictObject({ path: scenePath }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ path }) => run(async () => drawParts(path, await ws.exclusive(() => loadValid(ws, path)))),
  );

  server.registerTool(
    "render_contact_sheet",
    {
      title: "Render contact sheet",
      description: "See a scene's motion as one PNG image: evenly spaced frames in a grid, labeled with their times. Use it after every change to check timing, spacing and that nothing is cut off. Narrow from and to for a closer look at a fast part. For one moment in full size, use render_frame. Saves no file.",
      inputSchema: z.strictObject({
        path: scenePath,
        count: z.number().int().min(1).max(24).optional().describe("Number of frames. Default 8."),
        from: z.number().min(0).optional().describe("Start time in seconds. Default 0."),
        to: z.number().min(0).optional().describe("End time in seconds. Default: the end of the scene."),
        columns: z.number().int().min(1).max(8).optional().describe("Frames per row. Default 4."),
        ...renderStyle,
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ path, count, from, to, columns, ...style }) =>
      run(async () => {
        const { scene, lottie } = await ws.exclusive(() => compileFile(ws, path));
        const png = await getRenderer().contactSheet(lottie, {
          count,
          from,
          to,
          columns,
          width: style.width ?? defaultWidth(scene, 180),
          ...rest(style),
        });
        const span = `${(from ?? 0).toFixed(2)}s to ${(to ?? scene.duration).toFixed(2)}s`;
        return image(png, `${path}: ${count ?? 8} frames from ${span}, left to right, top to bottom.`);
      }),
  );

  server.registerTool(
    "check_compat",
    {
      title: "Check compatibility",
      description:
        "Check what won't play as designed on each Lottie player: web, iOS, Android, React Native and dotLottie. Works on a scene, or on any Lottie .json file. It inspects the file against what each player supports; it doesn't run them. Returns each problem with the players it affects. export_lottie includes the same check, so use this one before exporting, or for a Lottie made elsewhere.",
      inputSchema: z.strictObject({
        path: z.string().describe(`A ${SCENE_EXT} scene, or a Lottie .json file`),
        platforms: z.array(z.enum(PLATFORM_NAMES as [Platform, ...Platform[]])).min(1).optional().describe("Default: all"),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ path, platforms }) =>
      withFiles(async () => {
        const lottie = path.endsWith(SCENE_EXT) ? (await compileFile(ws, path)).lottie : await readLottie(ws, path);
        return text(describeCompat(checkCompat(lottie, platforms), platforms));
      }),
  );

  server.registerTool(
    "export_lottie",
    {
      title: "Export Lottie",
      description: "Compile a scene to a file that apps can play: Lottie JSON, or a smaller .lottie (dotLottie) if out ends in .lottie. Also reports anything that won't play as designed on web, iOS or Android. An earlier Lottie at the output path is replaced; any other file there is left alone and you get an error. This is the last step: look at render_contact_sheet first.",
      inputSchema: z.strictObject({
        path: scenePath,
        out: z.string().optional().describe(`Output path ending in .json or .lottie. Default: the scene path with ${SCENE_EXT} replaced by .lottie.json`),
      }),
      annotations: { destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    ({ path, out }) =>
      withFiles(async () => {
        const { scene, lottie } = await compileFile(ws, path);
        const target = out ?? path.slice(0, -SCENE_EXT.length) + ".lottie.json";
        const packed = target.endsWith(".lottie");
        if (!(packed || target.endsWith(".json")) || target.endsWith(SCENE_EXT)) {
          throw new Error(`Output must end in .json or .lottie, and not ${SCENE_EXT}: "${target}"`);
        }
        const full = ws.resolve(target);
        if ((await ws.exists(full)) && !(packed ? isZip(await ws.readBytes(full)) : isLottie(await ws.readText(full)))) {
          throw new Error(`"${target}" already exists and isn't a Lottie file, so it was left alone. Pick another name.`);
        }
        const data = Buffer.from(packed ? toDotLottie(lottie, { id: scene.name }) : JSON.stringify(lottie));
        await ws.write(full, data);
        return text(
          `Exported ${target} (${(data.length / 1024).toFixed(1)} KB, ${scene.size[0]}×${scene.size[1]}, ${scene.duration}s at ${scene.fps}fps).\n` +
            describeCompat(checkCompat(lottie)),
        );
      }),
  );

  return {
    server,
    close: async () => {
      await renderer?.close();
      await server.close();
    },
  };
}

// ---------- helpers ----------

async function loadValid(ws: Workspace, path: string): Promise<Scene> {
  const result = validateScene(await ws.readScene(path));
  if (!result.ok) throw new Error(`The scene has problems. Fix them first:\n${formatIssues(result.issues)}`);
  return result.scene;
}

/** Load a scene with its pictures and compile it. */
async function compileFile(ws: Workspace, path: string): Promise<{ scene: Scene; lottie: LottieJSON }> {
  const scene = await loadValid(ws, path);
  return { scene, lottie: compileToLottie(await embed(ws, path, scene)) };
}

/** Put a scene's pictures inside it. */
function embed(ws: Workspace, path: string, scene: Scene): Promise<Scene> {
  return embedImages(scene, (src) => ws.readBytes(ws.picturePath(path, src)));
}

async function readLottie(ws: Workspace, path: string): Promise<LottieJSON> {
  const content = await ws.readText(ws.resolve(path));
  if (!content.trim() || !isLottie(content)) throw new Error(`"${path}" isn't a Lottie file or a ${SCENE_EXT} scene`);
  return JSON.parse(content) as LottieJSON;
}

async function customFont(ws: Workspace, path: string): Promise<FontSet> {
  const bytes = await ws.readBytes(ws.resolve(path));
  return loadFonts([{ bytes }]);
}

/** Whether a file is a zip, as .lottie files are. */
function isZip(bytes: Uint8Array): boolean {
  return bytes.length === 0 || (bytes[0] === 0x50 && bytes[1] === 0x4b);
}

/** Whether a file is a Lottie animation, so exporting over it is a re-export and not an accident. */
function isLottie(text: string): boolean {
  try {
    const json = JSON.parse(text);
    return Array.isArray(json?.layers) && typeof json.op === "number" && typeof json.fr === "number";
  } catch {
    return text.trim() === "";
  }
}

/** A one-paragraph summary an agent can read at a glance. */
export function describe(scene: Scene): string {
  const name = scene.name ? `"${scene.name}": ` : "";
  const layers = scene.layers.map((l) => {
    const bits: string[] = [l.type];
    if (l.type === "shape") bits.push(l.shapes.map((s) => s.type).join("+"));
    if (l.type !== "null" && l.mask) bits.push(`masked by ${l.mask.layer}`);
    if (l.parent) bits.push(`parent ${l.parent}`);
    if (l.hidden) bits.push("hidden");
    return `${l.id} (${bits.join(", ")})`;
  });
  return `${name}${scene.size[0]}×${scene.size[1]}, ${scene.duration}s at ${scene.fps}fps. ${layers.length} layer${layers.length === 1 ? "" : "s"}, bottom to top: ${layers.join(", ") || "none"}.`;
}

function defaultWidth(scene: Scene, max: number): number {
  return Math.max(1, Math.round(Math.min(scene.size[0], max)));
}

function rest(style: { scale?: number; background?: string }) {
  return { scale: style.scale, background: style.background };
}

function formatIssues(issues: SceneIssue[]): string {
  return issues.map((i) => `- ${i.path}: ${i.message}`).join("\n");
}

function notSaved(issues: SceneIssue[]): CallToolResult {
  return { isError: true, content: [{ type: "text", text: `Not saved. Fix these and try again:\n${formatIssues(issues)}` }] };
}

function text(t: string): CallToolResult {
  return { content: [{ type: "text", text: t }] };
}

function image(png: Buffer, caption: string): CallToolResult {
  return {
    content: [
      { type: "image", data: png.toString("base64"), mimeType: "image/png" },
      { type: "text", text: caption },
    ],
  };
}

async function run(fn: () => Promise<CallToolResult>): Promise<CallToolResult> {
  try {
    return await fn();
  } catch (e) {
    return { isError: true, content: [{ type: "text", text: (e as Error).message }] };
  }
}
