import type { Axial } from './hex';
import type { Ship } from './ship';
import { SHIP_CLASS_STATS } from './ship';

// Game rules. Pure functions only — no state, no side effects.

export function hexDistance(a: Axial, b: Axial): number {
  const ax = a.q;
  const az = a.r;
  const ay = -ax - az;
  const bx = b.q;
  const bz = b.r;
  const by = -bx - bz;
  return (Math.abs(ax - bx) + Math.abs(ay - by) + Math.abs(az - bz)) / 2;
}

// 6 axial neighbors for pointy-top hex grids. Exported so the UI layer
// (page.svelte) can highlight all neighbors when picking a "Girar" facing,
// and to keep this list as a single source of truth.
export const HEX_NEIGHBORS: ReadonlyArray<readonly [number, number]> = [
  [+1, 0], [-1, 0], [0, +1], [0, -1], [+1, -1], [-1, +1],
];

// BFS-based reachability. Returns every hex within `maxRange` STEPS of
// `from` along an unblocked path — so a ship can't "see" a hex on the other
// side of a wall of allies just because it's within radius. Occupied hexes
// are walls; the ship's own starting hex is implicit (not in `occupied`).
export function getReachableHexes(
  from: Axial,
  maxRange: number,
  occupied: Set<string> = new Set()
): Axial[] {
  const visited = new Set<string>();
  const fromKey = from.q + ',' + from.r;
  visited.add(fromKey);
  const queue: Array<{ q: number; r: number; d: number }> = [
    { q: from.q, r: from.r, d: 0 },
  ];
  const cells: Axial[] = [];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (cur.d > 0) cells.push({ q: cur.q, r: cur.r });
    if (cur.d >= maxRange) continue;
    for (const [dq, dr] of HEX_NEIGHBORS) {
      const nq = cur.q + dq;
      const nr = cur.r + dr;
      const key = nq + ',' + nr;
      if (visited.has(key)) continue;
      if (occupied.has(key)) continue;
      visited.add(key);
      queue.push({ q: nq, r: nr, d: cur.d + 1 });
    }
  }
  return cells;
}

// BFS shortest path from `from` to `to`, weaving around `occupied` hexes.
// Returns the path EXCLUDING `from` (so [waypoint1, ..., to]) or null if
// `to` isn't reachable within `maxSteps`. Used by the move handler to walk
// the ship through intermediate hexes — it can't ghost through allies, so
// detours cost extra fuel proportional to the longer path length.
export function findPath(
  from: Axial,
  to: Axial,
  occupied: Set<string>,
  maxSteps: number
): Axial[] | null {
  const fromKey = from.q + ',' + from.r;
  const toKey = to.q + ',' + to.r;
  if (fromKey === toKey) return [];
  const cameFrom = new Map<string, string | null>();
  cameFrom.set(fromKey, null);
  const queue: Array<{ q: number; r: number; d: number }> = [
    { q: from.q, r: from.r, d: 0 },
  ];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (cur.d >= maxSteps) continue;
    for (const [dq, dr] of HEX_NEIGHBORS) {
      const nq = cur.q + dq;
      const nr = cur.r + dr;
      const key = nq + ',' + nr;
      if (cameFrom.has(key)) continue;
      // The destination itself is allowed even if a ship sits on it (the
      // move-validation layer already vetoed that case). This guard only
      // skips occupied INTERMEDIATE hexes.
      if (occupied.has(key) && key !== toKey) continue;
      cameFrom.set(key, cur.q + ',' + cur.r);
      if (key === toKey) {
        const path: Axial[] = [];
        let k: string | null = toKey;
        while (k && k !== fromKey) {
          const [pq, pr] = k.split(',').map(Number);
          path.push({ q: pq, r: pr });
          k = cameFrom.get(k) ?? null;
        }
        return path.reverse();
      }
      queue.push({ q: nq, r: nr, d: cur.d + 1 });
    }
  }
  return null;
}

export function shipMoveRange(ship: Ship): number {
  const stats = SHIP_CLASS_STATS[ship.shipClass];
  // Submarines have two budgets: surfaced (diesel, longer) vs submerged
  // (battery, shorter). Other classes don't define moveRangeSubmerged and
  // always use the single `moveRange`.
  if (ship.submerged && stats.moveRangeSubmerged !== undefined) {
    return stats.moveRangeSubmerged;
  }
  return stats.moveRange;
}

// A ship can move to `to` if there's an UNBLOCKED path of length ≤ moveRange.
// "Blocked" is layer-relative: only ships in the SAME layer as the mover
// count as blockers. Surface ships block other surface ships; submerged
// subs block other submerged subs. Different layers ghost past each other
// — a submerged sub can move under a surface ship and vice versa.
export function canShipMove(ship: Ship, to: Axial, allShips: Ship[] = []): boolean {
  if (ship.q === to.q && ship.r === to.r) return false;
  const occupied = new Set<string>();
  for (const s of allShips) {
    if (s.id === ship.id) continue;
    if (s.submerged !== ship.submerged) continue;
    occupied.add(s.q + ',' + s.r);
  }
  if (occupied.has(to.q + ',' + to.r)) return false;
  const path = findPath({ q: ship.q, r: ship.r }, to, occupied, shipMoveRange(ship));
  return path !== null;
}
