// Ship state model. Each ship has runtime stats (q, r, fuel, hp, ...) plus a
// class identifier that points to a static lookup of class-specific limits and
// abilities. This keeps per-instance state lean and makes balance tweaks easy
// (one place to change all corvettes).

export type ShipClass = 'destroyer' | 'frigate' | 'corvette' | 'cargo' | 'tanker';

export type Ship = {
  id: string;
  name: string;
  shipClass: ShipClass;
  q: number;
  r: number;
  fuel: number;
  // Distributable fuel held in the tanker's cargo hold — drained when the
  // tanker refuels other ships, NOT consumed by the tanker's own movement.
  // Always 0 for non-tanker classes (their `fuel` IS their only tank).
  cargoFuel: number;
  hp: number;
  passiveActive: boolean;
  depthCharges: number;
  // True if the player actively moved this ship in the current cruise tick.
  // While true, the ship will NOT auto-follow the convoy on the next advance
  // (the convoy "leaves it behind"); resets to false after each advance if
  // the ship is still within tether range of any cargo.
  isMovingIndependently: boolean;
};

export type ShipClassStats = {
  fuelMax: number;
  // Distributable cargo-fuel capacity (0 for everything but tankers). Split
  // out from fuelMax because a tanker's own propulsion tank is small relative
  // to its cargo hold — burning the cargo to push the tanker around would
  // misrepresent how fleet oilers actually worked.
  cargoFuelMax: number;
  hpMax: number;
  depthChargesInitial: number;
  moveRange: number; // hexes per turn
  detectionRange: number; // hexes (sonar/radar)
  visualScale: number; // mesh scale relative to destroyer baseline (1.0)
  // Fuel consumption per turn. `fuelCruise` is the passive draw every ship
  // pays just for being underway with the convoy (boilers running, station-
  // keeping). `fuelManeuver` is the extra cost per hex when the PLAYER moves
  // the ship — sharp maneuvers burn more than steady cruising.
  fuelCruise: number;
  fuelManeuver: number;
};

// Class-specific balancing. Edit here to rebalance globally.
//
// Fuel capacity scale (base 100 = Keeling/Fletcher destroyer ≈ 490 t fuel oil):
//   destroyer 100 | frigate 70 (Captain-class ≈ 350 t)
//   corvette 45 (Flower-class ≈ 230 t) | cargo 350 (Liberty Ship ≈ 1800 t)
// Cargos far outclass escorts because they're built for ocean crossings;
// escorts have to refuel from cargo holds during long passages.
export const SHIP_CLASS_STATS: Record<ShipClass, ShipClassStats> = {
  destroyer: {
    fuelMax: 100,
    cargoFuelMax: 0,
    hpMax: 100,
    depthChargesInitial: 6,
    moveRange: 3,
    detectionRange: 2,
    visualScale: 1.0,
    fuelCruise: 0.5,
    fuelManeuver: 3.0,
  },
  frigate: {
    fuelMax: 70,
    cargoFuelMax: 0,
    hpMax: 90,
    depthChargesInitial: 8,
    moveRange: 2,
    detectionRange: 4,
    visualScale: 0.85,
    fuelCruise: 0.3,
    fuelManeuver: 2.0,
  },
  corvette: {
    fuelMax: 45,
    cargoFuelMax: 0,
    hpMax: 60,
    depthChargesInitial: 4,
    moveRange: 2,
    detectionRange: 1,
    visualScale: 0.65,
    fuelCruise: 0.1,
    fuelManeuver: 1.0,
  },
  cargo: {
    fuelMax: 350, // long-range merchant (Liberty Ship, ocean crossing)
    cargoFuelMax: 0,
    hpMax: 80,
    depthChargesInitial: 0, // unarmed
    moveRange: 1, // slow (~12 knots)
    detectionRange: 1,
    visualScale: 1.15,
    fuelCruise: 0.4,
    fuelManeuver: 5.0,
  },
  tanker: {
    // Total capacity 1000: 100 propulsion + 900 distributable cargo. Real
    // fleet oilers (Cimarron-class etc.) carried ~6× more transferable fuel
    // than self-fuel; this 9:1 split exaggerates that to make the tanker's
    // role as the convoy's lifeline tactically obvious.
    fuelMax: 100,
    cargoFuelMax: 900,
    hpMax: 70, // huge but soft target (volatile cargo, no armor)
    depthChargesInitial: 0,
    moveRange: 1,
    detectionRange: 1,
    visualScale: 1.25,
    fuelCruise: 0.8,
    fuelManeuver: 6.0,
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
    cargoFuel: stats.cargoFuelMax,
    hp: stats.hpMax,
    passiveActive: false,
    depthCharges: stats.depthChargesInitial,
    isMovingIndependently: false,
  };
}
