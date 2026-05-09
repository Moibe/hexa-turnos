export type Axial = { q: number; r: number };

export type HexCell = {
  q: number;
  r: number;
  x: number;
  z: number;
  height: number;
  color: string;
};

const SQRT3 = Math.sqrt(3);

// Pointy-top hex layout: each hex has pointy vertices at +Z/-Z (top/bottom in
// world XZ) and flat edges at left/right. In iso NE view this projects to
// vertices at upper-right/lower-left on screen and flat sides at upper-left/
// lower-right diagonals. The Board's CylinderGeometry default (first vertex
// on +Z) matches this layout so adjacent flat-sides meet without gaps.
export function axialToWorld(q: number, r: number, size = 1): { x: number; z: number } {
  return {
    x: size * SQRT3 * (q + r / 2),
    z: size * 1.5 * r,
  };
}

export function worldToAxial(x: number, z: number, size = 1): Axial {
  return {
    q: (x / SQRT3 - z / 3) / size,
    r: (z / 1.5) / size,
  };
}

export function axialRound(q: number, r: number): Axial {
  // Standard cube-coord rounding to find the nearest hex
  const x = q;
  const zCube = r;
  const y = -x - zCube;
  let rx = Math.round(x);
  let ry = Math.round(y);
  let rz = Math.round(zCube);
  const xDiff = Math.abs(rx - x);
  const yDiff = Math.abs(ry - y);
  const zDiff = Math.abs(rz - zCube);
  if (xDiff > yDiff && xDiff > zDiff) rx = -ry - rz;
  else if (yDiff > zDiff) ry = -rx - rz;
  else rz = -rx - ry;
  return { q: rx, r: rz };
}

// Temporarily flat: all hexes share one ocean-blue tone so the user can
// gauge the gameplay feel without color noise. Restore the multi-tone
// palette by uncommenting the block below when done evaluating.
const PALETTE = [
  '#3b82c4',
];
// const PALETTE = [
//   '#0a3d62', // deep ocean
//   '#1e5f8a', // deep blue
//   '#2b6cb0', // mid blue
//   '#3b82c4', // ocean blue
//   '#5ba3d0', // soft blue
//   '#7ec0e0', // shallow blue
//   '#a8d8e8', // foam
// ];

// Deterministic hash from (q, r, seed) → [0, 1). Same coords always yield the same
// value, so hex color stays stable as the user pans across an infinite world.
function hash2D(q: number, r: number, seed: number): number {
  let h = seed | 0;
  h = Math.imul(h ^ (q | 0), 0x85ebca6b);
  h = Math.imul(h ^ (r | 0), 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

export function buildBoard(
  centerQ: number,
  centerR: number,
  radius: number,
  size = 1,
  seed = 1,
  tileHeight = 0.4
): HexCell[] {
  const cells: HexCell[] = [];
  for (let dq = -radius; dq <= radius; dq++) {
    const dr1 = Math.max(-radius, -dq - radius);
    const dr2 = Math.min(radius, -dq + radius);
    for (let dr = dr1; dr <= dr2; dr++) {
      const q = centerQ + dq;
      const r = centerR + dr;
      const { x, z } = axialToWorld(q, r, size);
      const colorIdx = Math.floor(hash2D(q, r, seed) * PALETTE.length);
      cells.push({ q, r, x, z, height: tileHeight, color: PALETTE[colorIdx] });
    }
  }
  return cells;
}
