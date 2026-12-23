import { isKeyframes } from "./bounds.js";
import type { Animatable, Layer, Scene } from "./schema.js";
import { sampleTrack } from "./track.js";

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
