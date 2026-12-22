import type { SceneOp } from "@keyform/core";
import { importSvg } from "@keyform/svg";
import checkmark from "../../../examples/checkmark.keyform.json";
import logoSvg from "../../../examples/logo.svg?raw";

export interface Step {
  label: string;
  ops: SceneOp[];
  /** Set when the step only moves a layer in time. */
  moved?: { id: string; by: number };
}

export interface Example {
  id: string;
  name: string;
  /** The scene before any steps. */
  base: () => unknown;
  baseLabel: string;
  steps: Step[];
}

const preset = (label: string, op: Omit<Extract<SceneOp, { op: "apply_preset" }>, "op">): Step => ({
  label,
  ops: [{ op: "apply_preset", ...op } as SceneOp],
});

const ring = "M60 20 A40 40 0 1 1 60 100 A40 40 0 1 1 60 20";

export const EXAMPLES: Example[] = [
  {
    id: "logo",
    name: "Logo reveal (from SVG)",
    baseLabel: "Imported logo.svg",
    base: () => importSvg(logoSvg, { width: 480, duration: 1.6, name: "Logo reveal" }).scene,
    steps: [
      preset("Pop in the mark", { preset: "pop-in", layers: "mark", start: 0, stagger: 0, duration: 0.5 }),
      preset("Draw the K", { preset: "draw-on", layers: ["k-stem", "k-arms"], start: 0.3, stagger: 0.15, duration: 0.4 }),
      preset("Pop in the dot", { preset: "pop-in", layers: "dot", start: 0.75, stagger: 0, duration: 0.35 }),
      preset("Slide in the wordmark", {
        preset: "slide-in",
        layers: ["bar1", "bar2"],
        start: 0.45,
        stagger: 0.1,
        direction: "left",
        distance: 24,
      }),
      preset("Pulse the dot", { preset: "pulse", layers: "dot", start: 1.15, stagger: 0, duration: 0.35, amount: 25 }),
    ],
  },
  {
    id: "payment",
    name: "Payment sent card",
    baseLabel: "Five static shapes",
    base: () => ({
      keyform: 1,
      name: "Payment sent",
      size: [320, 200],
      fps: 60,
      duration: 1.6,
      layers: [
        {
          id: "card",
          type: "shape",
          shapes: [{ type: "rect", center: [160, 100], size: [280, 160], radius: 20 }],
          fill: { color: "#ffffff" },
          stroke: { color: "#e5e7eb", width: 2 },
        },
        { id: "badge", type: "shape", shapes: [{ type: "ellipse", center: [80, 100], size: [72, 72] }], fill: { color: "#22c55e" } },
        {
          id: "check",
          type: "shape",
          parent: "badge",
          shapes: [{ type: "path", d: "M64 101 L76 113 L97 89" }],
          stroke: { color: "#ffffff", width: 8 },
        },
        { id: "line1", type: "shape", shapes: [{ type: "rect", center: [195, 84], size: [120, 14], radius: 7 }], fill: { color: "#111827" } },
        { id: "line2", type: "shape", shapes: [{ type: "rect", center: [175, 112], size: [80, 12], radius: 6 }], fill: { color: "#d1d5db" } },
      ],
    }),
    steps: [
      preset("Slide up the card", { preset: "slide-in", layers: "card", start: 0, stagger: 0, direction: "down", distance: 30 }),
      preset("Pop in the badge", { preset: "pop-in", layers: "badge", start: 0.25, stagger: 0 }),
      preset("Draw the check", { preset: "draw-on", layers: "check", start: 0.55, stagger: 0, duration: 0.4 }),
      preset("Slide in the text", {
        preset: "slide-in",
        layers: ["line1", "line2"],
        start: 0.35,
        stagger: 0.08,
        direction: "right",
        distance: 20,
      }),
      preset("Pulse the badge", { preset: "pulse", layers: "badge", start: 1.05, stagger: 0, duration: 0.4, amount: 8 }),
    ],
  },
  {
    id: "dots",
    name: "Loading dots",
    baseLabel: "Three dots",
    base: () => ({
      keyform: 1,
      name: "Loading dots",
      size: [160, 60],
      fps: 60,
      duration: 1.2,
      layers: [0, 1, 2].map((i) => ({
        id: `dot${i + 1}`,
        type: "shape",
        shapes: [{ type: "ellipse", center: [50 + i * 30, 30], size: [16, 16] }],
        fill: { color: "#00a862" },
      })),
    }),
    steps: [
      preset("Pulse each dot in turn", {
        preset: "pulse",
        layers: ["dot1", "dot2", "dot3"],
        start: 0,
        stagger: 0.15,
        duration: 0.6,
        amount: 45,
      }),
    ],
  },
  {
    id: "check",
    name: "Success checkmark",
    baseLabel: "Hand-written keyframes",
    base: () => checkmark,
    steps: [],
  },
  {
    id: "spinner",
    name: "Spinner",
    baseLabel: "Hand-written keyframes",
    base: () => ({
      keyform: 1,
      name: "Spinner",
      size: [120, 120],
      fps: 60,
      duration: 1.2,
      layers: [
        { id: "track", type: "shape", shapes: [{ type: "path", d: ring }], stroke: { color: "#dcefe5", width: 10 } },
        {
          id: "arc",
          type: "shape",
          shapes: [{ type: "path", d: ring }],
          stroke: { color: "#00a862", width: 10, cap: "round" },
          // The arc grows and shrinks but never reaches zero, so no stray dot.
          trim: {
            end: [
              { t: 0, v: 12, ease: "in-out-sine" },
              { t: 0.6, v: 70, ease: "in-out-sine" },
              { t: 1.2, v: 12 },
            ],
          },
          transform: {
            anchor: [60, 60],
            position: [60, 60],
            rotation: [
              { t: 0, v: 0, ease: "linear" },
              { t: 1.2, v: 720 },
            ],
          },
        },
      ],
    }),
    steps: [],
  },
];
