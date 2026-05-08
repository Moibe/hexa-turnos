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

// All hexes within `maxRange` of `from`, EXCLUDING `from` itself and any hex
// listed in `occupied` (other ships block movement targets).
export function getReachableHexes(
  from: Axial,
  maxRange: number,
  occupied: Set<string> = new Set()
): Axial[] {
  const cells: Axial[] = [];
  for (let dq = -maxRange; dq <= maxRange; dq++) {
    const dr1 = Math.max(-maxRange, -dq - maxRange);
    const dr2 = Math.min(maxRange, -dq + maxRange);
    for (let dr = dr1; dr <= dr2; dr++) {
      if (dq === 0 && dr === 0) continue;
      const q = from.q + dq;
      const r = from.r + dr;
      if (occupied.has(q + ',' + r)) continue;
      cells.push({ q, r });
    }
  }
  return cells;
}

export function shipMoveRange(ship: Ship): number {
  return SHIP_CLASS_STATS[ship.shipClass].moveRange;
}

// A ship can move to `to` if (a) it's not the same hex, (b) within range, and
// (c) the destination isn't occupied by ANOTHER ship (own hex doesn't block).
export function canShipMove(ship: Ship, to: Axial, allShips: Ship[] = []): boolean {
  if (ship.q === to.q && ship.r === to.r) return false;
  if (hexDistance({ q: ship.q, r: ship.r }, to) > shipMoveRange(ship)) return false;
  for (const s of allShips) {
    if (s.id === ship.id) continue;
    if (s.q === to.q && s.r === to.r) return false;
  }
  return true;
}
