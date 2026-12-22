/** Turns the edge of an area into smooth curves. */

type Point = [number, number];

/**
 * The outlines where `inside(x, y)` crosses 0.5, as closed loops. It gets pixel
 * coordinates, and is asked about one pixel beyond each side too. Pixels count from
 * their centers, so half-covered edge pixels put the line between pixels.
 */
export function outlines(inside: (x: number, y: number) => number, x0: number, y0: number, x1: number, y1: number): Point[][] {
  const cols = x1 - x0 + 3;
  const rows = y1 - y0 + 3;
  const v = new Float32Array(cols * rows);
  for (let r = 1; r < rows - 1; r++) for (let c = 1; c < cols - 1; c++) v[r * cols + c] = inside(x0 + c - 1, y0 + r - 1);

  // Marching squares. Each crossing is on the edge between two samples: horizontal
  // edges have even keys, vertical ones odd. `next` says where the line goes from it.
  const next = new Map<number, number>();
  const at = (key: number): Point => {
    const i = key >> 1;
    const c = i % cols;
    const r = (i / cols) | 0;
    const a = v[i]!;
    const b = v[key & 1 ? i + cols : i + 1]!;
    const t = (0.5 - a) / (b - a);
    return key & 1 ? [x0 + c - 0.5, y0 + r - 0.5 + t] : [x0 + c - 0.5 + t, y0 + r - 0.5];
  };
  for (let r = 0; r < rows - 1; r++) {
    for (let c = 0; c < cols - 1; c++) {
      const i = r * cols + c;
      const tl = v[i]! >= 0.5, tr = v[i + 1]! >= 0.5, bl = v[i + cols]! >= 0.5, br = v[i + cols + 1]! >= 0.5;
      const k = (tl ? 8 : 0) | (tr ? 4 : 0) | (br ? 2 : 0) | (bl ? 1 : 0);
      if (k === 0 || k === 15) continue;
      const T = i * 2, B = (i + cols) * 2, L = i * 2 + 1, R = (i + 1) * 2 + 1;
      // The area is always on the right-hand side.
      const go = (from: number, to: number) => next.set(from, to);
      if (k === 8) go(L, T);
      else if (k === 4) go(T, R);
      else if (k === 2) go(R, B);
      else if (k === 1) go(B, L);
      else if (k === 12) go(L, R);
      else if (k === 6) go(T, B);
      else if (k === 3) go(R, L);
      else if (k === 9) go(B, T);
      else if (k === 7) go(T, L);
      else if (k === 11) go(R, T);
      else if (k === 13) go(B, R);
      else if (k === 14) go(L, B);
      else if (k === 10) (go(L, T), go(R, B));
      else (go(T, R), go(B, L));
    }
  }
  const loops: Point[][] = [];
  while (next.size) {
    const start = next.keys().next().value!;
    const loop: Point[] = [];
    let key: number | undefined = start;
    while (key !== undefined && next.has(key)) {
      const p = at(key);
      const last = loop.at(-1);
      if (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) > 0.05) loop.push(p);
      const to: number = next.get(key)!;
      next.delete(key);
      key = to;
    }
    if (loop.length > 3) loops.push(loop);
  }
  return loops;
}

/** Signed area of a loop: tells how big it is, and holes from outsides. */
export function loopArea(loop: Point[]): number {
  let sum = 0;
  loop.forEach(([x, y], i) => {
    const [u, w] = loop[(i + 1) % loop.length]!;
    sum += x * w - u * y;
  });
  return sum / 2;
}

/**
 * Fit smooth curves through a loop, keeping its corners sharp. Returns SVG path data.
 * `error` is how far the curve may be from the points, in pixels.
 */
export function smoothPath(loop: Point[], error: number, scale = 1): string {
  const f = (n: number) => String(Math.round(n * scale * 100) / 100);
  const pt = (p: Point) => `${f(p[0])} ${f(p[1])}`;
  const round = asEllipse(loop, error);
  if (round) {
    const { cx, cy, rx, ry } = round;
    // Holes run the other way around from outsides. That's what keeps them open.
    const way = loopArea(loop) > 0 ? 1 : 0;
    return `M${pt([cx + rx, cy])}A${f(rx)} ${f(ry)} 0 1 ${way} ${pt([cx - rx, cy])}A${f(rx)} ${f(ry)} 0 1 ${way} ${pt([cx + rx, cy])}Z`;
  }
  let cuts = findCuts(loop, error);
  let pieces = draw(loop, cuts, error);
  // Where the drawing strays from the picture, a corner was missed, such as one of the two at
  // the end of a thin stroke, which then comes out as a spike. Put it back.
  // It can take more than one before the worst place gets better, so keep the best try.
  let worst = strays(loop, cuts, pieces);
  let least = worst?.off ?? 0;
  let tried = cuts;
  for (let tries = 0; worst && worst.off >= MAX_STRAY && tries < 12; tries++) {
    tried = mend(loop, tried, worst);
    const again = draw(loop, tried, error);
    worst = strays(loop, tried, again);
    if ((worst?.off ?? 0) < least) [cuts, pieces, least] = [tried, again, worst?.off ?? 0];
  }

  let d = `M${pt(cuts[0]!.at)}`;
  pieces.forEach((piece, i) => {
    const to = cuts[(i + 1) % cuts.length]!.at;
    if (piece.arc) d += `A${f(piece.arc.r)} ${f(piece.arc.r)} 0 0 ${piece.arc.sweep} ${pt(to)}`;
    else if (piece.curves) for (const [, c1, c2, end] of piece.curves) d += `C${pt(c1)} ${pt(c2)} ${pt(end)}`;
    else d += `L${pt(to)}`;
  });
  return `${d}Z`;
}

/** Well drawn shapes stay within a pixel of the outline they're made from. */
const MAX_STRAY = 1.2;

/** What's drawn from one cut to the next: part of a circle, curves, or a straight line. */
interface Piece {
  arc?: Arc;
  curves?: Bezier[];
}

function draw(loop: Point[], cuts: Cut[], error: number): Piece[] {
  return cuts.map((from, i): Piece => {
    const to = cuts[(i + 1) % cuts.length]!;
    if (from.arc) return { arc: from.arc };
    if (from.line) return {};
    const run = runBetween(loop, from.i, to.i);
    const length = run.length - 1;
    run[0] = from.at;
    run[length] = to.at;
    // Pictures round corners off a little, so leave out the points right next to one.
    const inner = run.filter((p, k) => k === 0 || k === length || ((!from.sharp || dist(p, from.at) > 1.6) && (!to.sharp || dist(p, to.at) > 1.6)));
    if (straight(inner, error * (from.sharp && to.sharp ? 0.9 : 0.45))) return {};
    const out = from.sharp ? null : (from.way ?? tangentAt(loop, from.i));
    const back = to.sharp ? null : neg(to.way ?? tangentAt(loop, to.i));
    return { curves: fitCurve(even(inner), out, back, error * 0.7) };
  });
}

/** The point of the outline that's farthest from what was drawn for it, not counting parts of circles. */
function strays(loop: Point[], cuts: Cut[], pieces: Piece[]): { off: number; cut: number; i: number } | null {
  let worst: { off: number; cut: number; i: number } | null = null;
  pieces.forEach((piece, cut) => {
    if (piece.arc) return;
    const from = cuts[cut]!;
    const to = cuts[(cut + 1) % cuts.length]!;
    const line = [from.at];
    for (const c of piece.curves ?? []) for (let k = 1; k <= 16; k++) line.push(bez(c, k / 16));
    line.push(to.at);
    runBetween(loop, from.i, to.i).forEach((p, k) => {
      // The picture's own corners are blunt, so right next to one it's the picture that strays.
      if ((from.sharp && dist(p, loop[from.i]!) < 2) || (to.sharp && dist(p, loop[to.i]!) < 2)) return;
      let off = Infinity;
      for (let q = 1; q < line.length; q++) off = Math.min(off, toEdge(p, line[q - 1]!, line[q]!));
      if (!worst || off > worst.off) worst = { off, cut, i: (from.i + k) % loop.length };
    });
  });
  return worst;
}

/** How far a point is from the straight line between two others. */
function toEdge(p: Point, a: Point, b: Point): number {
  const [x, y] = sub(b, a);
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * x + (p[1] - a[1]) * y) / (x * x + y * y || 1)));
  return dist(p, [a[0] + x * t, a[1] + y * t]);
}

/** Cut the outline at a point that was missed too. */
function mend(loop: Point[], cuts: Cut[], { cut, i }: { cut: number; i: number }): Cut[] {
  const after = (cut + 1) % cuts.length;
  // A corner close by may have been put where its sides would meet without this one.
  const misplaced = (c: Cut, k: number) => (k === cut || k === after) && !c.arc && dist(c.at, loop[c.i]!) > 1 && dist(loop[c.i]!, loop[i]!) < 12;
  const mended = cuts.map((c, k) => (misplaced(c, k) ? { ...c, at: loop[c.i]! } : c));
  const from = mended[cut]!;
  if (i === from.i || i === mended[after]!.i) return mended;
  mended[cut] = { ...from, line: false };
  mended.splice(cut + 1, 0, { i, at: loop[i]!, sharp: true, line: false });
  return mended;
}

/** Where a loop is cut into lines and curves. */
interface Cut {
  /** The point of the loop it's at. */
  i: number;
  at: Point;
  /** A corner, rather than a line running smoothly into a curve. */
  sharp: boolean;
  /** What comes after it is a straight line. */
  line: boolean;
  /** What comes after it is part of a circle. */
  arc?: Arc;
  /** Which way it goes here, if that's known. */
  way?: Point;
}

interface Line {
  from: number;
  to: number;
  p: Point;
  d: Point;
}

const runBetween = (loop: Point[], from: number, to: number) => {
  const n = loop.length;
  return Array.from({ length: ((to - from + n) % n || n) + 1 }, (_, k) => loop[(from + k) % n]!);
};
const nearestOn = ({ p, d }: { p: Point; d: Point }, q: Point): Point => {
  const t = (q[0] - p[0]) * d[0] + (q[1] - p[1]) * d[1];
  return [p[0] + d[0] * t, p[1] + d[1] * t];
};

function findCuts(loop: Point[], error: number): Cut[] {
  const n = loop.length;
  const ahead = (from: number, to: number) => (to - from + n) % n;
  let lines: Line[] = straights(loop, error).map((l) => ({ from: l.from, to: l.to, p: mean(l.points), d: l.d }));

  // One edge found in two pieces is one line. Apart, both can pass for bits of a curve.
  for (let k = 0; k < lines.length && lines.length > 1; k++) {
    const a = lines[k]!;
    const b = lines[(k + 1) % lines.length]!;
    if (ahead(a.to, b.from) > 24 || a.d[0] * b.d[0] + a.d[1] * b.d[1] < 0.9995) continue;
    const run = runBetween(loop, a.from, b.to);
    const [p, d] = [mean(run), a.d[0] === 0 || a.d[1] === 0 ? a.d : b.d[0] === 0 || b.d[1] === 0 ? b.d : axis(run)];
    // Another stroke joining on the far side can leave a small dent between them.
    const off = (l: Line) => dist(l.p, nearestOn({ p, d }, l.p));
    if (off(a) + off(b) > error * 0.5 || run.some((q) => dist(q, nearestOn({ p, d }, q)) > error * 1.6)) continue;
    lines = lines.filter((l) => l !== a && l !== b);
    lines.push({ from: a.from, to: b.to, p, d });
    lines.sort((x, y) => x.from - y.from);
    k = -1;
  }

  // Flat ends, like those of a letter's strokes.
  const sharp = new Set<number>();
  const arcs = new Map<Line, Arc>();
  for (const a of [...lines]) {
    const b = lines[(lines.indexOf(a) + 1) % lines.length]!;
    if (a === b || ahead(a.to, b.from) > 40) continue;
    const round = roundEnd(loop, a, b);
    const end = ahead(a.to, b.from) < 4 || ahead(a.to, b.from) > 24 ? null : flatEnd(loop, a, b, error);
    if (round && round.off < (end ? offFlat(loop, a, b, end) : round.arc.r < 1.6 ? 1 : 0.24)) {
      arcs.set(a, round.arc);
      continue;
    }
    if (!end) continue;
    a.to = end.from;
    b.from = end.to;
    sharp.add(end.from).add(end.to);
    lines.splice(lines.indexOf(a) + 1, 0, end);
  }

  // Round corners between two lines. A little straight piece inside one is part of it.
  for (let k = 0; k < lines.length && lines.length > 1; k++) {
    const a = lines[k]!;
    if (arcs.has(a)) continue;
    for (let skip = 0; skip < 3 && skip < lines.length - 1; skip++) {
      const b = lines[(k + 1 + skip) % lines.length]!;
      const between = Array.from({ length: skip }, (_, s) => lines[(k + 1 + s) % lines.length]!);
      const gap = ahead(a.to, b.from);
      if (gap < 6 || between.some((l) => ahead(l.from, l.to) > gap * 0.25)) break;
      const from = nearestOn(a, loop[a.to]!), to = nearestOn(b, loop[b.from]!);
      const arc = asCorner(runBetween(loop, a.to, b.from), a.d, b.d, from, to, error);
      // The corner can take a little of each side, not all of it.
      if (!arc || dist(arc.start, from) > dist(loop[a.from]!, from) / 2 || dist(arc.end, to) > dist(loop[b.to]!, to) / 2) continue;
      arcs.set(a, arc);
      lines = lines.filter((l) => !between.includes(l));
      k = lines.indexOf(a);
      break;
    }
  }

  // Corners, except inside lines and arcs. One next to the end of a line is where that line ends.
  const starts = new Map<number, Line>();
  const ends = new Map<number, Line>();
  const found = corners(loop);
  lines.forEach((a, k) => {
    const b = lines[(k + 1) % lines.length]!;
    if (arcs.has(a) || a.to === b.from) return;
    const gap = ahead(a.to, b.from);
    const met = a !== b && gap <= 7 ? meeting(a.p, a.d, b.p, b.d) : null;
    if (!met || dist(met, loop[a.to]!) > 6 || dist(met, loop[b.from]!) > 6) return;
    // Two lines that nearly touch meet in a corner.
    const at = (a.to + (gap >> 1)) % n;
    a.to = b.from = at;
    sharp.add(at);
  });
  for (const i of found) {
    if (lines.some((a, k) => arcs.has(a) && ahead(a.to, i) <= ahead(a.to, lines[(k + 1) % lines.length]!.from))) continue;
    if ([...sharp].some((c) => Math.min(ahead(c, i), ahead(i, c)) <= 3)) continue;
    const ending = lines.find((l) => Math.min(ahead(l.to, i), ahead(i, l.to)) <= 5 && !sharp.has(l.to));
    const starting = lines.find((l) => Math.min(ahead(l.from, i), ahead(i, l.from)) <= 5 && !sharp.has(l.from));
    if (!ending && !starting && lines.some((l) => ahead(l.from, i) <= ahead(l.from, l.to))) continue;
    if (ending) ending.to = i;
    if (starting) starting.from = i;
    sharp.add(i);
  }
  // Lines go on until the outline really leaves them. If it does so at an angle, that's a corner.
  const used = (i: number, own: Line) => lines.some((l) => l !== own && ahead(l.from, i) <= ahead(l.from, l.to));
  lines.forEach((l, k) => {
    for (const side of [1, -1] as const) {
      const end = side > 0 ? l.to : l.from;
      if (sharp.has(end) || arcs.has(side > 0 ? l : lines[(k - 1 + lines.length) % lines.length]!)) continue;
      let i = end;
      for (let step = 0; step < n / 4; step++) {
        const on = (i + side + n) % n;
        if (used(on, l) || dist(loop[on]!, nearestOn(l, loop[on]!)) > error * 0.65) break;
        i = on;
        if (sharp.has(i)) break;
      }
      const near = [...sharp].find((c) => Math.min(ahead(c, i), ahead(i, c)) <= 4 && !used(c, l));
      if (near !== undefined) i = near;
      else {
        const after = Array.from({ length: 4 }, (_, j) => loop[(i + side * (j + 2) + n * 2) % n]!);
        const way = axis(after);
        if (Math.abs(way[0] * l.d[1] - way[1] * l.d[0]) < 0.5 || dist(loop[l.from]!, loop[l.to]!) < 8) continue;
        sharp.add(i);
      }
      if (side > 0) l.to = i;
      else l.from = i;
    }
  });

  // From corner to corner in one go, where that's straight: pieces of it are less exact.
  const all = [...sharp].sort((a, b) => a - b);
  all.forEach((from, k) => {
    const to = all[(k + 1) % all.length]!;
    if (from === to || arcs.size) return;
    const run = runBetween(loop, from, to);
    const core = run.filter((p) => dist(p, run[0]!) > 1.8 && dist(p, run.at(-1)!) > 1.8);
    if (core.length < 8) return;
    const p = mean(core);
    let d = axis(core);
    const third = Math.floor(core.length / 3);
    const middle = mean(core.slice(third, -third));
    if (dist(middle, nearestOn({ p, d }, middle)) > error * 0.3 || core.some((q) => dist(q, nearestOn({ p, d }, q)) > error * 0.9)) return;
    const old = lines.find((l) => ahead(from, l.from) + ahead(l.from, l.to) <= ahead(from, to) && (l.d[0] === 0 || l.d[1] === 0));
    if (old) d = old.d;
    lines = lines.filter((l) => ahead(from, l.from) + ahead(l.from, l.to) > ahead(from, to));
    lines.push({ from, to, p, d });
  });
  lines.sort((a, b) => a.from - b.from);

  // Short pieces of a gentle curve look straight, but there the outline turns away no faster
  // after the piece than along it. A real line ends more clearly.
  const next = new Map(lines.map((l, k) => [l, lines[(k + 1) % lines.length]!]));
  lines = lines.filter((l, k) => {
    const long = dist(loop[l.from]!, loop[l.to]!);
    const ends = [
      { i: l.from, side: -1, done: sharp.has(l.from) || arcs.has(lines[(k - 1 + lines.length) % lines.length]!) },
      { i: l.to, side: 1, done: sharp.has(l.to) || arcs.has(l) },
    ].filter((e) => !e.done);
    if (ends.length === 2 && long < 20) return false;
    return ends.every(({ i, side }) => {
      let on = i;
      for (let step = 0; step < n / 2 && dist(loop[on]!, loop[i]!) < long / 2; step++) on = (on + side + n) % n;
      return dist(loop[on]!, nearestOn(l, loop[on]!)) > Math.max(1.5, long * 0.05);
    });
  });
  // An arc leads from one line to the next, so without that one it goes too.
  lines.forEach((l, k) => lines[(k + 1) % lines.length] !== next.get(l) && arcs.delete(l));
  for (const l of lines) (starts.set(l.from, l), ends.set(l.to, l));
  let marks = [...new Set([...sharp, ...starts.keys(), ...ends.keys()])].sort((a, b) => a - b);

  // Smooth loops are cut where they turn level or upright: curves join best there.
  if (marks.length < 2) {
    for (const c of [0, 1] as const) {
      for (const sign of [1, -1]) {
        let e = 0;
        loop.forEach((p, i) => {
          if (p[c] * sign > loop[e]![c] * sign) e = i;
        });
        if (marks.every((k) => Math.min(ahead(k, e), ahead(e, k)) > n / 12)) marks = [...marks, e].sort((a, b) => a - b);
      }
    }
  }

  // Short straight edges, like the end of a letter's stroke, only show between two corners.
  marks.forEach((from, k) => {
    const to = marks[(k + 1) % marks.length]!;
    if (starts.has(from) || from === to || !sharp.has(from) || !sharp.has(to)) return;
    const run = runBetween(loop, from, to);
    const core = run.filter((p) => dist(p, run[0]!) > 1.1 && dist(p, run.at(-1)!) > 1.1);
    if (core.length < 3) return;
    const p = mean(core);
    let d = axis(core);
    if (d[0] * (run.at(-1)![0] - run[0]![0]) + d[1] * (run.at(-1)![1] - run[0]![1]) < 0) d = neg(d);
    if (core.some((q) => dist(q, nearestOn({ p, d }, q)) > error * 0.7)) return;
    if (Math.abs(d[0]) < 0.09) d = [0, Math.sign(d[1])];
    else if (Math.abs(d[1]) < 0.09) d = [Math.sign(d[0]), 0];
    const line = { from, to, p, d };
    starts.set(from, line);
    ends.set(to, line);
  });

  return marks.map((i, k) => {
    const before = ends.get(i);
    const after = starts.get(i);
    const cut: Cut = { i, at: loop[i]!, sharp: sharp.has(i), line: !!after };
    if (cut.sharp) {
      // The picture's own corner is a little blunt. The real one is where both sides meet.
      const a = before ?? carryOn(sideOf(loop, i, -1, ahead(marks[(k - 1 + marks.length) % marks.length]!, i) || n), after);
      const b = after ?? carryOn(sideOf(loop, i, 1, ahead(i, marks[(k + 1) % marks.length]!) || n), before);
      const met = "p" in a && "p" in b ? meeting(a.p, a.d, b.p, b.d) : "p" in a ? crossing(b as Path, a) : crossing(a, b);
      const line = before ?? after;
      if (met && dist(met, loop[i]!) < 3) cut.at = met;
      else if (line) cut.at = nearestOn(line, loop[i]!);
      return cut;
    }
    const line = after ?? before;
    if (line) (cut.at = nearestOn(line, loop[i]!)), (cut.way = line.d);
    return cut;
  }).map((cut, k, all) => {
    const arc = ends.has(cut.i) && arcs.get(ends.get(cut.i)!);
    if (arc) {
      cut.arc = arc;
      cut.at = arc.start;
      all[(k + 1) % all.length]!.at = arc.end;
    }
    return cut;
  });
}

/** A half circle between two lines that run side by side, like the end of a stroke with round ends. */
function roundEnd(loop: Point[], a: Line, b: Line): { arc: Arc; off: number } | null {
  if (a.d[0] * b.d[0] + a.d[1] * b.d[1] > -0.985) return null;
  const run = runBetween(loop, a.to, b.from);
  const tip = run.reduce((m, p) => ((p[0] - m[0]) * a.d[0] + (p[1] - m[1]) * a.d[1] > 0 ? p : m));
  const across = sub(nearestOn(b, tip), nearestOn(a, tip));
  const r = Math.hypot(across[0], across[1]) / 2;
  if (r < 0.4 || r > 12) return null;
  const back = (l: Line): Point => {
    const p = nearestOn(l, tip);
    return [p[0] - a.d[0] * r, p[1] - a.d[1] * r];
  };
  const [start, end] = [back(a), back(b)];
  const c: Point = [(start[0] + end[0]) / 2, (start[1] + end[1]) / 2];
  const past = run.filter((p) => (p[0] - c[0]) * a.d[0] + (p[1] - c[1]) * a.d[1] > 0);
  if (!past.length) return null;
  const off = Math.sqrt(mean(past.map((p): Point => [(dist(p, c) - r) ** 2, 0]))[0]);
  // Very thin strokes are all blur at the end, so there this only has to be close.
  if (off > Math.max(0.3, Math.min(0.45, 1.2 / r))) return null;
  return { arc: { r, sweep: a.d[0] * across[1] - a.d[1] * across[0] > 0 ? 1 : 0, start, end }, off };
}

/** How far the outline is from a flat end, on average. */
function offFlat(loop: Point[], a: Line, b: Line, end: Line): number {
  const [from, to] = [meeting(a.p, a.d, end.p, end.d)!, meeting(end.p, end.d, b.p, b.d)!];
  const run = runBetween(loop, a.to, b.from);
  const near = (p: Point) => {
    const on = nearestOn(end, p);
    const inside = (on[0] - from[0]) * (on[0] - to[0]) + (on[1] - from[1]) * (on[1] - to[1]) <= 0;
    return Math.min(inside ? dist(p, on) : Infinity, dist(p, nearestOn(a, p)), dist(p, nearestOn(b, p)));
  };
  return Math.sqrt(mean(run.map((p): Point => [near(p) ** 2, 0]))[0]);
}

/** A short straight edge between two lines, at an angle to both. */
function flatEnd(loop: Point[], a: Line, b: Line, error: number): Line | null {
  const n = loop.length;
  const run = runBetween(loop, a.to, b.from);
  const near = (l: Line, p: Point) => dist(p, nearestOn(l, p)) < 0.35;
  // How far both sides carry on.
  let first = 0;
  let last = run.length - 1;
  while (first < last && near(a, run[first + 1]!)) first++;
  while (last > first && near(b, run[last - 1]!)) last--;
  const core = run.slice(first, last + 1).filter((p) => dist(p, run[first]!) > 1.1 && dist(p, run[last]!) > 1.1);
  if (core.length < 3) return null;
  const p = mean(core);
  let d = axis(core);
  const [s, e] = [run[first]!, run[last]!];
  if (d[0] * (e[0] - s[0]) + d[1] * (e[1] - s[1]) < 0) d = neg(d);
  if (core.some((q) => dist(q, nearestOn({ p, d }, q)) > error * 0.5)) return null;
  if (Math.abs(d[0]) < 0.09) d = [0, Math.sign(d[1])];
  else if (Math.abs(d[1]) < 0.09) d = [Math.sign(d[0]), 0];
  const from = meeting(a.p, a.d, p, d);
  const to = meeting(p, d, b.p, b.d);
  if (!from || !to || Math.abs(a.d[0] * d[1] - a.d[1] * d[0]) < 0.4 || Math.abs(b.d[0] * d[1] - b.d[1] * d[0]) < 0.4) return null;
  const closest = (q: Point) => run.reduce((m, x, k) => (dist(x, q) < dist(run[m]!, q) ? k : m), 0);
  const [f, t] = [closest(from), closest(to)];
  if (f >= t || dist(run[f]!, from) > 1.2 || dist(run[t]!, to) > 1.2) return null;
  return { from: (a.to + f) % n, to: (a.to + t) % n, p, d };
}

/** The points next to one on a loop, on one side, up to halfway to the next cut. */
function sideOf(loop: Point[], i: number, side: 1 | -1, room: number): Point[] {
  const n = loop.length;
  const run = Array.from({ length: Math.max(4, Math.min(12, (room * 0.6) | 0)) + 1 }, (_, k) => loop[(i + side * k + n * 2) % n]!);
  return run;
}

/** A place on a curve, by how far along it is. */
type Path = (s: number) => Point;

/** Where a curve comes from before its first points, which are blunted by the corner there. */
function carryOn(points: Point[], other?: Line): Path {
  // The corner can sit a little way into the other side.
  const off = other ? points.findIndex((p) => dist(p, nearestOn(other, p)) > 0.5) : 0;
  const run = points.length - off >= 5 && off > 0 ? points.slice(off - 1) : points;
  const at = [0];
  for (let i = 1; i < run.length; i++) at.push(at[i - 1]! + dist(run[i]!, run[i - 1]!));
  const from = at.findIndex((s) => s > 1.4);
  const use = run.map((p, i) => ({ p, s: at[i]! })).slice(Math.max(1, Math.min(from, run.length - 3)));
  // Bend only as much as there are points to tell from.
  const terms = use.length >= 6 ? 3 : 2;
  const fit = ([0, 1] as const).map((c) => {
    const m = Array.from({ length: terms }, () => new Float64Array(terms + 1));
    for (const { p, s } of use) {
      for (let r = 0; r < terms; r++) {
        for (let k = 0; k < terms; k++) m[r]![k]! += s ** (r + k);
        m[r]![terms]! += s ** r * p[c];
      }
    }
    return solve(m) ?? [run[0]![c]];
  });
  return (s) => [fit[0]!.reduce((v, k, i) => v + k * s ** i, 0), fit[1]!.reduce((v, k, i) => v + k * s ** i, 0)];
}

/** Where a curve meets a line or another curve, close to where they start. */
function crossing(a: Path, b: Path | { p: Point; d: Point }): Point | null {
  const steps = Array.from({ length: 81 }, (_, k) => -2.5 + k * 0.05);
  const others = typeof b === "function" ? steps.map(b) : null;
  let best: Point | null = null;
  let least = 0.12;
  for (const s of steps) {
    const p = a(s);
    const q = others ? others.reduce((m, o) => (dist(o, p) < dist(m, p) ? o : m)) : nearestOn(b as { p: Point; d: Point }, p);
    if (dist(p, q) < least) [least, best] = [dist(p, q), q];
  }
  return best;
}

/** The same path with a point every pixel or so, so no stretch counts more than another. */
function even(run: Point[]): Point[] {
  const at = [0];
  for (let i = 1; i < run.length; i++) at.push(at[i - 1]! + dist(run[i]!, run[i - 1]!));
  const total = at.at(-1)!;
  const steps = Math.max(2, Math.round(total));
  const out: Point[] = [run[0]!];
  let i = 1;
  for (let k = 1; k < steps; k++) {
    const s = (total * k) / steps;
    while (at[i]! < s) i++;
    const t = (s - at[i - 1]!) / (at[i]! - at[i - 1]! || 1);
    out.push([run[i - 1]![0] + (run[i]![0] - run[i - 1]![0]) * t, run[i - 1]![1] + (run[i]![1] - run[i - 1]![1]) * t]);
  }
  out.push(run.at(-1)!);
  return out;
}

function meeting(p: Point, d: Point, q: Point, e: Point): Point | null {
  const cross = d[0] * e[1] - d[1] * e[0];
  if (Math.abs(cross) < 0.25) return null;
  const t = ((q[0] - p[0]) * e[1] - (q[1] - p[1]) * e[0]) / cross;
  return [p[0] + d[0] * t, p[1] + d[1] * t];
}

/** The straight stretches of a loop, in order. */
function straights(loop: Point[], error: number): { from: number; to: number; points: Point[]; d: Point }[] {
  const n = loop.length;
  // How many points on from `i` a line within `slack` pixels can go.
  const reach = (i: number, slack: number) => {
    const a = loop[i]!;
    let base = 0, low = -Infinity, high = Infinity, k = 1;
    for (; k < n; k++) {
      const p = loop[(i + k) % n]!;
      const l = dist(a, p);
      if (l < slack * 2) continue;
      const angle = Math.atan2(p[1] - a[1], p[0] - a[0]);
      if (low === -Infinity) base = angle;
      let turn = angle - base;
      if (turn > Math.PI) turn -= 2 * Math.PI;
      if (turn < -Math.PI) turn += 2 * Math.PI;
      const room = Math.asin(Math.min(1, (slack * 2) / l));
      if (turn < low || turn > high) break;
      low = Math.max(low, turn - room);
      high = Math.min(high, turn + room);
    }
    return k - 1;
  };
  const slack = error * 0.5;
  const long = loop.map((_, i) => ({ i, k: reach(i, slack) })).filter((s) => s.k >= 12);
  long.sort((a, b) => b.k - a.k);
  const taken = new Uint8Array(n);
  const found: { from: number; to: number; points: Point[]; d: Point }[] = [];
  for (const { i: start, k: most } of long) {
    // Stop where a longer line starts.
    let i = start;
    let k = 0;
    while (k <= most && !taken[(i + k) % n]) k++;
    const whole = --k;
    // A gentle curve passes for straight too, but its middle is off to one side.
    // It may only be one end that curves, so see if a shorter piece is straight.
    const bent = (from: number, count: number) => {
      const all = Array.from({ length: count + 1 }, (_, j) => loop[(from + j) % n]!);
      const third = Math.floor(all.length / 3);
      const [ma, mb, mc] = [mean(all.slice(0, third)), mean(all.slice(third, -third)), mean(all.slice(-third))];
      const off = Math.abs((mc[0] - ma[0]) * (mb[1] - ma[1]) - (mc[1] - ma[1]) * (mb[0] - ma[0])) / (dist(ma, mc) || 1);
      return off / Math.max(0.03, Math.min(0.09, dist(ma, mc) / 250));
    };
    while (k >= 12 && bent(i, k) > 1) {
      const less = Math.max(1, Math.round(k * 0.12));
      if (bent(i + less, k - less) < bent(i, k - less)) i = (i + less) % n;
      k -= less;
    }
    if (k < (k < whole ? 24 : 12)) continue;
    const all = Array.from({ length: k + 1 }, (_, j) => loop[(i + j) % n]!);
    for (let j = 0; j <= k; j++) taken[(i + j) % n] = 1;
    // Leave out the ends where they start to turn.
    const core = all.slice(Math.floor(all.length * 0.2), Math.ceil(all.length * 0.8));
    const c = mean(core);
    let d = axis(core);
    const stray = (p: Point) => Math.abs((p[0] - c[0]) * d[1] - (p[1] - c[1]) * d[0]) > error * 0.3;
    let first = 1;
    let last = k - 1;
    while (first < k / 4 && (stray(all[first]!) || stray(all[first + 1]!))) first++;
    while (last > (k * 3) / 4 && (stray(all[last]!) || stray(all[last - 1]!))) last--;
    const points = all.slice(first, last + 1);
    d = axis(points);
    // Almost level or upright means level or upright.
    const drift = dist(points[0]!, points.at(-1)!);
    if (Math.abs(d[0]) * drift < 0.6 && Math.abs(d[0]) < 0.05) d = [0, Math.sign(d[1])];
    if (Math.abs(d[1]) * drift < 0.6 && Math.abs(d[1]) < 0.05) d = [Math.sign(d[0]), 0];
    found.push({ from: (i + first) % n, to: (i + last) % n, points, d });
  }
  return found.sort((a, b) => a.from - b.from);
}

const dist = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const sub = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1]];
const neg = (a: Point): Point => [-a[0], -a[1]];
const unit = (a: Point): Point => {
  const l = Math.hypot(a[0], a[1]) || 1;
  return [a[0] / l, a[1] / l];
};

const mean = (ps: Point[]): Point => [ps.reduce((s, p) => s + p[0], 0) / ps.length, ps.reduce((s, p) => s + p[1], 0) / ps.length];
/** The direction points are spread along, from the first to the last. */
function axis(ps: Point[]): Point {
  const [mx, my] = mean(ps);
  let xx = 0, xy = 0, yy = 0;
  for (const [x, y] of ps) {
    xx += (x - mx) ** 2;
    xy += (x - mx) * (y - my);
    yy += (y - my) ** 2;
  }
  const angle = Math.atan2(2 * xy, xx - yy) / 2;
  const d: Point = [Math.cos(angle), Math.sin(angle)];
  const along = sub(ps.at(-1)!, ps[0]!);
  return d[0] * along[0] + d[1] * along[1] < 0 ? neg(d) : d;
}

function tangentAt(loop: Point[], i: number): Point {
  const n = loop.length;
  const r = Math.min(5, n >> 2);
  const d = unit(sub(loop[(i + r) % n]!, loop[(i - r + n) % n]!));
  // Round shapes should leave their widest points exactly level or upright.
  if (Math.abs(d[0]) < 0.12) return [0, Math.sign(d[1])];
  if (Math.abs(d[1]) < 0.12) return [Math.sign(d[0]), 0];
  return d;
}

function straight(run: Point[], error: number): boolean {
  const a = run[0]!;
  const b = run.at(-1)!;
  const l = dist(a, b);
  if (l < 0.01) return false;
  return run.every((p) => Math.abs((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) / l < error);
}

interface Arc {
  r: number;
  sweep: 0 | 1;
  start: Point;
  end: Point;
}

/**
 * A round corner between two straight sides, or the round end of a pill:
 * part of a circle that both sides run into smoothly. Null if it isn't one.
 */
function asCorner(run: Point[], d: Point, e: Point, p: Point, q: Point, error: number): Arc | null {
  const dot = (a: Point, b: Point) => a[0] * b[0] + a[1] * b[1];
  const along = (a: Point, v: Point, t: number): Point => [a[0] + v[0] * t, a[1] + v[1] * t];
  const turn = d[0] * e[1] - d[1] * e[0];
  const middle = run[run.length >> 1]!;
  // Which way it bends, also when the sides are parallel.
  const side = Math.sign(d[0] * (q[1] - p[1]) - d[1] * (q[0] - p[0]));
  if (!side) return null;
  const inward: Point = [-d[1] * side, d[0] * side];

  const fits: { r: number; start: Point; end: Point }[] = [];
  if (dot(d, e) < -0.999) {
    const r = Math.abs(dot(sub(q, p), inward)) / 2;
    const tip = Math.max(...run.map((x) => dot(sub(x, p), d)));
    for (let k = -4; k <= 4; k++) {
      const start = along(p, d, tip - r + k * 0.15);
      fits.push({ r, start, end: along(start, inward, 2 * r) });
    }
  } else {
    if (Math.sign(turn) !== side || Math.abs(turn) < 0.17) return null;
    const met = meeting(p, d, q, e);
    if (!met || dot(sub(met, p), d) < 0 || dot(sub(q, met), e) < 0) return null;
    const half = Math.acos(Math.max(-1, Math.min(1, dot(d, e)))) / 2;
    const guess = dist(met, middle) / (1 / Math.cos(half) - 1);
    for (let k = -20; k <= 20; k++) {
      const r = guess * (1 + k * 0.01);
      const t = r * Math.tan(half);
      fits.push({ r, start: along(met, d, -t), end: along(met, e, t) });
    }
  }
  let best: (typeof fits)[number] | null = null;
  let least = Infinity;
  for (const fit of fits) {
    const c = along(fit.start, inward, fit.r);
    let far = 0;
    for (const x of run) {
      const before = dot(sub(x, fit.start), d);
      const after = dot(sub(x, fit.end), e);
      const off = before < 0 ? dot(sub(x, fit.start), inward) : after > 0 ? dot(sub(x, fit.end), [-e[1] * side, e[0] * side]) : dist(x, c) - fit.r;
      far = Math.max(far, Math.abs(off));
    }
    if (far < least) [least, best] = [far, fit];
  }
  // A tiny flat end is never far from round, so small ones have to fit better.
  return best && best.r > 1.5 && least <= Math.min(error * 1.3, best.r * 0.12) ? { ...best, sweep: side > 0 ? 1 : 0 } : null;
}

/** Where a loop turns sharply. Compares the way in and the way out over a few pixels. */
function corners(loop: Point[]): number[] {
  const n = loop.length;
  const most = Math.floor(n / 8);
  // Far apart, small turns show. Up close, so do two corners right next to each other.
  const wide = turnsAt(loop, Math.max(2, Math.min(6, most)), 0.62);
  const close = most >= 3 ? turnsAt(loop, Math.min(4, most), 0.75) : [];
  return [...close, ...wide.filter((i) => close.every((c) => Math.min((c - i + n) % n, (i - c + n) % n) > 4))].sort((a, b) => a - b);
}

/** How far a corner in a picture can be from the real one. */
const BLUNT = 0.35;

/** Where a loop turns more than `least` radians, looking `reach` points to both sides. */
function turnsAt(loop: Point[], reach: number, least: number): number[] {
  const n = loop.length;
  const turn = loop.map((_, i) => {
    const way = (side: 1 | -1) => {
      const run = Array.from({ length: reach + 1 }, (_, k) => loop[(i + side * k + n * 2) % n]!);
      return unit(sub(mean(run.slice(2)), run[0]!));
    };
    const a = way(-1);
    const b = way(1);
    return Math.acos(Math.max(-1, Math.min(1, -(a[0] * b[0] + a[1] * b[1]))));
  });
  const window = Math.min(reach, 3 + (reach > 4 ? 3 : 0));
  return turn.flatMap((t, i) => {
    if (t < least) return [];
    for (let k = -window; k <= window; k++) {
      const other = turn[(i + k + n) % n]!;
      if (other > t || (other === t && k < 0)) return [];
    }
    // A tight curve can turn as much as a wide corner, but stays further from where its sides would meet.
    const side = (dir: 1 | -1) => {
      const run = Array.from({ length: 4 }, (_, k) => loop[(i + dir * (k + reach - 2) + n * 2) % n]!);
      return { p: mean(run), d: axis(run) };
    };
    const [before, after] = [side(-1), side(1)];
    const met = n > 24 && t < 0.8 && meeting(before.p, before.d, after.p, after.d);
    if (met && dist(met, loop[i]!) > BLUNT + t * 0.4) return [];
    return [i];
  });
}

function asEllipse(loop: Point[], error: number): { cx: number; cy: number; rx: number; ry: number } | null {
  if (loop.length < 8) return null;
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const [x, y] of loop) {
    x0 = Math.min(x0, x);
    x1 = Math.max(x1, x);
    y0 = Math.min(y0, y);
    y1 = Math.max(y1, y);
  }
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  let rx = (x1 - x0) / 2, ry = (y1 - y0) / 2;
  if (Math.max(rx, ry) > 12 * Math.min(rx, ry)) return null;
  if (Math.abs(rx - ry) < error * 2) rx = ry = (rx + ry) / 2;
  const small = Math.min(rx, ry);
  const off = loop.map(([x, y]) => Math.abs(Math.hypot((x - cx) / rx, (y - cy) / ry) - 1) * small);
  const worst = Math.max(...off);
  // A thin bar is never far from a thin ellipse either, but it's fuller.
  if (Math.abs(Math.abs(loopArea(loop)) / (Math.PI * rx * ry) - 1) > 0.05) return null;
  return worst < Math.max(error * 1.6, small * 0.012) ? { cx, cy, rx, ry } : null;
}

type Bezier = [Point, Point, Point, Point];

/** Schneider's algorithm: as few cubic curves as it takes to stay within `error`. */
function fitCurve(points: Point[], out: Point | null, back: Point | null, error: number, depth = 0): Bezier[] {
  const first = points[0]!;
  const last = points.at(-1)!;
  if (points.length <= 2) {
    const third = dist(first, last) / 3;
    const [v, w] = [out ?? unit(sub(last, first)), back ?? unit(sub(first, last))];
    return [[first, [first[0] + v[0] * third, first[1] + v[1] * third], [last[0] + w[0] * third, last[1] + w[1] * third], last]];
  }
  let u = [0];
  for (let i = 1; i < points.length; i++) u.push(u[i - 1]! + dist(points[i]!, points[i - 1]!));
  const total = u.at(-1)! || 1;
  u = u.map((v) => v / total);
  let curve = bezierFor(points, u, out, back);
  let worst = farthest(points, curve, u);
  for (let i = 0; i < 6 && worst.far > error && worst.far < error * 12; i++) {
    u = u.map((t, k) => nearer(curve, points[k]!, t));
    curve = bezierFor(points, u, out, back);
    worst = farthest(points, curve, u);
  }
  if (worst.far <= error || depth > 12) return [curve];
  const cut = Math.max(1, Math.min(points.length - 2, worst.at));
  const r = Math.min(5, cut, points.length - 1 - cut);
  const mid = unit(sub(points[cut - r]!, points[cut + r]!));
  return [...fitCurve(points.slice(0, cut + 1), out, mid, error, depth + 1), ...fitCurve(points.slice(cut), neg(mid), back, error, depth + 1)];
}

const bez = ([a, b, c, d]: Bezier, t: number): Point => {
  const s = 1 - t;
  const w = [s * s * s, 3 * s * s * t, 3 * s * t * t, t * t * t] as const;
  return [w[0] * a[0] + w[1] * b[0] + w[2] * c[0] + w[3] * d[0], w[0] * a[1] + w[1] * b[1] + w[2] * c[1] + w[3] * d[1]];
};

/**
 * The curve closest to the points, by least squares. Where the direction at an end
 * is known, its control point only moves along it; otherwise it's free.
 */
function bezierFor(points: Point[], u: number[], out: Point | null, back: Point | null): Bezier {
  const p0 = points[0]!;
  const p3 = points.at(-1)!;
  // Each unknown moves a control point: which one, and how far per step in x and y.
  const ways: { end: 0 | 1; v: Point }[] = [
    ...(out ? [out] : ([[1, 0], [0, 1]] as Point[])).map((v) => ({ end: 0 as const, v })),
    ...(back ? [back] : ([[1, 0], [0, 1]] as Point[])).map((v) => ({ end: 1 as const, v })),
  ];
  const m = ways.map(() => new Float64Array(ways.length + 1));
  points.forEach((p, i) => {
    const t = u[i]!;
    const s = 1 - t;
    const b = [3 * s * s * t, 3 * s * t * t];
    const start = s * s * s + b[0]!;
    const end = t * t * t + b[1]!;
    const rest = [p[0] - p0[0] * start - p3[0] * end, p[1] - p0[1] * start - p3[1] * end];
    ways.forEach((w, r) => {
      ways.forEach((x, c) => (m[r]![c]! += b[w.end]! * b[x.end]! * (w.v[0] * x.v[0] + w.v[1] * x.v[1])));
      m[r]![ways.length]! += b[w.end]! * (w.v[0] * rest[0]! + w.v[1] * rest[1]!);
    });
  });
  const found = solve(m);
  const third = dist(p0, p3) / 3;
  const c1: Point = [p0[0], p0[1]];
  const c2: Point = [p3[0], p3[1]];
  const length = [0, 0];
  if (found) ways.forEach(({ end, v }, k) => {
    const c = end ? c2 : c1;
    c[0] += v[0] * found[k]!;
    c[1] += v[1] * found[k]!;
    length[end] = (end ? back : out) ? found[k]! : 1;
  });
  // Too few points, or a handle pointing backwards or far away: go for a plain curve.
  const wild = (c: Point, from: Point, l: number) => !found || l < third * 0.05 || dist(c, from) > third * 9;
  if (wild(c1, p0, length[0]!) || wild(c2, p3, length[1]!)) {
    const [v, w] = [out ?? unit(sub(p3, p0)), back ?? unit(sub(p0, p3))];
    return [p0, [p0[0] + v[0] * third, p0[1] + v[1] * third], [p3[0] + w[0] * third, p3[1] + w[1] * third], p3];
  }
  return [p0, c1, c2, p3];
}

/** Solve linear equations, one per row with the answer in the last column. Null if they don't have one solution. */
function solve(m: Float64Array[]): number[] | null {
  const n = m.length;
  for (let k = 0; k < n; k++) {
    let top = k;
    for (let r = k + 1; r < n; r++) if (Math.abs(m[r]![k]!) > Math.abs(m[top]![k]!)) top = r;
    [m[k], m[top]] = [m[top]!, m[k]!];
    if (Math.abs(m[k]![k]!) < 1e-6) return null;
    for (let r = 0; r < n; r++) {
      if (r === k) continue;
      const f = m[r]![k]! / m[k]![k]!;
      for (let c = k; c <= n; c++) m[r]![c]! -= f * m[k]![c]!;
    }
  }
  return m.map((row, k) => row[n]! / row[k]!);
}

function farthest(points: Point[], curve: Bezier, u: number[]): { far: number; at: number } {
  let far = 0;
  let at = points.length >> 1;
  points.forEach((p, i) => {
    const off = dist(p, bez(curve, u[i]!));
    if (off > far) {
      far = off;
      at = i;
    }
  });
  return { far, at };
}

/** One step of Newton's method towards the curve's closest point to `p`. */
function nearer(c: Bezier, p: Point, t: number): number {
  const s = 1 - t;
  const on = bez(c, t);
  const d1: Point = [0, 1].map((k) => 3 * (s * s * (c[1][k]! - c[0][k]!) + 2 * s * t * (c[2][k]! - c[1][k]!) + t * t * (c[3][k]! - c[2][k]!))) as Point;
  const d2: Point = [0, 1].map((k) => 6 * (s * (c[2][k]! - 2 * c[1][k]! + c[0][k]!) + t * (c[3][k]! - 2 * c[2][k]! + c[1][k]!))) as Point;
  const r = sub(on, p);
  const down = d1[0] ** 2 + d1[1] ** 2 + r[0] * d2[0] + r[1] * d2[1];
  if (Math.abs(down) < 1e-9) return t;
  return Math.max(0, Math.min(1, t - (r[0] * d1[0] + r[1] * d1[1]) / down));
}
