import type { Scene } from "@keyform/core";
import { compileToLottie } from "@keyform/lottie";

/** The preview: lottie-web, with the controls around it. */

// lottie-web, loaded by a <script> tag from cdnjs (index.html). Only what we use is typed.
export interface LottieAnim {
  play(): void;
  pause(): void;
  goToAndStop(value: number, isFrame: boolean): void;
  goToAndPlay(value: number, isFrame: boolean): void;
  setSpeed(speed: number): void;
  loop: boolean;
  isPaused: boolean;
  totalFrames: number;
  currentFrame: number;
  addEventListener(name: "DOMLoaded" | "enterFrame" | "complete" | "data_failed", fn: () => void): void;
  destroy(): void;
}
export interface LottiePlayer {
  loadAnimation(o: Record<string, unknown>): LottieAnim;
}
export const lottiePlayer = (window as unknown as { lottie?: LottiePlayer }).lottie;

const VIEW_KEY = "keyform-playground:view";
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

export class Player {
  private anim: LottieAnim | null = null;
  private scene!: Scene;
  private loop = true;
  private speed = $<HTMLSelectElement>("speed");
  private scrub = $<HTMLInputElement>("scrub");
  private playheads = document.querySelectorAll<HTMLElement>("[data-playhead]");
  /** What was playing before someone grabbed the playhead. */
  private resume = false;

  constructor() {
    this.restoreView();
    $("play").addEventListener("click", () => this.toggle());
    $("frame").addEventListener("click", () => {
      this.toggle();
      this.flash();
    });
    $("toStart").addEventListener("click", () => this.seek(0));
    $("loop").addEventListener("click", () => this.setLoop(!this.loop));
    this.scrub.addEventListener("pointerdown", () => {
      this.resume = !!this.anim && !this.anim.isPaused;
    });
    this.scrub.addEventListener("input", () => this.goTo((Number(this.scrub.value) / Number(this.scrub.max)) * this.lastFrame, false));
    this.scrub.addEventListener("change", () => {
      if (this.resume) this.anim?.play();
      this.resume = false;
      this.showPlaying();
    });
    this.speed.addEventListener("change", () => {
      this.anim?.setSpeed(Number(this.speed.value));
      this.saveView();
    });
    for (const input of document.querySelectorAll<HTMLInputElement>('input[name="bg"]')) {
      input.addEventListener("change", () => {
        $("frame").dataset.bg = input.value;
        this.saveView();
      });
    }
    const full = $("fullscreen");
    full.hidden = !document.fullscreenEnabled;
    full.addEventListener("click", () => this.toggleFullscreen());
    new ResizeObserver(() => this.fit()).observe($("canvas"));
    document.addEventListener("keydown", (e) => this.key(e));
  }

  private get lastFrame() {
    return Math.max(1, (this.anim?.totalFrames ?? 1) - 1);
  }

  /** (Re)load the preview. `restart` plays from the beginning. */
  load(scene: Scene, restart = false) {
    this.scene = scene;
    this.fit();
    if (!lottiePlayer) {
      $("loading").textContent = "The Lottie player didn't load. Check your connection and reload.";
      return;
    }
    const old = this.anim;
    // Nobody asked for motion on page load, so don't start it for people who avoid motion.
    const wasPlaying = old ? !old.isPaused : !matchMedia("(prefers-reduced-motion: reduce)").matches;
    const at = restart ? 0 : (old?.currentFrame ?? 0);
    old?.destroy();
    $("player").replaceChildren();
    const a = lottiePlayer.loadAnimation({ container: $("player"), renderer: "svg", loop: this.loop, autoplay: false, animationData: compileToLottie(scene) });
    this.anim = a;
    a.setSpeed(Number(this.speed.value));
    a.addEventListener("DOMLoaded", () => {
      $("loading").hidden = true;
      const frame = Math.min(at, this.lastFrame);
      if (wasPlaying || restart) a.goToAndPlay(frame, true);
      else a.goToAndStop(frame, true);
      this.showTime();
      this.showPlaying();
    });
    a.addEventListener("enterFrame", () => this.showTime());
    a.addEventListener("complete", () => this.showPlaying());
  }

  toggle() {
    const a = this.anim;
    if (!a) return;
    if (!a.isPaused) a.pause();
    else if (!this.loop && a.currentFrame >= this.lastFrame - 0.5) a.goToAndPlay(0, true);
    else a.play();
    this.showPlaying();
  }

  /** Go to a moment, and carry on playing if it was. */
  seek(seconds: number) {
    this.goTo(seconds * this.scene.fps, !!this.anim && !this.anim.isPaused);
  }

  private goTo(frame: number, play: boolean) {
    const a = this.anim;
    if (!a) return;
    const f = Math.max(0, Math.min(this.lastFrame, frame));
    if (play) a.goToAndPlay(f, true);
    else a.goToAndStop(f, true);
    this.showTime();
    this.showPlaying();
  }

  private showTime() {
    if (!this.anim) return;
    const frame = Math.min(this.anim.currentFrame, this.lastFrame);
    const share = frame / this.lastFrame;
    const seconds = `${(share * this.scene.duration).toFixed(2)}`;
    this.scrub.value = String(Math.round(share * Number(this.scrub.max)));
    this.scrub.setAttribute("aria-valuetext", `${seconds} seconds`);
    for (const el of this.playheads) el.style.left = `${share * 100}%`;
    $("time").textContent = seconds;
    $("length").textContent = `${this.scene.duration.toFixed(2)}s`;
  }

  private showPlaying() {
    const playing = !!this.anim && !this.anim.isPaused;
    $("play").dataset.playing = String(playing);
    $("play").setAttribute("aria-label", playing ? "Pause" : "Play");
    $("play").title = `${playing ? "Pause" : "Play"} (Space)`;
  }

  /** A short sign in the middle of the picture that the click did something. */
  private flash() {
    const el = $("flash");
    el.dataset.playing = $("play").dataset.playing;
    el.getAnimations().forEach((a) => a.cancel());
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    el.animate([{ opacity: 0.9, transform: "scale(.8)" }, { opacity: 0, transform: "scale(1.25)" }], { duration: 420, easing: "ease-out" });
  }

  private setLoop(on: boolean) {
    this.loop = on;
    if (this.anim) this.anim.loop = on;
    $("loop").setAttribute("aria-pressed", String(on));
    this.saveView();
  }

  private toggleFullscreen() {
    if (document.fullscreenElement) void document.exitFullscreen();
    else $("stage").requestFullscreen?.().catch(() => {});
  }

  /** As big as fits, in the scene's own proportions. */
  private fit() {
    if (!this.scene) return;
    const box = $("canvas");
    const style = getComputedStyle(box);
    const w = box.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    const h = box.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
    const [sw, sh] = this.scene.size;
    const k = Math.min(w / sw, h / sh);
    $("frame").style.width = `${Math.max(1, Math.floor(sw * k))}px`;
    $("frame").style.height = `${Math.max(1, Math.floor(sh * k))}px`;
  }

  private key(e: KeyboardEvent) {
    const t = e.target as HTMLElement;
    if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return;
    const typing = /TEXTAREA|SELECT/.test(t.tagName) || (t.tagName === "INPUT" && t !== this.scrub);
    if (typing || t.closest('[role="tablist"], [role="menu"], [role="listbox"], .dd-open')) return;
    const step = e.shiftKey ? 10 : 1;
    const now = this.anim?.currentFrame ?? 0;
    if (e.key === " ") {
      // Buttons already do their own thing with Space.
      if (t.tagName === "BUTTON") return;
      this.toggle();
    } else if (e.key === "k") this.toggle();
    else if (e.key === "ArrowLeft") this.goTo(Math.round(now) - step, false);
    else if (e.key === "ArrowRight") this.goTo(Math.round(now) + step, false);
    else if (e.key === "Home") this.goTo(0, false);
    else if (e.key === "End") this.goTo(this.lastFrame, false);
    else if (e.key === "l") this.setLoop(!this.loop);
    else if (e.key === "f" && document.fullscreenEnabled) this.toggleFullscreen();
    else return;
    e.preventDefault();
  }

  private saveView() {
    try {
      localStorage.setItem(VIEW_KEY, JSON.stringify({ loop: this.loop, speed: this.speed.value, bg: $("frame").dataset.bg }));
    } catch {
      /* storage can be unavailable */
    }
  }

  private restoreView() {
    try {
      const v = JSON.parse(localStorage.getItem(VIEW_KEY) ?? "{}") ?? {};
      if (v.loop === false) this.setLoop(false);
      if ([...this.speed.options].some((o) => o.value === v.speed)) this.speed.value = v.speed;
      const bg = document.querySelector<HTMLInputElement>(`input[name="bg"][value="${v.bg === "white" || v.bg === "dark" ? v.bg : "checker"}"]`)!;
      bg.checked = true;
      $("frame").dataset.bg = bg.value;
    } catch {
      /* damaged or unavailable: keep the defaults */
    }
  }
}
