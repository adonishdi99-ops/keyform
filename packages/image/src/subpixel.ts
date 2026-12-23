import { asWords, type Pixels } from "./pixels.js";

/** A channel says something about an edge if the two sides differ this much in it. */
const CONTRAST = 40;
/** How much more one end of the color range is covered than the other before an edge looks colored. */
const COLORED = 0.12;
/** An edge is at most this wide. */
const WIDE = 3;

/**
 * Windows draws text with "ClearType": it treats the red, green and blue stripes of
 * each screen pixel as three small ones, which leaves an orange line on one side of a
 * letter and a blue line on the other. In a screenshot, those would become parts of
 * their own. Give such edges the plain mix of both sides instead. Pictures without
 * them come back as they are.
 */
export function evenTextEdges(src: Pixels): Pixels {
  const { width: w, height: h, data: d } = src;
  // Red covers first on one side and last on the other, all in the same order of
  // stripes. A line that really is orange or blue has it both ways round.
  const votes = { rgb: { darker: 0, lighter: 0 }, bgr: { darker: 0, lighter: 0 } };
  let mixed = 0;
  const edges: Edge[] = [];
  const words = asWords(src);
  for (let y = 0; y < h; y++) {
    // How many pixels in a row, up to this one, have been the same.
    let same = 0;
    for (let x = 1; x < w - 1; x++) {
      const p = y * w + x;
      // An edge needs a difference within reach. Looking WIDE ahead covers the ones on the right.
      const ahead = Math.min(w - 1, x + WIDE);
      if (x === 1) for (let u = 1; u <= ahead; u++) same = words[y * w + u] === words[y * w + u - 1] ? same + 1 : 0;
      else if (x + WIDE < w) same = words[p + WIDE] === words[p + WIDE - 1] ? same + 1 : 0;
      if (same >= ahead - Math.max(0, x - WIDE)) continue;
      const edge = edgeAt(d, p, x, w);
      if (!edge) continue;
      if (edge.order) votes[edge.order][edge.side]++;
      else mixed++;
      edges.push(edge);
    }
  }
  const [rgb, bgr] = [votes.rgb.darker + votes.rgb.lighter, votes.bgr.darker + votes.bgr.lighter];
  const order = rgb >= bgr ? "rgb" : "bgr";
  const most = Math.max(rgb, bgr);
  const { darker, lighter } = votes[order];
  if (most < 24 || most < (rgb + bgr + mixed) * 0.8 || Math.min(darker, lighter) < most * 0.2) return src;

  const data = d.slice();
  for (const edge of edges) {
    if (edge.order !== order) continue;
    for (let c = 0; c < 3; c++) data[edge.p * 4 + c] = d[edge.left * 4 + c]! + (d[edge.right * 4 + c]! - d[edge.left * 4 + c]!) * edge.share;
  }
  return { width: w, height: h, data };
}

interface Edge {
  p: number;
  /** The pixels it's a mix of. */
  left: number;
  right: number;
  /** How much of it is the right side's color. */
  share: number;
  /** Which stripe comes first, or null if they don't cover in order. */
  order: "rgb" | "bgr" | null;
  /** Whether it gets darker or lighter from left to right. */
  side: "darker" | "lighter";
}

/** If a pixel lies between its neighbors in every channel, but further along in some than in others, it's a colored edge. */
function edgeAt(d: Uint8ClampedArray, p: number, x: number, w: number): Edge | null {
  if (d[p * 4 + 3]! < 255) return null;
  let best: { left: number; right: number; contrast: number } | null = null;
  for (let l = 1; l <= WIDE && x - l >= 0; l++) {
    for (let r = 1; l + r <= WIDE + 1 && x + r < w; r++) {
      const left = p - l;
      const right = p + r;
      if (d[left * 4 + 3]! < 255 || d[right * 4 + 3]! < 255) continue;
      let contrast = 0;
      let between = true;
      for (let c = 0; between && c < 3; c++) {
        const [a, v, b] = [d[left * 4 + c]!, d[p * 4 + c]!, d[right * 4 + c]!];
        between = v >= Math.min(a, b) - 3 && v <= Math.max(a, b) + 3;
        contrast += Math.abs(b - a);
      }
      // The nearest pixels that differ most are the two sides, unmixed.
      if (between && contrast > (best?.contrast ?? 0) + 6) best = { left, right, contrast };
    }
  }
  if (!best) return null;
  const { left, right } = best;
  const covered: number[] = [];
  let light = 0;
  for (let c = 0; c < 3; c++) {
    const a = d[left * 4 + c]!;
    const step = d[right * 4 + c]! - a;
    light += step;
    if (Math.abs(step) >= CONTRAST) covered.push(Math.max(0, Math.min(1, (d[p * 4 + c]! - a) / step)));
  }
  if (covered.length < 2) return null;
  const rise = covered.at(-1)! - covered[0]!;
  if (Math.max(...covered) - Math.min(...covered) < COLORED) return null;
  const rising = covered.every((t, i) => !i || t >= covered[i - 1]! - 0.03);
  const falling = covered.every((t, i) => !i || t <= covered[i - 1]! + 0.03);
  return {
    p,
    left,
    right,
    share: covered.reduce((s, t) => s + t, 0) / covered.length,
    // Going right, the blue stripe is the first to reach the next color on an RGB screen.
    order: rising && rise > 0 ? "rgb" : falling && rise < 0 ? "bgr" : null,
    side: light < 0 ? "darker" : "lighter",
  };
}
