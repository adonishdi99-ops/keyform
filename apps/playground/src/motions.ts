import { applyOps, PRESETS, type PresetName } from "@keyform/core";
import { compileToLottie } from "@keyform/lottie";
import type { LottieAnim, LottiePlayer } from "./player";

/** The motions to pick from. Each one shows itself, made by the same code that animates the scene. */

const GROUPS: { title: string; names: PresetName[] }[] = [
  { title: "Arrive", names: ["pop-in", "slide-in", "zoom-in", "fade-in", "stretch-in", "draw-on"] },
  { title: "Stay alive", names: ["float", "pulse", "spin", "shake"] },
  { title: "Leave", names: ["fade-out", "pop-out", "slide-out", "draw-off"] },
];
const label = (name: string) => name[0]!.toUpperCase() + name.slice(1).replace("-", " ");

function demo(name: PresetName) {
  const draws = name.startsWith("draw");
  const layer = draws
    ? { id: "a", type: "shape", shapes: [{ type: "path", d: "M14 40 C22 10 34 10 36 28 S48 50 58 22" }], stroke: { color: "#17b877", width: 6, cap: "round" } }
    : { id: "a", type: "shape", shapes: [{ type: "rect", center: [36, 32], size: [26, 26], radius: 7 }], fill: { color: "#17b877" } };
  const length = PRESETS[name].duration;
  const base = { keyform: 1, size: [72, 64], duration: length + 0.7, layers: [layer] };
  const r = applyOps(base, [{ op: "apply_preset", preset: name, layers: "a", start: 0.15, stagger: 0 }]);
  return r.ok ? { data: compileToLottie(r.scene), still: r.scene.fps * (0.15 + length * (name.endsWith("in") || name === "draw-on" ? 0.45 : 0.4)) } : null;
}

export class MotionPicker {
  private players = new Map<string, { anim: LottieAnim; still: number }>();

  constructor(
    private root: HTMLElement,
    lottie: LottiePlayer | undefined,
    onChange: () => void,
  ) {
    root.innerHTML = GROUPS.map(
      (g) => `<fieldset class="motions"><legend>${g.title}</legend>${g.names
        .map((n) => `<label class="motion"><input type="radio" name="motion" value="${n}"${n === "pop-in" ? " checked" : ""}><span class="demo" data-demo="${n}"></span><b>${label(n)}</b></label>`)
        .join("")}</fieldset>`,
    ).join("");
    for (const el of root.querySelectorAll<HTMLElement>("[data-demo]")) {
      const made = lottie && demo(el.dataset.demo as PresetName);
      if (!made) continue;
      const anim = lottie.loadAnimation({ container: el, renderer: "svg", loop: true, autoplay: false, animationData: made.data });
      this.players.set(el.dataset.demo!, { anim, still: made.still });
      anim.goToAndStop(made.still, true);
    }
    const nameAt = (e: Event) => (e.target as HTMLElement).closest(".motion")?.querySelector("input")?.value;
    root.addEventListener("pointerover", (e) => this.play(nameAt(e)));
    root.addEventListener("pointerleave", () => this.play());
    root.addEventListener("focusin", (e) => this.play(nameAt(e)));
    root.addEventListener("focusout", () => this.play());
    root.addEventListener("change", (e) => {
      this.play(nameAt(e));
      onChange();
    });
  }

  get value(): PresetName {
    return this.root.querySelector<HTMLInputElement>("input:checked")!.value as PresetName;
  }

  /** Play one demo, and rest the others at a moment that shows what they do. */
  private play(name?: string) {
    for (const [n, { anim, still }] of this.players) {
      if (n === name) {
        if (anim.isPaused) anim.goToAndPlay(0, true);
      } else if (!anim.isPaused) anim.goToAndStop(still, true);
    }
  }
}
