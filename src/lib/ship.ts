// Ship state model. Each ship has runtime stats (q, r, fuel, hp, ...) plus a
// class identifier that points to a static lookup of class-specific limits and
// abilities. This keeps per-instance state lean and makes balance tweaks easy
// (one place to change all corvettes).

export type ShipClass = 'destroyer' | 'frigate' | 'corvette' | 'cargo';

export type Ship = {
  id: string;
  name: string;
  shipClass: ShipClass;
  q: number;
  r: number;
  fuel: number;
  hp: number;
  passiveActive: boolean;
  depthCharges: number;
};

export type ShipClassStats = {
  fuelMax: number;
  hpMax: number;
  depthChargesInitial: number;
  moveRange: number; // hexes per turn
  detectionRange: number; // hexes (sonar/radar)
  visualScale: number; // mesh scale relative to destroyer baseline (1.0)
};

// Class-specific balancing. Edit here to rebalance globally.
export const SHIP_CLASS_STATS: Record<ShipClass, ShipClassStats> = {
  destroyer: {
    fuelMax: 100,
    hpMax: 100,
    depthChargesInitial: 6,
    moveRange: 3,
    detectionRange: 2,
    visualScale: 1.0,
  },
  frigate: {
    fuelMax: 120,
    hpMax: 90,
    depthChargesInitial: 8,
    moveRange: 2,
    detectionRange: 4,
    visualScale: 0.85,
  },
  corvette: {
    fuelMax: 80,
    hpMax: 60,
    depthChargesInitial: 4,
    moveRange: 2,
    detectionRange: 1,
    visualScale: 0.65,
  },
  cargo: {
    fuelMax: 200, // long-range merchant
    hpMax: 80,
    depthChargesInitial: 0, // unarmed
    moveRange: 1, // slow (~12 knots)
    detectionRange: 1,
    visualScale: 1.15,
  },
};

export function createShip(opts: {
  id: string;
  name: string;
  shipClass: ShipClass;
  q: number;
  r: number;
}): Ship {
  const stats = SHIP_CLASS_STATS[opts.shipClass];
  return {
    id: opts.id,
    name: opts.name,
    shipClass: opts.shipClass,
    q: opts.q,
    r: opts.r,
    fuel: stats.fuelMax,
    hp: stats.hpMax,
    passiveActive: false,
    depthCharges: stats.depthChargesInitial,
  };
}
