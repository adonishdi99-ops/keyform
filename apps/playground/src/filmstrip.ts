interface Player {
  loadAnimation(o: Record<string, unknown>): {
    goToAndStop(value: number, isFrame: boolean): void;
    addEventListener(name: "DOMLoaded" | "data_failed", fn: () => void): void;
    destroy(): void;
    totalFrames: number;
  };
}

const FRAMES = 6;
const COLUMNS = 3;

/**
 * Six moments of an animation in one picture, so the AI can see what it's working on.
 * Null if this browser can't draw it; it then works from the scene alone.
 */
export async function filmstrip(player: Player, animationData: unknown, [w, h]: [number, number], duration: number): Promise<Blob | null> {
  const k = Math.min(340 / w, 340 / h);
  const [cw, ch] = [Math.round(w * k), Math.round(h * k)];
  const label = 18;
  const canvas = document.createElement("canvas");
  canvas.width = cw * COLUMNS + 8 * (COLUMNS - 1);
  canvas.height = (ch + label) * Math.ceil(FRAMES / COLUMNS);
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#8a8f98";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.font = "13px sans-serif";

  const holder = document.createElement("div");
  holder.style.cssText = `position:absolute;left:-9999px;width:${cw}px;height:${ch}px`;
  document.body.append(holder);
  const anim = player.loadAnimation({ container: holder, renderer: "svg", loop: false, autoplay: false, animationData });
  try {
    await new Promise<void>((resolve, reject) => {
      anim.addEventListener("DOMLoaded", resolve);
      anim.addEventListener("data_failed", () => reject(new Error("no player")));
      setTimeout(() => reject(new Error("too slow")), 4000);
    });
    for (let i = 0; i < FRAMES; i++) {
      const share = i / (FRAMES - 1);
      anim.goToAndStop(share * Math.max(0, anim.totalFrames - 1), true);
      const svg = holder.querySelector("svg")!;
      svg.setAttribute("width", String(cw));
      svg.setAttribute("height", String(ch));
      const img = new Image();
      img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(svg))}`;
      await img.decode();
      const x = (i % COLUMNS) * (cw + 8);
      const y = Math.floor(i / COLUMNS) * (ch + label);
      ctx.drawImage(img, x, y, cw, ch);
      ctx.fillStyle = "#fff";
      ctx.fillText(`${(share * duration).toFixed(2)}s`, x + 4, y + ch + 13);
    }
    return await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
  } catch {
    return null;
  } finally {
    anim.destroy();
    holder.remove();
  }
}
