// Ship state model. Each ship has runtime stats (q, r, fuel, hp, ...) plus a
// class identifier that points to a static lookup of class-specific limits and
// abilities. This keeps per-instance state lean and makes balance tweaks easy
// (one place to change all corvettes).

export type ShipClass =
  | 'destroyer'
  | 'frigate'
  | 'corvette'
  | 'cargo'
  | 'tanker'
  | 'submarine'
  | 'submarineIx';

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
  // Cargo tonnage carried. Strategic value — the whole point of escorting a
  // convoy is delivering this tonnage across the Atlantic. Currently only
  // cargo ships carry tonnage; the rest sit at 0 (escorts and tankers fight
  // for the convoy, they aren't the convoy's payload).
  tonnage: number;
  passiveActive: boolean;
  depthCharges: number;
  // True if the player actively moved this ship in the current cruise tick.
  // While true, the ship will NOT auto-follow the convoy on the next advance
  // (the convoy "leaves it behind"); resets to false after each advance if
  // the ship is still within tether range of any cargo.
  isMovingIndependently: boolean;
  // True ONLY while the ship is being passively drifted backward by the
  // system (driftBackward, currently triggered by fuel=0). It overrides the
  // visual rotation to force the bow toward the convoy heading even as the
  // ship slides backward — i.e. "adrift, not in command of its own steering".
  // Distinct from `fuel <= 0` because a player move that incidentally drains
  // the tank should still face direction of motion during the animation.
  isAdrift: boolean;
  // Submarine-only state. submerged = hull rendered as a translucent dark
  // silhouette + bubbles; periscopeUp = visible periscope mast when submerged
  // (the "tell" that telegraphs a sub's presence). Both default to false on
  // every ship; surface ships simply ignore them.
  submerged: boolean;
  periscopeUp: boolean;
  // Optional per-ship resting facing. When both are defined, the bow points
  // toward `axialToWorld(facingDq, facingDr)` at rest instead of the global
  // convoy heading. Set by the "Girar" action (submarines only today; any
  // class could in principle use it). Persists across moves so a sub keeps
  // its chosen heading until the player rotates it again.
  facingDq?: number;
  facingDr?: number;
  // Counter of consecutive own-turns the ship has spent facing OFF the
  // convoy heading. Increments at the start of each such turn and triggers
  // a one-hex backward drift when it crosses a small threshold — a mild
  // detether penalty for not pulling weight in the convoy direction. Resets
  // when the ship realigns or when the drift fires.
  offHeadingTurns: number;
};

export type ShipClassStats = {
  fuelMax: number;
  // Distributable cargo-fuel capacity (0 for everything but tankers). Split
  // out from fuelMax because a tanker's own propulsion tank is small relative
  // to its cargo hold — burning the cargo to push the tanker around would
  // misrepresent how fleet oilers actually worked.
  cargoFuelMax: number;
  hpMax: number;
  // Initial cargo tonnage for this class (0 for non-payload ships). Liberty
  // Ship-class merchants carried ~10,000 deadweight tons across the
  // Atlantic; we settle on 5000 as a per-cargo baseline so a full convoy of
  // four runs ~20,000 t — a tunable strategic objective.
  tonnageInitial: number;
  depthChargesInitial: number;
  moveRange: number; // hexes per turn (surfaced for subs, default for others)
  // Optional submerged move range. Submarines have TWO advance budgets: a
  // longer one surfaced (diesel engines, full speed) and a shorter one
  // submerged (battery-only electric power). Non-sub classes leave this
  // unset and fall back to `moveRange`.
  moveRangeSubmerged?: number;
  detectionRange: number; // hexes (sonar/radar)
  visualScale: number; // mesh scale relative to destroyer baseline (1.0)
  // Fuel consumption per turn. `fuelCruise` is the passive draw every ship
  // pays just for being underway with the convoy (boilers running, station-
  // keeping). `fuelManeuver` is the extra cost per hex when the PLAYER moves
  // the ship — sharp maneuvers burn more than steady cruising.
  fuelCruise: number;
  fuelManeuver: number;
  // HP this ship deals to a victim when ramming it (because the rammer drifted
  // backward into an occupied hex). Scales with mass + danger: a laden tanker
  // ramming a corvette is catastrophic; a corvette is mostly a love-tap.
  ramDamage: number;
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
    tonnageInitial: 0,
    depthChargesInitial: 6,
    moveRange: 3,
    detectionRange: 2,
    visualScale: 1.0,
    fuelCruise: 0.5,
    fuelManeuver: 3.0,
    ramDamage: 8,
  },
  frigate: {
    fuelMax: 70,
    cargoFuelMax: 0,
    hpMax: 90,
    tonnageInitial: 0,
    depthChargesInitial: 8,
    moveRange: 2,
    detectionRange: 4,
    visualScale: 0.85,
    fuelCruise: 0.3,
    fuelManeuver: 2.0,
    ramDamage: 10,
  },
  corvette: {
    fuelMax: 45,
    cargoFuelMax: 0,
    hpMax: 60,
    tonnageInitial: 0,
    depthChargesInitial: 4,
    moveRange: 2,
    detectionRange: 1,
    visualScale: 0.65,
    fuelCruise: 0.1,
    fuelManeuver: 1.0,
    ramDamage: 5,
  },
  cargo: {
    fuelMax: 350, // long-range merchant (Liberty Ship, ocean crossing)
    cargoFuelMax: 0,
    hpMax: 80,
    tonnageInitial: 5000, // ~half a Liberty Ship's deadweight per merchant
    depthChargesInitial: 0, // unarmed
    moveRange: 1, // slow (~12 knots)
    detectionRange: 1,
    visualScale: 1.15,
    fuelCruise: 0.4,
    fuelManeuver: 5.0,
    ramDamage: 18,
  },
  tanker: {
    // Total capacity 1000: 100 propulsion + 900 distributable cargo. Real
    // fleet oilers (Cimarron-class etc.) carried ~6× more transferable fuel
    // than self-fuel; this 9:1 split exaggerates that to make the tanker's
    // role as the convoy's lifeline tactically obvious.
    fuelMax: 100,
    cargoFuelMax: 900,
    hpMax: 70, // huge but soft target (volatile cargo, no armor)
    tonnageInitial: 0, // payload is fuel (in cargoFuel), not strategic cargo
    depthChargesInitial: 0,
    moveRange: 1,
    detectionRange: 1,
    visualScale: 1.25,
    fuelCruise: 0.8,
    fuelManeuver: 6.0,
    ramDamage: 25, // catastrophic — volatile cargo + maximum displacement
  },
  submarine: {
    // Slim WW2 diesel-electric U-boat (Type VII silhouette). Modest fuel
    // bank, fragile on the surface, but fast enough to stalk a convoy.
    fuelMax: 60,
    cargoFuelMax: 0,
    hpMax: 50,
    tonnageInitial: 0,
    depthChargesInitial: 0,
    moveRange: 2,
    moveRangeSubmerged: 1,
    detectionRange: 3,
    visualScale: 0.95,
    fuelCruise: 0.4,
    fuelManeuver: 2.5,
    ramDamage: 12,
  },
  submarineIx: {
    // Ocean-going Type IX. Bigger hull, deck gun, longer range — designed
    // for the Drumbeat-style transatlantic patrols. Heavier and slightly
    // slower to maneuver than the Type VII but with a much deeper fuel
    // reserve and more HP, plus a meaner ram-damage profile.
    fuelMax: 95,
    cargoFuelMax: 0,
    hpMax: 65,
    tonnageInitial: 0,
    depthChargesInitial: 0,
    // Slightly deeper surfaced range than the Type VII to reflect the
    // bigger fuel tank + sustained ocean cruise; same battery range
    // submerged (both U-boat batteries put out similar electric speed).
    moveRange: 3,
    moveRangeSubmerged: 1,
    detectionRange: 3,
    visualScale: 1.05,
    fuelCruise: 0.5,
    fuelManeuver: 3.2,
    ramDamage: 16,
  },
};

export function createShip(opts: {
  id: string;
  name: string;
  shipClass: ShipClass;
  q: number;
  r: number;
  // Optional initial-fuel override (defaults to fuelMax). Useful for setting
  // up test scenarios — e.g. spawning a ship near empty to verify the
  // out-of-fuel drift behavior without having to wait 100+ turns.
  fuel?: number;
  // Submarine-only spawn state. Surface ships should leave these unset.
  submerged?: boolean;
  periscopeUp?: boolean;
}): Ship {
  const stats = SHIP_CLASS_STATS[opts.shipClass];
  return {
    id: opts.id,
    name: opts.name,
    shipClass: opts.shipClass,
    q: opts.q,
    r: opts.r,
    fuel: opts.fuel ?? stats.fuelMax,
    cargoFuel: stats.cargoFuelMax,
    hp: stats.hpMax,
    tonnage: stats.tonnageInitial,
    passiveActive: false,
    depthCharges: stats.depthChargesInitial,
    isMovingIndependently: false,
    isAdrift: false,
    submerged: opts.submerged ?? false,
    periscopeUp: opts.periscopeUp ?? false,
    offHeadingTurns: 0,
  };
}
