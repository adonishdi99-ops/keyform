import { isKeyframes, sampleTrack, sceneBounds, type Animatable, type Layer, type Scene } from "@keyform/core";
import { compileToLottie } from "@keyform/lottie";

interface Player {
  loadAnimation(o: Record<string, unknown>): {
    goToAndStop(value: number, isFrame: boolean): void;
    addEventListener(name: "DOMLoaded" | "data_failed", fn: () => void): void;
    destroy(): void;
    totalFrames: number;
  };
}

/** In step with the text about the picture in agent.ts. */
const BACKDROP = "#8a8f98";
const FRAMES = 6;
const COLUMNS = 3;
const LABEL = 18;
const GAP = 8;
const WIDTH = 340 * COLUMNS + GAP * (COLUMNS - 1);
const PARTS_ACROSS = 8;
/** More than this and nobody can read it. The biggest go first. */
const MOST_PARTS = 39;

/**
 * What the AI gets to see: every part with its name under it, and (unless `partsOnly`)
 * six moments of the animation. Null if this browser can't draw it; the AI then works
 * from the scene alone.
 */
export async function filmstrip(player: Player, scene: Scene, partsOnly = false): Promise<Blob | null> {
  try {
    const pictures = [await partsSheet(player, scene), partsOnly ? null : await moments(player, scene)].filter((c) => c !== null);
    if (!pictures.length) return null;
    const all = canvasOf(WIDTH, pictures.reduce((h, c) => h + c.height + GAP, -GAP));
    let y = 0;
    for (const c of pictures) {
      all.ctx.drawImage(c, 0, y);
      y += c.height + GAP;
    }
    return await new Promise((resolve) => all.canvas.toBlob(resolve, "image/jpeg", 0.85));
  } catch {
    return null;
  }
}

async function moments(player: Player, scene: Scene): Promise<HTMLCanvasElement> {
  const [w, h] = scene.size;
  const k = Math.min(340 / w, 340 / h);
  const [cw, ch] = [Math.round(w * k), Math.round(h * k)];
  const { canvas, ctx } = canvasOf(WIDTH, (ch + LABEL) * Math.ceil(FRAMES / COLUMNS));
  const shares = Array.from({ length: FRAMES }, (_, i) => i / (FRAMES - 1));
  const images = await draw(player, scene, cw, ch, shares);
  images.forEach((img, i) => {
    const x = (i % COLUMNS) * (cw + GAP);
    const y = Math.floor(i / COLUMNS) * (ch + LABEL);
    ctx.drawImage(img, x, y, cw, ch);
    label(ctx, `${(shares[i]! * scene.duration).toFixed(2)}s`, x, y + ch, cw);
  });
  return canvas;
}

/** Each part up close, with the rest faded, so "the needle" can be matched to "dark-blue-14". Null if there's only one. */
async function partsSheet(player: Player, moving: Scene): Promise<HTMLCanvasElement | null> {
  const scene = atRest(moving);
  const masks = new Set(scene.layers.flatMap((l) => (l.type !== "null" && l.mask ? [l.mask.layer] : [])));
  const all = scene.layers.flatMap((layer) => {
    const box = layer.type === "null" || layer.hidden || masks.has(layer.id) ? undefined : sceneBounds(layer, scene);
    return box ? [{ id: layer.id, box }] : [];
  });
  if (all.length < 2) return null;
  const area = (p: (typeof all)[number]) => p.box.width * p.box.height;
  const kept = new Set([...all].sort((a, b) => area(b) - area(a)).slice(0, MOST_PARTS));
  const parts = all.filter((p) => kept.has(p));

  const [w, h] = scene.size;
  const cw = Math.floor((WIDTH - GAP * (PARTS_ACROSS - 1)) / PARTS_ACROSS);
  const ch = Math.round(cw * 0.75);
  const { canvas, ctx } = canvasOf(WIDTH, (ch + LABEL) * Math.ceil((parts.length + 1) / PARTS_ACROSS));
  const k = Math.min(1000 / w, 1000 / h);
  const [bw, bh] = [Math.round(w * k), Math.round(h * k)];
  const [whole] = await draw(player, scene, bw, bh, [0]);

  const cell = (i: number, name: string, crop: [number, number, number, number], layers: [HTMLImageElement, number][]) => {
    const x = (i % PARTS_ACROSS) * (cw + GAP);
    const y = Math.floor(i / PARTS_ACROSS) * (ch + LABEL);
    // Fit the crop into the cell.
    const s = Math.min(cw / crop[2], ch / crop[3]);
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, cw, ch);
    ctx.clip();
    ctx.translate(x + (cw - crop[2] * s) / 2 - crop[0] * s, y + (ch - crop[3] * s) / 2 - crop[1] * s);
    for (const [img, alpha] of layers) {
      ctx.globalAlpha = alpha;
      ctx.drawImage(img, 0, 0, w * s, h * s);
    }
    ctx.restore();
    label(ctx, name, x, y + ch, cw);
  };
  cell(0, "(everything)", [0, 0, w, h], [[whole!, 1]]);
  for (const [i, { id, box }] of parts.entries()) {
    const alone = { ...scene, layers: scene.layers.map((l) => (l.type === "null" || l.id === id || masks.has(l.id) ? l : { ...l, hidden: true })) };
    const [img] = await draw(player, alone, bw, bh, [0]);
    // Some of what's around it, to see where it belongs. Tiny parts get more.
    const room = Math.max(box.width, box.height, Math.max(w, h) * 0.08) * 0.35;
    cell(i + 1, id, [box.x - room, box.y - room, box.width + room * 2, box.height + room * 2], [
      [whole!, 0.22],
      [img!, 1],
    ]);
  }
  return canvas;
}

/** The finished picture: everything in place and visible, nothing moving. */
export function atRest(scene: Scene): Scene {
  const seen = (v: Animatable<number> | undefined) => (v === undefined ? undefined : isKeyframes(v) ? Math.max(...v.map((k) => k.v)) : v);
  return {
    ...scene,
    duration: 1,
    layers: scene.layers.map((l) => {
      const { in: _in, out: _out, ...layer } = l as Layer & { trim?: unknown };
      if ("trim" in layer) delete layer.trim;
      const t = l.transform;
      if (!t) return layer as Layer;
      // Where it is when last seen: after an entrance, before an exit.
      const times = [t.anchor, t.position, t.scale, t.rotation, t.opacity].flatMap((v) => (isKeyframes<unknown>(v as Animatable<unknown>) ? (v as { t: number }[]).map((k) => k.t) : []));
      const shown = times.filter((at) => t.opacity === undefined || sampleTrack(t.opacity, at) > 0);
      const end = Math.max(0, ...shown);
      const still = <T>(v: Animatable<T> | undefined) => (isKeyframes(v) ? (v.findLast((k) => k.t <= end + 1e-9) ?? v[0]!).v : (v as T | undefined));
      const scale = still(t.scale);
      const gone = scale !== undefined && [scale].flat().some((n) => n === 0);
      const transform = { anchor: still(t.anchor), position: still(t.position), scale: gone ? 100 : scale, rotation: still(t.rotation), opacity: seen(t.opacity) };
      return { ...layer, transform: Object.fromEntries(Object.entries(transform).filter(([, v]) => v !== undefined)) } as Layer;
    }),
  };
}

/** The scene as pictures, at these shares of its length. */
async function draw(player: Player, scene: Scene, width: number, height: number, shares: number[]): Promise<HTMLImageElement[]> {
  const holder = document.createElement("div");
  holder.style.cssText = `position:absolute;left:-9999px;width:${width}px;height:${height}px`;
  document.body.append(holder);
  const anim = player.loadAnimation({ container: holder, renderer: "svg", loop: false, autoplay: false, animationData: compileToLottie(scene) });
  try {
    await new Promise<void>((resolve, reject) => {
      anim.addEventListener("DOMLoaded", resolve);
      anim.addEventListener("data_failed", () => reject(new Error("no player")));
      setTimeout(() => reject(new Error("too slow")), 4000);
    });
    const images: HTMLImageElement[] = [];
    for (const share of shares) {
      anim.goToAndStop(share * Math.max(0, anim.totalFrames - 1), true);
      const svg = holder.querySelector("svg")!;
      svg.setAttribute("width", String(width));
      svg.setAttribute("height", String(height));
      const img = new Image();
      img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(svg))}`;
      await img.decode();
      images.push(img);
    }
    return images;
  } finally {
    anim.destroy();
    holder.remove();
  }
}

function canvasOf(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = BACKDROP;
  ctx.fillRect(0, 0, width, height);
  return { canvas, ctx };
}

function label(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, width: number) {
  ctx.font = "13px sans-serif";
  ctx.fillStyle = "#fff";
  ctx.fillText(text, x + 3, y + 13, width - 6);
}
