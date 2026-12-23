import { applyOps, EASING_NAMES, isEmbedded, PRESETS, sceneBounds, shortenImages, type Scene, type SceneOp } from "@keyform/core";
import formatGuide from "../../../docs/SCENE-FORMAT.md?raw";

/** The page's `sample` capability: asks the AI. Typed loosely; see the platform docs. */
export type Sample = ((
  input: string | { role: "user" | "assistant"; content: string }[],
  opts?: {
    onText?: (e: { text: string }) => void;
    signal?: AbortSignal;
    modelTier?: "quick" | "default" | "complex";
    cache?: boolean;
    images?: Blob[];
    tools?: { name: string; description: string; inputSchema?: unknown; execute: (input: any) => unknown }[];
  },
) => Promise<{ text: string; truncated: boolean }>) & { limits?: () => Promise<{ images?: { maxCount: number }; brief?: boolean }> };

export interface Turn {
  role: "user" | "assistant";
  content: string;
}

export interface AgentHooks {
  /** The scene as it is right now. */
  scene: () => Scene;
  /** A picture of every part by name, and of the scene at a few moments, if this browser can make one. */
  look: (partsOnly: boolean) => Promise<Blob | null>;
  /** Called with each successful batch of edits, already validated. */
  onEdit: (ops: SceneOp[], next: Scene) => void;
  /** Streaming text of the reply. */
  onText: (text: string) => void;
}

let samplePromise: Promise<Sample | null> | undefined;

/** Resolves the `sample` capability, or null outside claude.ai. */
export function getSample(): Promise<Sample | null> {
  const claude = (window as unknown as { claude?: { use?: (n: string) => Promise<unknown> } }).claude;
  samplePromise ??= claude?.use ? (claude.use("sample") as Promise<Sample | null>).catch(() => null) : Promise.resolve(null);
  return samplePromise;
}

const PRESET_LINES = Object.entries(PRESETS)
  .map(([name, p]) => `- ${name} (${p.duration}s): ${p.about}`)
  .join("\n");

/** Said to every AI, whichever handbook it gets. */
const SHORT_NAMES = `Pictures (image layers) show as a short name in src, and long outlines as a short name in d, like "outline-3". Keep or reuse the name to keep the shape. Pictures can be moved, scaled, turned, faded and masked, but not redrawn.`;

const PLACES = `A part's box says where it is in the scene, but position is not that place: it's how far the part is moved from it. In a drawing cut into parts, position [0,0] is home, [0,-100] is 100 px above home, and to be at the left edge a part whose box starts at x 400 needs position [-400,0]. An animated part ends at its home value, the one it has now.`;

const TURNING = `To turn or scale a part around its own middle [cx,cy] (from its box), set anchor [cx,cy], and then home is position [cx,cy]: add the middle to every position keyframe.`;

const FLIGHT = `Do what they ask for, at full size: "fly around the screen" is 5 or more position keyframes that visit different sides of the picture over 1.5-3 s, turning on the way, not one slide in. Then the landing: pause high above home for a moment, drop fast (ease "in-cubic"), overshoot or shake a little, settle at home. Make the scene long enough first.`;

const INSTRUCTIONS = `You are the animator inside Keyform's playground. Keyform scenes are JSON that compile to Lottie animations.
The person describes what they want; you change the scene with the edit_scene tool. They watch the result play live.

How to work:
- Read the current scene below. Layers are addressed by id.
- For "animate this" and other open requests, make a small piece of choreography, not one effect. See Choreography.
- Prefer presets (op "apply_preset") for common motion. Write keyframes with "update_layer" for anything custom.
- Make all the edits a request needs, in as few edit_scene calls as you can. If a call returns issues, fix them and call again.
- Keep the scene's existing motion unless asked to change it. If the scene is too short for what you add, lengthen it with update_scene.
- ${SHORT_NAMES}
- ${PLACES}
- ${TURNING}
- Then reply in one or two plain sentences: what you changed. No JSON in the reply.

edit_scene operations (applied in order, all or nothing):
- {"op":"apply_preset","preset":"pop-in","layers":"id" or ["a","b"],"start":0.2,"duration":0.4,"stagger":0.1, ...options}
- {"op":"assemble","start":0,"duration":1.6}   brings the whole drawing in, part by part, with a motion that suits each one. Optional: "layers". A first pass to build on.
- {"op":"update_layer","id":"circle","set":{...}}   merge patch: objects merge, arrays and values replace, null deletes
- {"op":"add_layer","layer":{...},"above":"id"|"below":"id"|"index":n}
- {"op":"remove_layer","id":"x"}
- {"op":"move_layer","id":"x","above":"id"|"below":"id"|"index":n}
- {"op":"update_scene","set":{"duration":2}}

Presets:
${PRESET_LINES}
Preset options: direction (left|right|up|down), distance, turns, amount, count, origin [x,y], ease.

Easing names: ${EASING_NAMES.join(", ")}

Choreography:
- One bounce of the whole picture looks cheap. Move the parts, each with a reason.
- First work out what the picture shows and which layers make up each thing. Layers that belong together (a window on a rocket, a letter and its dot) must move together: add a null layer, set it as their "parent", and animate that. A new parent at [0,0] changes nothing by itself.
- Order: big shapes first, then what sits on them, details last. Overlap them in time; don't wait for one to finish before the next starts.
- Let things move the way they would: a rocket comes from below, bars grow from their base (stretch-in), letters rise one after another, lines draw or stretch, big shapes glide (zoom-in, slide-in), only small things pop.
- ${FLIGHT}
- Choose one feel (calm, playful, sharp) and keep to it. out-back for bounce, out-cubic or out-expo for smooth arrivals, in-cubic for exits. Stagger related parts by 0.05-0.1s.
- A background stays still, or fades in first.
- End on the complete picture, exactly as it looks at rest, and hold it for at least a second. Small lasting motion (float, pulse) can keep it alive.
- UI icons take 0.3-1.5s. Logos and illustrations take 1.5-3s plus the hold.
- If the scene already has an "assemble" entrance and the person wants another one, presets replace keyframes only in their own time window. Set the old tracks back with update_layer first (position to where the layer rests, scale 100, opacity 100, rotation 0).

The scene format:
${formatGuide}`;

/**
 * The same job in far fewer words, for AIs that take little at once: free plans
 * with a small limit a minute, and models on someone's own computer.
 */
const BRIEF = `You animate Keyform scenes: JSON that compiles to Lottie. Change the scene with the edit_scene tool; the person watches it live. Make all edits in one call. If it returns issues, fix them and call again. Then reply in one or two plain sentences, without JSON.

edit_scene ops, applied in order:
- {"op":"assemble","start":0,"duration":1.6} brings the whole drawing in, part by part. Optional "layers". Good for "animate this", with touches of your own after it.
- {"op":"apply_preset","preset":"pop-in","layers":"id" or ["a","b"],"start":0.2,"duration":0.4,"stagger":0.1}
- {"op":"update_layer","id":"a","set":{...}} merges objects, replaces arrays and values; null deletes
- {"op":"add_layer","layer":{...},"above":"id"}, {"op":"remove_layer","id":"a"}, {"op":"move_layer","id":"a","below":"id"}
- {"op":"update_scene","set":{"duration":2}}

Presets: ${Object.keys(PRESETS).join(", ")}. Options: direction (left|right|up|down), distance, turns, amount, count, origin [x,y], ease.
Easings: linear, hold, and in-, out-, in-out- with sine, quad, cubic, quart, expo, back.

Format: times in seconds, layers bottom to top. Layer: id, type (shape|image|null), parent, in, out, transform, and for shapes: shapes [{"type":"path","d"}, {"type":"rect","center","size","radius"}, {"type":"ellipse","center","size"}], fill {"color"}, stroke {"color","width"}, trim {"start","end"} 0-100.
transform: anchor and position [x,y] (default 0,0), scale (100), rotation (0), opacity (100). ${PLACES}
${TURNING}
Any of those values can be keyframes: [{"t":0,"v":0,"ease":"out-back"},{"t":0.5,"v":100}]. ease runs to the next keyframe.
${SHORT_NAMES}

${FLIGHT}
Good motion for a whole drawing: big shapes first, details last, overlapping, stagger 0.05-0.1. Things that belong together move together: give them the same null layer as parent. The background stays still. Keep existing motion unless asked. For a new entrance on parts that already move, first set their old tracks back with update_layer: position to where the part rests, scale 100, opacity 100, rotation 0. End on the complete picture and hold it for a second; make the scene longer if it needs it.`;

/** Outlines longer than this get a short name: a traced logo has thousands of numbers no AI needs to read. */
const LONG_OUTLINE = 80;
const outlineNames = new Map<string, string>();
const outlines = new Map<string, string>();

function nameOutline(d: string): string {
  if (d.length <= LONG_OUTLINE) return d;
  let name = outlineNames.get(d);
  if (!name) {
    name = `outline-${outlineNames.size + 1}`;
    outlineNames.set(d, name);
    outlines.set(name, d);
  }
  return name;
}

/** A copy of `value` with every outline in its layers changed by `fn`. */
function mapOutlines<T>(value: T, fn: (d: string) => string): T {
  const { layers } = value as { layers: any[] };
  return {
    ...value,
    layers: layers.map((l) =>
      Array.isArray(l?.shapes) ? { ...l, shapes: l.shapes.map((s: any) => (typeof s?.d === "string" ? { ...s, d: fn(s.d) } : s)) } : l,
    ),
  };
}

/** The scene as an AI sees it, with short names for pictures and long outlines. `restore` puts them back into its edits. */
export function shorten(scene: Scene): { scene: Scene; restore: <U extends { layers: unknown[] }>(edited: U) => U } {
  const images = shortenImages(scene);
  return { scene: mapOutlines(images.scene, nameOutline), restore: (edited) => mapOutlines(images.restore(edited), (d) => outlines.get(d) ?? d) };
}

function boxes(scene: Scene): string {
  return scene.layers
    .map((l) => {
      const b = sceneBounds(l, scene);
      return b ? `${l.id}: ${[b.x, b.y, b.width, b.height].map(Math.round).join(", ")}` : `${l.id}: empty`;
    })
    .join("\n");
}

/** Parts that no longer end up where they were: usually position was taken for the place itself. */
export function strayed(before: Scene, after: Scene): string[] {
  const notes: string[] = [];
  for (const l of after.layers) {
    const old = before.layers.find((x) => x.id === l.id);
    if (!old || JSON.stringify([old.transform, old.parent]) === JSON.stringify([l.transform, l.parent])) continue;
    const [a, b] = [sceneBounds(old, before), sceneBounds(l, after)];
    if (!a || !b) continue;
    const dx = Math.round(b.x + b.width / 2 - a.x - a.width / 2);
    const dy = Math.round(b.y + b.height / 2 - a.y - a.height / 2);
    const far = Math.max(3, Math.min(...after.size) * 0.01);
    const away = [Math.abs(dx) > far && `${Math.abs(dx)} px ${dx > 0 ? "right" : "left"}`, Math.abs(dy) > far && `${Math.abs(dy)} px ${dy > 0 ? "down" : "up"}`].filter(Boolean);
    if (away.length) notes.push(`${l.id} misses its home by ${away.join(" and ")}`);
    else if (Math.abs(b.width - a.width) > far || Math.abs(b.height - a.height) > far) notes.push(`${l.id} ends at another size or angle than before`);
  }
  return notes.slice(0, 8);
}

/** Put what the short names stand for back into an edit. */
function restoreOp(op: unknown, restore: ReturnType<typeof shorten>["restore"]): unknown {
  if (!op || typeof op !== "object") return op;
  const out: Record<string, unknown> = { ...op };
  for (const key of ["layer", "set"]) {
    if (out[key] && typeof out[key] === "object") out[key] = restore({ layers: [out[key]] }).layers[0];
  }
  return out;
}

/**
 * Ask the AI to change the scene. Edits are applied live through hooks.onEdit.
 * Resolves with its reply.
 */
export async function askAi(
  sample: Sample,
  request: string,
  history: Turn[],
  hooks: AgentHooks,
  signal: AbortSignal,
): Promise<string> {
  let edited = false;
  let refused = false;
  const before = hooks.scene();
  const tools = [
    {
      name: "edit_scene",
      description: "Apply edit operations to the scene. Returns ok and a summary, or the issues to fix.",
      inputSchema: {
        type: "object",
        properties: { ops: { type: "array", items: { type: "object" }, description: "Operations, applied in order" } },
        required: ["ops"],
      },
      execute: (input: { ops?: unknown }) => {
        refused = true;
        if (!Array.isArray(input?.ops) || input.ops.length === 0) return { ok: false, issues: ["ops must be a non-empty array"] };
        const { restore } = shorten(hooks.scene());
        const ops = input.ops.map((op) => restoreOp(op, restore));
        const result = applyOps(hooks.scene(), ops);
        if (!result.ok) return { ok: false, issues: result.issues.map((i) => `${i.path}: ${i.message}`) };
        if (result.scene.layers.some((l) => l.type === "image" && !isEmbedded(l.src))) {
          return { ok: false, issues: ["This page can't open picture files. Use a src from the current scene, or ask the person to import the picture."] };
        }
        edited = true;
        hooks.onEdit(ops as SceneOp[], result.scene);
        const notes = strayed(before, result.scene);
        return {
          ok: true,
          duration: result.scene.duration,
          ...(notes.length ? { check: `${notes.join("; ")}. Unless the person asked for that, set the last keyframe back to the home value.` } : {}),
        };
      },
    },
    {
      name: "get_scene",
      description: "Get the current scene JSON, including edits you already made.",
      execute: () => shorten(hooks.scene()).scene,
    },
  ];

  // Seeing the picture is what lets it tell a rocket from a red triangle.
  const limits = await sample.limits?.().catch(() => null);
  const strip = limits?.images ? await hooks.look(!!limits.brief).catch(() => null) : null;
  if (signal.aborted) throw Object.assign(new Error("stopped"), { name: "AbortError" });

  const prompt = (instructions: string) => `${instructions}
${strip ? `\nThe attached picture shows every part with its id under it, the rest faded. Use it to find what the person means: ids are only names, so go by what you see. If it could be more than one part, ask instead of guessing.${limits?.brief ? "" : " Below that is the current scene at six moments, from start to end, with the time under each."}\n` : ""}
Where each layer rests, as x, y, width, height in the scene, bottom to top:
${boxes(hooks.scene())}

Current scene:
${JSON.stringify(shorten(hooks.scene()).scene)}

Request: ${request}`;

  const ask = async (instructions: string) => {
    const messages: Turn[] = [...history.slice(-6), { role: "user", content: prompt(instructions) }];
    const reply = await sample(messages, {
      tools,
      signal,
      modelTier: "default",
      cache: false,
      ...(strip ? { images: [strip] } : {}),
      onText: ({ text }) => hooks.onText(text),
    });
    // Some models say "done" even when none of their edits were accepted.
    if (refused && !edited) return "The AI tried, but its edits had mistakes, so nothing changed. Try again, or pick a more capable model.";
    return reply.text;
  };
  if (limits?.brief) return ask(BRIEF);
  try {
    return await ask(INSTRUCTIONS);
  } catch (e) {
    // Too much for this AI at once: say it in fewer words, unless it already got to work.
    if (!(e as { tooBig?: boolean })?.tooBig || edited) throw e;
    return ask(BRIEF);
  }
}
