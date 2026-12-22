import svgpath from "svgpath";

type Pt = [number, number];

/** A Lottie bezier shape: vertices with in/out tangents relative to each vertex. */
export interface LottieBezier {
  i: Pt[];
  o: Pt[];
  v: Pt[];
  c: boolean;
}

/**
 * Convert SVG path data into Lottie bezier shapes, one per subpath.
 * Supports every SVG command: arcs become cubics, quadratics are raised to cubics.
 * Throws if the data can't be read or draws nothing.
 */
export function svgPathToBeziers(d: string): LottieBezier[] {
  const parsed = svgpath(d) as unknown as { err: string; abs(): { unarc(): { unshort(): { segments: (string | number)[][] } } } };
  if (parsed.err) throw new Error(`Path "${shorten(d)}" can't be read: ${parsed.err.replace(/^SvgPath: /, "")}`);
  const { segments } = parsed.abs().unarc().unshort();

  const out: LottieBezier[] = [];
  let cur: LottieBezier | null = null;
  let pen: Pt = [0, 0];
  let start: Pt = [0, 0];

  const finish = () => {
    if (cur && cur.v.length > 1) out.push(cur);
    cur = null;
  };
  const begin = (p: Pt) => {
    finish();
    cur = { i: [[0, 0]], o: [[0, 0]], v: [p], c: false };
    pen = p;
    start = p;
  };
  const cubicTo = (c1: Pt, c2: Pt, p: Pt) => {
    if (!cur) begin(pen);
    const b = cur!;
    const last = b.v.length - 1;
    b.o[last] = sub(c1, b.v[last]!);
    b.v.push(p);
    b.i.push(sub(c2, p));
    b.o.push([0, 0]);
    pen = p;
  };
  const lineTo = (p: Pt) => cubicTo(pen, p, p);

  for (const seg of segments) {
    const cmd = seg[0] as string;
    const n = seg.slice(1) as number[];
    switch (cmd) {
      case "M":
        begin([n[0]!, n[1]!]);
        break;
      case "L":
        lineTo([n[0]!, n[1]!]);
        break;
      case "H":
        lineTo([n[0]!, pen[1]]);
        break;
      case "V":
        lineTo([pen[0], n[0]!]);
        break;
      case "C":
        cubicTo([n[0]!, n[1]!], [n[2]!, n[3]!], [n[4]!, n[5]!]);
        break;
      case "Q": {
        const q: Pt = [n[0]!, n[1]!];
        const p: Pt = [n[2]!, n[3]!];
        const c1: Pt = [pen[0] + (2 / 3) * (q[0] - pen[0]), pen[1] + (2 / 3) * (q[1] - pen[1])];
        const c2: Pt = [p[0] + (2 / 3) * (q[0] - p[0]), p[1] + (2 / 3) * (q[1] - p[1])];
        cubicTo(c1, c2, p);
        break;
      }
      case "Z":
      case "z": {
        if (cur) {
          const b = cur as LottieBezier;
          const last = b.v.length - 1;
          // If the path already returned to its start, merge the duplicate end vertex.
          if (last > 0 && near(b.v[last]!, b.v[0]!)) {
            b.i[0] = b.i[last]!;
            b.v.pop();
            b.i.pop();
            b.o.pop();
          }
          b.c = true;
          const s = start;
          finish();
          pen = s;
        }
        break;
      }
      default:
        throw new Error(`Unsupported SVG path command "${cmd}"`);
    }
  }
  finish();
  if (out.length === 0) throw new Error(`Path "${shorten(d)}" draws nothing`);
  return out.map(roundBezier);
}

function shorten(d: string): string {
  return d.length > 60 ? d.slice(0, 59) + "…" : d;
}
function sub(a: Pt, b: Pt): Pt {
  return [a[0] - b[0], a[1] - b[1]];
}
function near(a: Pt, b: Pt): boolean {
  return Math.abs(a[0] - b[0]) < 1e-6 && Math.abs(a[1] - b[1]) < 1e-6;
}
function r(n: number): number {
  return Math.round(n * 1000) / 1000 || 0;
}
function roundBezier(b: LottieBezier): LottieBezier {
  const rp = (p: Pt): Pt => [r(p[0]), r(p[1])];
  return { i: b.i.map(rp), o: b.o.map(rp), v: b.v.map(rp), c: b.c };
}
