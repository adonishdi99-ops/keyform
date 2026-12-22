import { fromDataUri, imageInfo } from "@keyform/core";
import type { LottieJSON } from "./compile.js";

/** Where a Lottie file may play. */
export const PLATFORMS = {
  web: "lottie-web (most websites)",
  dotlottie: "dotLottie players (web, iOS, Android; built on ThorVG)",
  ios: "lottie-ios",
  android: "lottie-android",
  "react-native": "lottie-react-native (lottie-ios and lottie-android)",
} as const;

export type Platform = keyof typeof PLATFORMS;
export const PLATFORM_NAMES = Object.keys(PLATFORMS) as Platform[];

export interface CompatIssue {
  /** "missing": it won't show as designed. "slow": it plays, but may stutter or load slowly. */
  level: "missing" | "slow";
  platforms: Platform[];
  message: string;
  /** Names of the layers it's about, if it's about some. */
  layers: string[];
}

type Json = Record<string, any>;

const PHONES: Platform[] = ["ios", "android", "react-native"];
const ANDROID: Platform[] = ["android", "react-native"];

/** One thing to look for in every layer. */
interface LayerRule {
  level: CompatIssue["level"];
  platforms: Platform[];
  message: string;
  test: (layer: Json) => boolean;
}

/**
 * What players can't do, from their source code (lottie-web 5.12, lottie-ios 4.6,
 * lottie-android 6.6, dotlottie-rs 0.1). Scenes made with Keyform avoid most of
 * these by design; the rules also cover Lottie files from other tools.
 */
const RULES: LayerRule[] = [
  {
    level: "missing",
    platforms: PHONES,
    message: "brightness (luma) mattes aren't supported; use an alpha matte",
    test: (l) => l.tt === 3 || l.tt === 4,
  },
  {
    level: "missing",
    platforms: [...PHONES, "dotlottie"],
    message: "expressions don't run; turn them into keyframes",
    test: (l) => some(l, (v) => typeof v.x === "string" && "k" in v),
  },
  {
    level: "missing",
    platforms: PHONES,
    message: "layer effects aren't supported (except some drop shadows and blurs)",
    test: (l) => Array.isArray(l.ef) && l.ef.some((e: Json) => e.en !== 0),
  },
  {
    level: "missing",
    platforms: ANDROID,
    message: "merge paths are off unless the app turns them on (enableMergePathsForKitKatAndAbove)",
    test: (l) => some(l.shapes, (v) => v.ty === "mm"),
  },
  {
    level: "missing",
    platforms: ["ios"],
    message: "merge paths aren't supported",
    test: (l) => some(l.shapes, (v) => v.ty === "mm"),
  },
  {
    level: "missing",
    platforms: ANDROID,
    message: "intersecting masks act like ordinary ones",
    test: (l) => (l.masksProperties ?? []).some((m: Json) => m.mode === "i"),
  },
  {
    level: "missing",
    platforms: PLATFORM_NAMES,
    message: "live text needs its font installed in the app; turn it into shapes",
    test: (l) => l.ty === 5,
  },
  {
    level: "missing",
    platforms: PHONES,
    message: "3D layers are drawn flat",
    test: (l) => l.ddd === 1,
  },
];

/**
 * Check which Lottie players can't play an animation as designed. An empty list
 * means no known problems. It reads the file, and doesn't run the players.
 */
export function checkCompat(lottie: LottieJSON, platforms: readonly Platform[] = PLATFORM_NAMES): CompatIssue[] {
  const issues: CompatIssue[] = [];
  const add = (issue: CompatIssue) => {
    const affected = issue.platforms.filter((p) => platforms.includes(p));
    if (affected.length) issues.push({ ...issue, platforms: affected });
  };
  const assets = (lottie.assets ?? []) as Json[];
  const layers = [...lottie.layers, ...assets.flatMap((a) => (a.layers ?? []) as Json[])] as Json[];
  const nameOf = (l: Json) => String(l.nm ?? `layer ${l.ind}`);

  for (const { test, ...rule } of RULES) {
    const found = layers.filter(test);
    if (found.length) add({ ...rule, layers: [...new Set(found.map(nameOf))] });
  }

  for (const asset of assets) {
    if (typeof asset.p !== "string") continue;
    const users = [...new Set(layers.filter((l) => l.refId === asset.id).map(nameOf))];
    if (!asset.p.startsWith("data:")) {
      add({ level: "missing", platforms: PLATFORM_NAMES, message: `the picture ${asset.p} is a separate file the app has to supply`, layers: users });
      continue;
    }
    const info = imageInfo(fromDataUri(asset.p));
    if (!info) {
      add({ level: "missing", platforms: PHONES, message: "the picture isn't a PNG or JPEG", layers: users });
    } else if (info.width * info.height > 2048 * 2048) {
      add({ level: "slow", platforms: PHONES, message: `the picture is very large (${info.width}×${info.height}); 1280 pixels wide is plenty`, layers: users });
    }
  }

  // lottie-android stops using the graphics chip past four masks and mattes.
  const masks = layers.reduce((n, l) => n + (l.tt ? 1 : 0) + (l.masksProperties?.length ?? 0), 0);
  if (masks > 4) {
    add({ level: "slow", platforms: ANDROID, message: `${masks} masks; above 4, lottie-android switches to slower drawing`, layers: [] });
  }
  if (layers.length > 200) {
    add({ level: "slow", platforms: PLATFORM_NAMES, message: `${layers.length} layers; phones may stutter. Combine shapes that move together`, layers: [] });
  }
  const bytes = JSON.stringify(lottie).length;
  if (bytes > 1_000_000) {
    add({ level: "slow", platforms: PLATFORM_NAMES, message: `the file is ${(bytes / 1e6).toFixed(1)} MB, which is slow to download. Use smaller pictures`, layers: [] });
  }
  return issues;
}

/** The result of checkCompat in words, a line for each issue. */
export function describeCompat(issues: CompatIssue[], platforms: readonly Platform[] = PLATFORM_NAMES): string {
  if (!issues.length) return `No known problems on ${platforms.join(", ")}.`;
  return issues
    .map((i) => `- ${i.platforms.join(", ")}: ${i.message}${i.layers.length ? ` (${i.layers.join(", ")})` : ""}${i.level === "slow" ? " [slow]" : ""}`)
    .join("\n");
}

function some(value: unknown, test: (v: Json) => boolean): boolean {
  if (!value || typeof value !== "object") return false;
  if (!Array.isArray(value) && test(value as Json)) return true;
  return Object.values(value).some((v) => some(v, test));
}
