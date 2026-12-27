/*
 * Marching squares iso-contour tracer producing CLOSED, consistently oriented loops.
 *
 * Orientation: every loop keeps the inside (value ≥ threshold) on its right-hand side
 * when walked on screen (y down). Outer boundaries therefore run clockwise (positive
 * shoelace area) and holes run counter-clockwise (negative area).
 */

// Edge codes inside a cell: top, right, bottom, left.
const T = 0;
const R = 1;
const B = 2;
const L = 3;
// Corner bits: top-left 8, top-right 4, bottom-right 2, bottom-left 1.
const TL = 8;
const TR = 4;
const BR = 2;
const BL = 1;

const MID: readonly (readonly [number, number])[] = [
  [0.5, 0],
  [1, 0.5],
  [0.5, 1],
  [0, 0.5],
];
const CORNER_POS: Readonly<Record<number, readonly [number, number]>> = {
  [TL]: [0, 0],
  [TR]: [1, 0],
  [BR]: [1, 1],
  [BL]: [0, 1],
};

function sharedCorner(a: number, b: number): number {
  const key = Math.min(a, b) * 4 + Math.max(a, b);
  switch (key) {
    case T * 4 + R:
      return TR;
    case R * 4 + B:
      return BR;
    case B * 4 + L:
      return BL;
    case T * 4 + L:
      return TL;
    default:
      return 0;
  }
}

/** Orient segment a–b so that the inside lies on its right. */
function orient(a: number, b: number, bits: number): [number, number] {
  let corner = sharedCorner(a, b);
  if (corner === 0) {
    // segment between opposite edges: test any inside corner
    corner = [TL, TR, BR, BL].find((c) => (bits & c) !== 0) ?? TL;
  }
  const inside = (bits & corner) !== 0;
  const [ax, ay] = MID[a];
  const [bx, by] = MID[b];
  const [qx, qy] = CORNER_POS[corner];
  const cross = (bx - ax) * (qy - ay) - (by - ay) * (qx - ax);
  return cross > 0 === inside ? [a, b] : [b, a];
}

const UNDIRECTED: Readonly<Record<number, readonly (readonly [number, number])[]>> = {
  1: [[L, B]],
  2: [[B, R]],
  3: [[L, R]],
  4: [[T, R]],
  6: [[T, B]],
  7: [[L, T]],
  8: [[L, T]],
  9: [[T, B]],
  11: [[T, R]],
  12: [[L, R]],
  13: [[B, R]],
  14: [[L, B]],
};

/** DIRECTED[case * 2 + centreInside] → flat list of directed edge pairs. */
const DIRECTED: number[][] = (() => {
  const table: number[][] = [];
  for (let c = 0; c < 16; c++) {
    for (let centre = 0; centre < 2; centre++) {
      let segs: readonly (readonly [number, number])[] = UNDIRECTED[c] ?? [];
      if (c === 5) {
        // tr + bl inside
        segs = centre ? [[L, T], [B, R]] : [[T, R], [L, B]];
      } else if (c === 10) {
        // tl + br inside
        segs = centre ? [[T, R], [L, B]] : [[L, T], [B, R]];
      }
      const flat: number[] = [];
      for (const [a, b] of segs) flat.push(...orient(a, b, c));
      table[c * 2 + centre] = flat;
    }
  }
  return table;
})();

/**
 * Trace all iso-contours of `field` (w × h, row-major) at `threshold`.
 * The outermost ring of samples must be below the threshold so every contour closes.
 * Returns loops in field coordinates (sample (i, j) sits at x = i, y = j), each as an
 * interleaved Float32Array WITHOUT a repeated closing point.
 */
export function traceContours(
  field: ArrayLike<number>,
  w: number,
  h: number,
  threshold: number,
): Float32Array[] {
  const next = new Int32Array(w * h * 2).fill(-1);
  for (let j = 0; j < h - 1; j++) {
    const row = j * w;
    for (let i = 0; i < w - 1; i++) {
      const k = row + i;
      const vtl = field[k];
      const vtr = field[k + 1];
      const vbl = field[k + w];
      const vbr = field[k + w + 1];
      const bits =
        (vtl >= threshold ? TL : 0) |
        (vtr >= threshold ? TR : 0) |
        (vbr >= threshold ? BR : 0) |
        (vbl >= threshold ? BL : 0);
      if (bits === 0 || bits === 15) continue;
      const centre = (vtl + vtr + vbl + vbr) / 4 >= threshold ? 1 : 0;
      const segs = DIRECTED[bits * 2 + centre];
      for (let s = 0; s < segs.length; s += 2) {
        next[edgeId(segs[s], k, w)] = edgeId(segs[s + 1], k, w);
      }
    }
  }

  const loops: Float32Array[] = [];
  const visited = new Uint8Array(next.length);
  const buf: number[] = [];
  for (let start = 0; start < next.length; start++) {
    if (next[start] < 0 || visited[start]) continue;
    buf.length = 0;
    let e = start;
    while (e >= 0 && !visited[e]) {
      visited[e] = 1;
      const cell = e >> 1;
      const i = cell % w;
      const j = (cell - i) / w;
      const va = field[cell];
      if ((e & 1) === 0) {
        // horizontal edge (i, j) → (i + 1, j)
        const vb = field[cell + 1];
        const t = vb === va ? 0.5 : (threshold - va) / (vb - va);
        buf.push(i + t, j);
      } else {
        // vertical edge (i, j) → (i, j + 1)
        const vb = field[cell + w];
        const t = vb === va ? 0.5 : (threshold - va) / (vb - va);
        buf.push(i, j + t);
      }
      e = next[e];
    }
    if (buf.length >= 6) loops.push(Float32Array.from(buf));
  }
  return loops;
}

/** Global id of a cell edge: horizontal edges are even, vertical edges odd. */
function edgeId(edge: number, k: number, w: number): number {
  switch (edge) {
    case T:
      return k * 2;
    case B:
      return (k + w) * 2;
    case L:
      return k * 2 + 1;
    default:
      return (k + 1) * 2 + 1;
  }
}
