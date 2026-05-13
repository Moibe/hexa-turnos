<script lang="ts">
  import { Canvas, T } from '@threlte/core';
  import Board from '$lib/Board.svelte';
  import Warship from '$lib/Warship.svelte';
  import Cargo from '$lib/Cargo.svelte';
  import Tanker from '$lib/Tanker.svelte';
  import Submarine from '$lib/Submarine.svelte';
  import SubmarineIX from '$lib/SubmarineIX.svelte';
  import OceanCurrents from '$lib/OceanCurrents.svelte';
  import ImpactRing from '$lib/ImpactRing.svelte';
  import ShipStats from '$lib/ShipStats.svelte';
  import { worldToAxial, axialRound, axialToWorld } from '$lib/hex';
  import { canShipMove, findPath, getReachableHexes, shipMoveRange } from '$lib/rules';
  import type { Axial } from '$lib/hex';
  import { createShip, SHIP_CLASS_STATS, type Ship } from '$lib/ship';
  import { untrack } from 'svelte';
  import { Vector3, type OrthographicCamera as ThreeOrthoCam } from 'three';

  // 'browse' = ship selected via the "Elegir Barco" cycle button. Stats panel
  // shows but the ctx menu is suppressed — the cycle is for skimming through
  // the fleet, not for issuing orders. Clicking the ship on the map switches
  // to the normal selection (mode=null → menu opens).
  type ShipMode = null | 'move' | 'action' | 'wait' | 'load' | 'browse';

  const ZOOM = 45;
  const TILE_SIZE = 1;
  const CLICK_THRESHOLD_PX = 5;

  // Camera orbit: the user can hold middle-mouse and drag to rotate around
  // the current pan target. yaw is the azimuth around +Y (0 = looking toward
  // -Z); pitch is the elevation above the horizon (π/2 = straight down). The
  // defaults below reproduce the original iso-NE view exactly (cam offset
  // (+20, +20, +20) from target → yaw=π/4, pitch=atan(1/√2)≈35.26°, radius
  // 20·√3) so the game looks identical at boot.
  const ORBIT_RADIUS = 20 * Math.sqrt(3);
  // Clamp pitch away from the poles. The lower bound was raised from the
  // mathematically safe ~10° to a gameplay-comfortable ~26°: below that the
  // camera shows the horizon edge of the hex disc (the world stops looking
  // like an ocean and starts looking like a tray) and the projected y=0
  // viewport balloons fast enough to brush against MAX_INSTANCES. The upper
  // bound (~85°) keeps the camera shy of straight-down where the pan basis
  // collapses and the rotation axis becomes meaningless.
  const PITCH_MIN = 0.45; // ~25.8°
  const PITCH_MAX = Math.PI / 2 - 0.08; // ~85.4°
  const ORBIT_SENSITIVITY = 0.0055; // rad per pixel of middle-drag
  const DEFAULT_YAW = Math.PI / 4;
  const DEFAULT_PITCH = Math.atan(1 / Math.SQRT2);
  let yaw = $state(DEFAULT_YAW);
  let pitch = $state(DEFAULT_PITCH);

  function resetView() {
    yaw = DEFAULT_YAW;
    pitch = DEFAULT_PITCH;
    panX = 0;
    panZ = 0;
  }

  // Convoy heading direction (in axial). Fixed: in world it's (+X, -Z) which
  // projects to upper-right on screen under the iso NE camera. Used to set the
  // resting bow direction of every ship so the fleet always looks like it's
  // pointing the same way toward the journey's destination.
  const CONVOY_HEADING = { dq: 1, dr: -1 };
  const CONVOY_HEADING_WORLD = axialToWorld(CONVOY_HEADING.dq, CONVOY_HEADING.dr, TILE_SIZE);

  let radius = $state(20);
  let panX = $state(0);
  let panZ = $state(0);
  // $state.raw — three.js mutates cam.quaternion etc. internally on every
  // lookAt/render. A deep $state Proxy would treat each of those as reactive
  // mutations and infinite-loop the $effect that calls lookAt.
  let cam = $state.raw<ThreeOrthoCam | undefined>(undefined);

  // The fleet. Selection is by id; the same Ship object is mutated when actions
  // resolve (move updates q/r, etc.), and Svelte 5 deep-reactivity propagates
  // those mutations into all derived UI.
  let ships = $state<Ship[]>([
    createShip({ id: 'greyhound', name: 'USS Keeling', shipClass: 'destroyer', q: 0, r: 0 }),
    createShip({ id: 'dicky', name: 'HMCS Dodge', shipClass: 'corvette', q: -3, r: 1 }),
    createShip({ id: 'eagle', name: 'HMS James', shipClass: 'frigate', q: 3, r: -1 }),
    // Convoy cargo ships (NPC) at axial distance 3 in a rhombus around Greyhound.
    createShip({ id: 'cargo-n', name: 'SS Northbound', shipClass: 'cargo', q: 0, r: -3 }),
    createShip({ id: 'cargo-e', name: 'SS Eastwind', shipClass: 'cargo', q: 3, r: 0 }),
    createShip({ id: 'cargo-s', name: 'SS Southern Star', shipClass: 'cargo', q: 0, r: 3 }),
    createShip({ id: 'cargo-w', name: 'SS Westmark', shipClass: 'cargo', q: -3, r: 0 }),
    // Fleet oiler — sits inside the cargo rhombus (between the convoy center
    // and the south flank) so it's the one shielded asset, like real escort
    // doctrine kept the irreplaceable tanker.
    // TEMP: starting fuel forced to 1 to test the out-of-fuel drift mechanic
    // in a few presses instead of ~125 rounds. Restore to default (omit
    // `fuel`) once the behavior is validated.
    createShip({ id: 'tanker-1', name: 'RFA Pegasus', shipClass: 'tanker', q: 1, r: 1, fuel: 1 }),
    // Two enemy U-boats placed outside the convoy formation so both
    // submarine states are visible at boot: one surfaced (full silhouette
    // + conning tower), one submerged with the periscope up (the player
    // should see only a translucent dark shape + bubbles + a periscope
    // mast poking above the water).
    createShip({ id: 'u-47', name: 'U-47', shipClass: 'submarine', q: 7, r: -3 }),
    createShip({
      id: 'u-99',
      name: 'U-99',
      shipClass: 'submarine',
      q: -6,
      r: 5,
      submerged: true,
      periscopeUp: true,
    }),
    // Two Type IX U-boats — the long-range ocean-going variant. One
    // surfaced so the deck gun and bigger silhouette are visible at
    // boot; one fully submerged WITHOUT periscope so we can confirm the
    // "ghost passes underneath" rule (other ships can move through its
    // hex; an adrift ship won't ram it).
    createShip({ id: 'u-505', name: 'U-505', shipClass: 'submarineIx', q: 8, r: 2 }),
    createShip({
      id: 'u-156',
      name: 'U-156',
      shipClass: 'submarineIx',
      q: -2,
      r: -2,
      submerged: true,
      periscopeUp: false,
    }),
  ]);
  let selectedShipId = $state<string | null>(null);
  // Sub-state of "selected": null = ctx menu open, 'move' = picking destination.
  let mode = $state<ShipMode>(null);

  const selectedShip = $derived(
    selectedShipId === null ? null : ships.find((s) => s.id === selectedShipId) ?? null
  );

  // Live visual position of each ship (smoothly lerped inside Warship/Cargo).
  // Updated every frame via the onAnimate callback so labels and the ctx menu
  // can track the rendered position rather than the discrete axial target.
  let shipPositions = $state<Record<string, { x: number; z: number }>>({});

  // Queued waypoints for ships in transit. When the player picks a multi-hex
  // destination that requires routing around other ships, the move handler
  // computes the full path and pushes everything AFTER the first waypoint
  // here — handleShipAnimate consumes them as the ship arrives at each
  // intermediate hex. Empty / missing key = ship is stationary or done.
  let shipPaths = $state<Record<string, Axial[]>>({});
  // Tolerance (world units) for "ship has arrived at the current waypoint".
  // The visual lerp snaps to exact target inside ≤0.001 units, so 0.005 is
  // a comfortable post-snap detector that won't false-trigger mid-travel.
  const ARRIVAL_EPS = 0.005;

  function handleShipAnimate(id: string, x: number, z: number) {
    shipPositions[id] = { x, z };
    const ship = ships.find((s) => s.id === id);
    if (!ship) return;
    const target = axialToWorld(ship.q, ship.r, TILE_SIZE);
    const arrived = Math.hypot(x - target.x, z - target.z) <= ARRIVAL_EPS;
    if (!arrived) return;

    // Flush any impacts queued for this ship's arrival. Drift impacts are
    // tied to the rammer landing in its destination hex — firing them now
    // (rather than the moment q,r mutated) keeps the shockwave synced with
    // the ship visually coming to rest.
    const pending = pendingImpacts[id];
    if (pending && pending.length > 0) {
      for (const p of pending) {
        spawnImpact(p.x, p.z, p.intensity);
      }
      const { [id]: _flushed, ...rest } = pendingImpacts;
      pendingImpacts = rest;
    }

    // Arrived at current target hex. If there are more waypoints queued,
    // advance to the next; otherwise the ship is fully at rest and we clear
    // any drift flag set by driftBackward.
    const path = shipPaths[id];
    if (path && path.length > 0) {
      const next = path[0];
      ship.q = next.q;
      ship.r = next.r;
      if (path.length === 1) {
        const { [id]: _done, ...rest } = shipPaths;
        shipPaths = rest;
      } else {
        shipPaths = { ...shipPaths, [id]: path.slice(1) };
      }
      return;
    }
    if (ship.isAdrift) ship.isAdrift = false;
  }
  // Highlight the selected ship's hex via the existing Board API (q/r based).
  const selectedQ = $derived(selectedShip ? selectedShip.q : null);
  const selectedR = $derived(selectedShip ? selectedShip.r : null);

  const center = $derived.by(() => {
    const { q, r } = worldToAxial(panX, panZ, TILE_SIZE);
    return axialRound(q, r);
  });

  // Hexes occupied by ships OTHER than the selected one (own hex doesn't
  // block its own movement options). Submerged submarines DON'T contribute
  // to this set — they ghost beneath the surface, so other ships can route
  // over them, end a move on their hex, or drift through without ramming.
  const occupiedByOthers = $derived.by(() => {
    const set = new Set<string>();
    for (const s of ships) {
      if (s.id === selectedShipId) continue;
      if (s.submerged) continue;
      set.add(s.q + ',' + s.r);
    }
    return set;
  });

  // Reachable hexes are only highlighted in 'move' mode and exclude tiles
  // already occupied by other ships.
  const reachableHexes = $derived.by(() => {
    if (mode !== 'move' || !selectedShip) return new Set<string>();
    const reach = getReachableHexes(
      { q: selectedShip.q, r: selectedShip.r },
      shipMoveRange(selectedShip),
      occupiedByOthers
    );
    return new Set(reach.map((h) => h.q + ',' + h.r));
  });

  // Resolve a ship's CURRENT visual position. Falls back to the axial target
  // if the ship hasn't reported a frame yet (e.g. very first render).
  function visualPos(s: Ship): { x: number; z: number } {
    const live = shipPositions[s.id];
    if (live) return live;
    const a = axialToWorld(s.q, s.r, TILE_SIZE);
    return { x: a.x, z: a.z };
  }

  const menuScreen = $derived.by(() => {
    if (!cam || !selectedShip || mode !== null) return null;
    void camTick;
    const wp = visualPos(selectedShip);
    cam.updateMatrixWorld(true);
    cam.matrixWorldInverse.copy(cam.matrixWorld).invert();
    const v = new Vector3(wp.x, 0, wp.z).project(cam);
    return {
      sx: (v.x * 0.5 + 0.5) * window.innerWidth,
      sy: (-v.y * 0.5 + 0.5) * window.innerHeight,
    };
  });

  // Floating ship-name labels for map orientation. Always shown for ships
  // OTHER than the selected one — when a ship is picked, its name lives in
  // the ShipStats panel (top-left), so duplicating it on the map would just
  // double-label the focused ship. Reads live visual positions so labels
  // track the smooth ship animation, not the discrete axial target.
  const shipLabels = $derived.by(() => {
    if (!cam) return [];
    void camTick;
    cam.updateMatrixWorld(true);
    cam.matrixWorldInverse.copy(cam.matrixWorld).invert();
    const labels: { id: string; name: string; sx: number; sy: number }[] = [];
    for (const s of ships) {
      if (s.id === selectedShipId) continue;
      const wp = visualPos(s);
      const v = new Vector3(wp.x, 0, wp.z).project(cam);
      labels.push({
        id: s.id,
        name: s.name,
        sx: (v.x * 0.5 + 0.5) * window.innerWidth,
        sy: (-v.y * 0.5 + 0.5) * window.innerHeight,
      });
    }
    return labels;
  });

  // Worst-case XZ extent of a screen pixel depends on pitch: 1 vertical
  // pixel on screen → 1/(ZOOM·sin(pitch)) world units on the y=0 plane. So
  // when the user tilts the camera closer to horizontal, we have to grow
  // the board radius or the player will see edges of the world.
  //
  // The +3 safety margin covers two slop factors the simple diagonal calc
  // misses: (a) the buildBoard region is a hexagonal disc, not a square, so
  // the corners of the visible viewport can poke past the disc edge; (b) at
  // arbitrary yaw the WIDEST screen direction can align with the disc's
  // narrowest axis. Three extra rings is cheap (InstancedMesh) and visibly
  // eliminates the edges that the orange-→ now blue background would have
  // otherwise revealed at oblique camera angles.
  function calcRadius(width: number, height: number, pitchRad: number): number {
    const wScreen = width / ZOOM;
    const hScreen = (height / ZOOM) / Math.max(0.1, Math.sin(pitchRad));
    const halfDiagonal = Math.sqrt(wScreen * wScreen + hScreen * hScreen) / 2;
    return Math.ceil(halfDiagonal / (1.5 * TILE_SIZE)) + 3;
  }

  $effect(() => {
    // Re-derive radius whenever pitch or the window size changes. Pitch
    // matters because a flatter view sees farther across the XZ plane.
    void pitch;
    const update = () => {
      radius = calcRadius(window.innerWidth, window.innerHeight, pitch);
    };
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  });

  // Bumped after every cam.lookAt so HTML overlays (ctx menu, ship labels)
  // know the camera matrices have changed. Without this, the FIRST derived
  // projection would run before lookAt is called and labels would be off-screen.
  let camTick = $state(0);

  $effect(() => {
    if (!cam) return;
    // Re-read yaw and pitch so this effect re-runs when the orbit angles
    // change. The camera template binds cam.position to those angles, but
    // without a matching lookAt re-call, cam.quaternion stays pinned to its
    // previous orientation — the camera then just slides in space and the
    // world translates on screen instead of actually rotating around the
    // pan target.
    void yaw;
    void pitch;
    cam.lookAt(panX, 0, panZ);
    // untrack so the read inside camTick++ doesn't register camTick as a dep
    // of this effect. Without untrack, ++ reads-then-writes the same state and
    // Svelte triggers effect_update_depth_exceeded (which silently kills ALL
    // page reactivity).
    untrack(() => {
      camTick++;
    });
  });

  let dragging = $state(false);
  let orbiting = $state(false);
  let dragDistance = 0;
  let lastPx = 0;
  let lastPy = 0;

  function onPointerDown(e: PointerEvent) {
    // Middle button → orbit the camera around the current pan target. We
    // suppress the default (which on Windows would invoke auto-scroll cursor)
    // and stash the cursor position for delta tracking.
    if (e.button === 1) {
      e.preventDefault();
      orbiting = true;
      lastPx = e.clientX;
      lastPy = e.clientY;
      return;
    }
    // Only the left button starts a pan drag. Right click is reserved for cancel.
    if (e.button !== 0) return;
    // NOTE: cruise auto-follow is NOT disabled here — only on confirmed drag
    // (in onPointerMove once distance crosses the click/drag threshold). A
    // simple click for ship selection or "Mover" must NOT disable follow.
    dragging = true;
    dragDistance = 0;
    lastPx = e.clientX;
    lastPy = e.clientY;
    // NOTE: no setPointerCapture — it would re-route pointerup away from the
    // canvas and break Threlte's onclick synthesis on meshes.
  }

  function onContextMenu(e: MouseEvent) {
    // Right click = cancel current selection / close ctx menu.
    // Always preventDefault so the browser's context menu never appears over
    // the game.
    e.preventDefault();
    deselect();
  }

  function onPointerMove(e: PointerEvent) {
    if (!dragging && !orbiting) return;
    const dx = e.clientX - lastPx;
    const dy = e.clientY - lastPy;
    lastPx = e.clientX;
    lastPy = e.clientY;

    if (orbiting) {
      // Horizontal drag rotates around +Y. Vertical drag changes elevation,
      // clamped so the pan math stays well-conditioned (see PITCH_MIN/MAX).
      yaw -= dx * ORBIT_SENSITIVITY;
      pitch = Math.max(PITCH_MIN, Math.min(PITCH_MAX, pitch - dy * ORBIT_SENSITIVITY));
      return;
    }

    dragDistance += Math.hypot(dx, dy);
    // Generalized drag-the-world pan: solve for the y=0 displacement Δ whose
    // screen projection matches (dx, -dy)/ZOOM pixels under the live camera
    // basis. Reading cam.matrixWorld lets this work at any yaw/pitch instead
    // of the hardcoded iso-NE math we used before.
    if (!cam) return;
    cam.updateMatrixWorld(true);
    const m = cam.matrixWorld.elements;
    const rx = m[0]; const rz = m[2]; // camera +X (right) in world
    const ux = m[4]; const uz = m[6]; // camera +Y (up) in world
    const det = rx * uz - rz * ux;
    if (Math.abs(det) < 1e-6) return; // degenerate (camera looking straight down)
    const dxw = dx / ZOOM;
    const dyw = dy / ZOOM;
    const deltaX = (uz * dxw + rz * dyw) / det;
    const deltaZ = -(ux * dxw + rx * dyw) / det;
    panX -= deltaX;
    panZ -= deltaZ;
  }

  function onPointerUp() {
    dragging = false;
    orbiting = false;
  }

  // Safety net: if the user releases the mouse outside the window we still
  // want both drag modes to end cleanly.
  $effect(() => {
    const reset = () => {
      dragging = false;
      orbiting = false;
    };
    window.addEventListener('pointerup', reset);
    window.addEventListener('pointercancel', reset);
    return () => {
      window.removeEventListener('pointerup', reset);
      window.removeEventListener('pointercancel', reset);
    };
  });

  function deselect() {
    selectedShipId = null;
    mode = null;
  }

  function selectShipById(id: string) {
    selectedShipId = id;
    mode = null;
  }

  // Fuel is split into two events:
  //   1. Cruise — paid by a ship when its OWN turn comes up via nextTurn().
  //      Models boilers / stationkeeping while the convoy advances; every
  //      ship pays once per round (when the queue reaches them).
  //   2. Maneuver — paid by the ship the player actively moves, scaled by
  //      hexes traveled. Detours through occupied hexes (which lengthen the
  //      path) bill more than direct routes.
  // Fuel floors at 0 — empty tanks sit dead in the water (gameplay
  // consequences are TODO).
  function consumeCruise(shipId: string) {
    const s = ships.find((x) => x.id === shipId);
    if (!s) return;
    s.fuel = Math.max(0, s.fuel - SHIP_CLASS_STATS[s.shipClass].fuelCruise);
  }
  function consumeManeuver(shipId: string, hexesMoved: number) {
    const s = ships.find((x) => x.id === shipId);
    if (!s) return;
    const cost = SHIP_CLASS_STATS[s.shipClass].fuelManeuver * hexesMoved;
    s.fuel = Math.max(0, s.fuel - cost);
  }

  function handleTileClick(q: number, r: number) {
    // Threlte's onclick fires after the wrapper's pointerup. If the user dragged
    // more than a few pixels between down and up, treat it as a pan and ignore.
    if (dragDistance > CLICK_THRESHOLD_PX) return;

    // If a ship lives on the clicked hex, that's a ship-selection action: select
    // it (or toggle off if it was already selected). Switching from one ship to
    // another goes through this same path.
    const shipAtHex = ships.find((s) => s.q === q && s.r === r);
    if (shipAtHex) {
      if (selectedShipId === shipAtHex.id) {
        // Clicking a ship that was selected via "Elegir Barco" (browse mode)
        // upgrades it to a real selection — open the ctx menu instead of
        // deselecting. Otherwise the user would need two clicks to act.
        if (mode === 'browse') mode = null;
        else deselect();
      } else {
        selectShipById(shipAtHex.id);
      }
      return;
    }

    if (!selectedShip) return; // clicked empty hex with nothing selected → no-op

    // Click on an empty hex while a ship is selected:
    //   - Move mode + reachable → execute the move (and deselect).
    //   - Move mode + out-of-range → no-op (force the player to commit; they
    //     can right-click to abort the move action).
    //   - Menu open (mode=null) → cancel: clicking outside the ship closes it.
    if (mode === 'move') {
      if (canShipMove(selectedShip, { q, r }, ships)) {
        const path = findPath(
          { q: selectedShip.q, r: selectedShip.r },
          { q, r },
          occupiedByOthers,
          shipMoveRange(selectedShip)
        );
        // canShipMove already verified a path exists — this is just the
        // type-narrowing guard.
        if (path && path.length > 0) {
          // Ship visits the first waypoint immediately (its q/r are the
          // CURRENT visual target the renderer chases); the rest is queued
          // and consumed in handleShipAnimate as the ship arrives at each
          // intermediate hex. Fuel is billed for the FULL path so detours
          // through occupied territory cost more than direct routes.
          const [first, ...rest] = path;
          selectedShip.q = first.q;
          selectedShip.r = first.r;
          if (rest.length > 0) {
            shipPaths = { ...shipPaths, [selectedShip.id]: rest };
          }
          consumeManeuver(selectedShip.id, path.length);
        }
        deselect();
      }
      return;
    }
    deselect();
  }

  function handleShipClick(id: string) {
    const s = ships.find((x) => x.id === id);
    if (s) handleTileClick(s.q, s.r);
  }

  function pickMode(next: ShipMode) {
    if (next === 'move') {
      mode = 'move';
    }
    // 'action' / 'wait' / 'load' are no-ops for now — menu stays open.
  }

  // "Elegir Barco": cycle through the fleet, selecting each ship in turn so
  // the player can quickly skim through everyone (stats panel appears on
  // each; ctx menu is suppressed via mode='browse' since this is a skim, not
  // an order). Wraps around at the end of the array.
  function recenterOnShip() {
    if (ships.length === 0) return;
    let idx = 0;
    if (selectedShipId !== null) {
      const lastIdx = ships.findIndex((s) => s.id === selectedShipId);
      if (lastIdx >= 0) idx = (lastIdx + 1) % ships.length;
    }
    selectedShipId = ships[idx].id;
    mode = 'browse';
  }

  // ----- Turn queue ---------------------------------------------------------
  // Ship IDs in randomized turn order. Reshuffled every time we exhaust the
  // round so each round has a fresh sequence — keeps the player from gaming
  // a fixed initiative order.
  // svelte-ignore state_referenced_locally
  function shuffle<T>(arr: T[]): T[] {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }
  // svelte-ignore state_referenced_locally
  let turnQueue = $state<string[]>(shuffle(ships.map((s) => s.id)));
  // Index of the ship whose turn comes NEXT (i.e., what "Siguiente turno"
  // will activate). 0 = round just started; once it equals turnQueue.length
  // we know the round is done and reshuffle on the next press.
  let turnIndex = $state(0);
  // Round counter, displayed in the queue panel. Bumps when the queue wraps.
  let roundNumber = $state(1);

  // The ship that's currently "on turn" — i.e., the one nextTurn() most
  // recently activated. Used to highlight the queue entry in the UI. Null
  // before the first turn, or after a deselect from a non-queue selection.
  let activeTurnShipId = $state<string | null>(null);

  function nextTurn() {
    if (turnQueue.length === 0) return;
    if (turnIndex >= turnQueue.length) {
      // Round complete — reshuffle for the next round so the order isn't
      // memorizable. Bump the round counter so the UI reflects it.
      turnQueue = shuffle(ships.map((s) => s.id));
      turnIndex = 0;
      roundNumber++;
    }
    const id = turnQueue[turnIndex];
    turnIndex++;
    activeTurnShipId = id;
    selectedShipId = id;
    const ship = ships.find((s) => s.id === id);

    // "Desatado" (out of fuel): the ship can't keep station with the convoy,
    // so each time its turn comes up it drifts one hex AGAINST the convoy
    // heading — that's how a static fleet visually simulates being left
    // behind. No menu opens (it has no propulsion to issue orders to) and
    // no cruise is paid (the tanks are already empty).
    if (ship && ship.fuel <= 0) {
      driftBackward(ship);
      // Browse mode keeps the stats panel up so the player sees WHY this
      // ship just slid backward, without the action menu appearing.
      mode = 'browse';
      return;
    }

    // mode=null so the action menu (Mover/Acción/Esperar/Cargar) opens —
    // this is the deliberate distinction from "Elegir Barco" (browse mode).
    mode = null;
    // Pay cruise the moment the turn becomes active — even if the player
    // closes the menu without ordering anything, the ship still burned fuel
    // keeping pace with the convoy this turn.
    consumeCruise(id);
  }

  // Active impact effects (expanding rings on the water). Each entry has a
  // unique id so #each can keep components stable while one fades out and
  // another spawns. `intensity` differentiates the primary impact (the
  // adrift ship's first hit, dramatic) from chain pushes (half each level,
  // visually quieter). Components self-remove via onDone.
  type Impact = { id: string; x: number; z: number; intensity: number };
  let impacts = $state<Impact[]>([]);
  function spawnImpact(x: number, z: number, intensity: number) {
    const id = `impact-${performance.now().toFixed(0)}-${Math.random()
      .toString(36)
      .slice(2, 7)}`;
    impacts = [...impacts, { id, x, z, intensity }];
  }

  // Pairs (rammer→victim) that have ALREADY collided at least once. Used to
  // downgrade subsequent rams of the same pair to a small "ongoing contact"
  // tap instead of replaying the dramatic first-touch shockwave every turn
  // a fuel-empty ship drifts into the same blocker. Not $state — we never
  // render off it, just consult it inside driftBackward.
  const rammedPairs = new Set<string>();
  const ONGOING_IMPACT_INTENSITY = 0.5;

  // Impacts queued by driftBackward but waiting for the rammer to actually
  // FINISH sliding to its new hex visually. Without this delay the ring
  // bloomed at the moment q,r mutated — before the lerp had run — so the
  // explosion read as "premature". handleShipAnimate flushes the per-ship
  // queue the first frame it detects the rammer has snapped onto target.
  type PendingImpact = { x: number; z: number; intensity: number };
  let pendingImpacts = $state<Record<string, PendingImpact[]>>({});
  function queueImpactOnArrival(
    shipId: string,
    x: number,
    z: number,
    intensity: number
  ) {
    const list = pendingImpacts[shipId] ?? [];
    pendingImpacts = {
      ...pendingImpacts,
      [shipId]: [...list, { x, z, intensity }],
    };
  }

  // Drift a fuel-empty ship one hex against the convoy heading. If the hex
  // behind is occupied, the rammer CHAINS — it shoves the blocker backward
  // (recursively, in case there's a whole pileup) and deals HP damage to it
  // for the collision. The chain always terminates because the board is
  // effectively infinite in the trailing direction (Board re-centers around
  // panX/panZ).
  //
  // Sets `isAdrift` on every ship in the chain so each one's bow stays
  // forward while it slides backward (visually "being shoved, not steering").
  // handleShipAnimate clears the flag once each ship arrives at its new hex.
  // `intensity` defaults to 1.6 so the canonical first-touch shockwave reads
  // big. Each recursive call halves it so chain-reaction rings (Pegasus →
  // SS → Eastwind) get visually quieter the deeper they cascade.
  //
  // The function emits impact rings in TWO distinct moments:
  //   1. After a free drift (no blocker), it checks whether the new hex
  //      sits directly in front of another ship — that's the "first touch":
  //      the adrift ship just arrived in the cell ahead of a stationary
  //      one, BEFORE actually ramming on the next turn. This is the
  //      user-defined "primer impacto" and gets the full intensity.
  //   2. When a chain push happens (rammer drifts INTO an occupied hex),
  //      it spawns a smaller ongoing-contact ripple — the pair has already
  //      been registered from the first-touch neighbor check the previous
  //      turn, so the dramatic ring doesn't replay every turn the rammer
  //      drags the same victim. Fallback: if for some reason the pair was
  //      NEVER neighbor-detected (e.g. they started adjacent at boot), the
  //      first chain push uses the full intensity instead.
  function driftBackward(ship: Ship, intensity = 1.6) {
    const tq = ship.q - CONVOY_HEADING.dq;
    const tr = ship.r - CONVOY_HEADING.dr;
    // Submerged subs DON'T count as blockers — the adrift hull passes
    // above them. They neither get rammed nor stop the drift.
    const blocker = ships.find(
      (s) => s.id !== ship.id && !s.submerged && s.q === tq && s.r === tr
    );
    if (blocker) {
      // Chain push branch.
      driftBackward(blocker, intensity * 0.5);
      const dmg = SHIP_CLASS_STATS[ship.shipClass].ramDamage;
      blocker.hp = Math.max(0, blocker.hp - dmg);
      const pairKey = ship.id + '->' + blocker.id;
      let visualIntensity: number;
      if (rammedPairs.has(pairKey)) {
        visualIntensity = ONGOING_IMPACT_INTENSITY;
      } else {
        // Pair never registered as adjacent before — happens when ships
        // start the game already adjacent and the very first drift is a
        // chain push. Treat it as the canonical first impact.
        rammedPairs.add(pairKey);
        visualIntensity = intensity;
      }
      // Ring lands on the VICTIM's new hex — it's the ship taking the HP
      // hit, so the visual cue should mark the wound, not the rammer.
      // blocker.q,r were already mutated by the recursive driftBackward
      // call above to its post-shove position.
      const wp = axialToWorld(blocker.q, blocker.r, TILE_SIZE);
      queueImpactOnArrival(ship.id, wp.x, wp.z, visualIntensity);
    }
    ship.isAdrift = true;
    ship.q = tq;
    ship.r = tr;

    // First-touch neighbor check: only meaningful after a CLEAN drift
    // (no chain push above). Looks for a ship sitting directly behind our
    // new hex in the drift direction — that's the "I just glided up to
    // someone's nose" moment. Big impact fires once per pair; the next
    // turn's chain push will see the pair in rammedPairs and downgrade.
    if (!blocker) {
      const nextQ = tq - CONVOY_HEADING.dq;
      const nextR = tr - CONVOY_HEADING.dr;
      // Submerged subs are invisible to the first-touch detection too —
      // they don't trigger the dramatic shockwave when an adrift ship
      // glides up next to their hex.
      const neighbor = ships.find(
        (s) =>
          s.id !== ship.id && !s.submerged && s.q === nextQ && s.r === nextR
      );
      if (neighbor) {
        const pairKey = ship.id + '->' + neighbor.id;
        if (!rammedPairs.has(pairKey)) {
          rammedPairs.add(pairKey);
          // Same rule: ring on the neighbor (the one being touched), not
          // on the adrift ship that arrived next to it.
          const wp = axialToWorld(neighbor.q, neighbor.r, TILE_SIZE);
          queueImpactOnArrival(ship.id, wp.x, wp.z, intensity);
        }
      }
    }
  }

  // Queue panel rows. `state` tells the UI how to render each entry: 'done'
  // (already played this round), 'active' (current turn), 'pending' (still
  // to come). The active row carries the highlight color.
  type TurnQueueRow = {
    id: string;
    name: string;
    state: 'done' | 'active' | 'pending';
  };
  const turnQueueRows = $derived.by<TurnQueueRow[]>(() => {
    return turnQueue.map((id, i) => {
      const ship = ships.find((s) => s.id === id);
      const name = ship ? ship.name : id;
      let state: TurnQueueRow['state'];
      // The "active" row is the one most recently activated, which is at
      // index turnIndex - 1 (turnIndex points at NEXT, not current).
      if (i === turnIndex - 1 && activeTurnShipId === id) state = 'active';
      else if (i < turnIndex) state = 'done';
      else state = 'pending';
      return { id, name, state };
    });
  });
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  class="scene"
  class:dragging
  class:orbiting
  onpointerdown={onPointerDown}
  onpointermove={onPointerMove}
  onpointerup={onPointerUp}
  onpointercancel={onPointerUp}
  oncontextmenu={onContextMenu}
>
  <Canvas>
    <T.OrthographicCamera
      bind:ref={cam}
      makeDefault
      position={[
        panX + Math.sin(yaw) * ORBIT_RADIUS * Math.cos(pitch),
        ORBIT_RADIUS * Math.sin(pitch),
        panZ + Math.cos(yaw) * ORBIT_RADIUS * Math.cos(pitch),
      ]}
      zoom={ZOOM}
      near={0.1}
      far={500}
    />

    <T.AmbientLight intensity={0.6} />
    <T.DirectionalLight
      position={[10 + panX, 20, 10 + panZ]}
      intensity={1.2}
      castShadow
    />
    <T.HemisphereLight args={['#ffe9c2', '#3a2a1a', 0.4]} />

    <Board
      centerQ={center.q}
      centerR={center.r}
      {radius}
      tileSize={TILE_SIZE}
      seed={7}
      {selectedQ}
      {selectedR}
      {reachableHexes}
      interactive={!orbiting}
      onTileClick={handleTileClick}
    />
    <!-- Foam-streak particle field. Drifts opposite to CONVOY_HEADING_WORLD
         to sell the illusion that the convoy is moving forward, even though
         the ships themselves are stationary on the board. -->
    <OceanCurrents
      centerX={panX}
      centerZ={panZ}
      headingX={CONVOY_HEADING_WORLD.x}
      headingZ={CONVOY_HEADING_WORLD.z}
      y={0.5}
      radius={28}
    />
    {#each ships as ship (ship.id)}
      {#if ship.shipClass === 'submarine'}
        <Submarine
          q={ship.q}
          r={ship.r}
          tileSize={TILE_SIZE}
          scale={SHIP_CLASS_STATS[ship.shipClass].visualScale}
          submerged={ship.submerged}
          periscopeUp={ship.periscopeUp}
          showWake={ship.fuel > 0}
          onclick={() => handleShipClick(ship.id)}
          onAnimate={(x, z) => handleShipAnimate(ship.id, x, z)}
          forwardX={CONVOY_HEADING_WORLD.x}
          forwardZ={CONVOY_HEADING_WORLD.z}
          forceForward={ship.isAdrift}
        />
      {:else if ship.shipClass === 'submarineIx'}
        <SubmarineIX
          q={ship.q}
          r={ship.r}
          tileSize={TILE_SIZE}
          scale={SHIP_CLASS_STATS[ship.shipClass].visualScale}
          submerged={ship.submerged}
          periscopeUp={ship.periscopeUp}
          showWake={ship.fuel > 0}
          onclick={() => handleShipClick(ship.id)}
          onAnimate={(x, z) => handleShipAnimate(ship.id, x, z)}
          forwardX={CONVOY_HEADING_WORLD.x}
          forwardZ={CONVOY_HEADING_WORLD.z}
          forceForward={ship.isAdrift}
        />
      {:else if ship.shipClass === 'tanker'}
        <Tanker
          q={ship.q}
          r={ship.r}
          tileSize={TILE_SIZE}
          scale={SHIP_CLASS_STATS[ship.shipClass].visualScale}
          showWake={ship.fuel > 0}
          onclick={() => handleShipClick(ship.id)}
          onAnimate={(x, z) => handleShipAnimate(ship.id, x, z)}
          forwardX={CONVOY_HEADING_WORLD.x}
          forwardZ={CONVOY_HEADING_WORLD.z}
          forceForward={ship.isAdrift}
        />
      {:else if ship.shipClass === 'cargo'}
        <Cargo
          q={ship.q}
          r={ship.r}
          tileSize={TILE_SIZE}
          scale={SHIP_CLASS_STATS[ship.shipClass].visualScale}
          showWake={ship.fuel > 0}
          onclick={() => handleShipClick(ship.id)}
          onAnimate={(x, z) => handleShipAnimate(ship.id, x, z)}
          forwardX={CONVOY_HEADING_WORLD.x}
          forwardZ={CONVOY_HEADING_WORLD.z}
          forceForward={ship.isAdrift}
        />
      {:else}
        <Warship
          q={ship.q}
          r={ship.r}
          tileSize={TILE_SIZE}
          scale={SHIP_CLASS_STATS[ship.shipClass].visualScale}
          showWake={ship.fuel > 0}
          onclick={() => handleShipClick(ship.id)}
          onAnimate={(x, z) => handleShipAnimate(ship.id, x, z)}
          forwardX={CONVOY_HEADING_WORLD.x}
          forwardZ={CONVOY_HEADING_WORLD.z}
          forceForward={ship.isAdrift}
        />
      {/if}
    {/each}
    <!-- Collision shockwaves. Each ring self-removes via onDone after its
         expansion animation finishes; spawning happens in driftBackward. -->
    {#each impacts as imp (imp.id)}
      <ImpactRing
        x={imp.x}
        z={imp.z}
        intensity={imp.intensity}
        onDone={() => {
          impacts = impacts.filter((i) => i.id !== imp.id);
        }}
      />
    {/each}
  </Canvas>
</div>

<div class="bottom-bar">
  <button class="recenter-btn" onclick={resetView} aria-label="Restaurar la vista isométrica original">
    <span aria-hidden="true">⌂</span> Vista Original
  </button>
  <button class="recenter-btn" onclick={recenterOnShip} aria-label="Seleccionar el siguiente barco de la flota">
    <span aria-hidden="true">⊙</span> Elegir Barco
  </button>
  <button class="recenter-btn primary" onclick={nextTurn} aria-label="Pasar al siguiente turno de la cola">
    <span aria-hidden="true">▶</span> Siguiente Turno
  </button>
</div>

<div class="turn-queue" aria-label="Cola de turnos">
  <div class="turn-queue-header">
    Ronda {roundNumber}
    <span class="turn-queue-count">{Math.min(turnIndex, turnQueue.length)} / {turnQueue.length}</span>
  </div>
  <ol class="turn-queue-list">
    {#each turnQueueRows as row (row.id)}
      <li class="turn-queue-row {row.state}">
        <span class="turn-queue-marker" aria-hidden="true">
          {row.state === 'active' ? '▶' : row.state === 'done' ? '✓' : '·'}
        </span>
        <span class="turn-queue-name">{row.name}</span>
      </li>
    {/each}
  </ol>
</div>

{#if selectedShip}
  <ShipStats ship={selectedShip} />
{/if}

{#each shipLabels as label (label.id)}
  <div
    class="ship-label"
    style="left: {label.sx + 22}px; top: {label.sy - 38}px;"
  >
    {label.name}
  </div>
{/each}


{#if menuScreen}
  <div
    class="ctx-menu"
    style="left: {menuScreen.sx + 30}px; top: {menuScreen.sy - 70}px;"
    role="menu"
  >
    <button onclick={() => pickMode('move')}>Mover</button>
    <button onclick={() => pickMode('action')}>Acción</button>
    <button onclick={() => pickMode('wait')}>Esperar</button>
    <button onclick={() => pickMode('load')}>Cargar</button>
  </div>
{/if}

<style>
  :global(html, body) {
    margin: 0;
    padding: 0;
    height: 100%;
    overflow: hidden;
  }
  :global(body) {
    min-height: 100vh;
    /* Ocean-blue gradient behind the canvas. When the player tilts/rotates
       the camera to angles that briefly show past the hex tiling, the gap
       blends into the same blue family as the cell sides instead of flashing
       the original orange app background. Tones picked from the (commented)
       original sea palette in hex.ts so the world feels seamless. */
    background: linear-gradient(135deg, #1e5f8a 0%, #0a3d62 100%);
    background-attachment: fixed;
  }
  .scene {
    position: fixed;
    inset: 0;
    cursor: grab;
  }
  .scene.dragging {
    cursor: grabbing;
  }
  .scene.orbiting {
    cursor: move;
  }
  .bottom-bar {
    position: fixed;
    bottom: 20px;
    right: 20px;
    z-index: 10;
    display: flex;
    gap: 10px;
  }
  .recenter-btn {
    background: rgba(10, 20, 30, 0.65);
    color: #ffd700;
    border: 1px solid rgba(255, 215, 0, 0.6);
    border-radius: 8px;
    padding: 10px 16px;
    font: 600 14px/1 system-ui, sans-serif;
    cursor: pointer;
    backdrop-filter: blur(6px);
    -webkit-backdrop-filter: blur(6px);
    transition: background 0.15s, border-color 0.15s;
  }
  .recenter-btn:hover {
    background: rgba(10, 20, 30, 0.85);
    border-color: rgba(255, 215, 0, 1);
  }
  .recenter-btn:active {
    transform: translateY(1px);
  }
  .recenter-btn.primary {
    background: rgba(255, 215, 0, 0.18);
    color: #fff3b8;
    border-color: rgba(255, 215, 0, 0.9);
  }
  .recenter-btn.primary:hover {
    background: rgba(255, 215, 0, 0.30);
  }
  .turn-queue {
    position: fixed;
    top: 20px;
    right: 20px;
    z-index: 14;
    min-width: 180px;
    background: rgba(10, 20, 30, 0.85);
    border: 1px solid rgba(255, 215, 0, 0.5);
    border-radius: 8px;
    padding: 10px 12px;
    color: #ffd700;
    font: 600 12px/1.2 system-ui, sans-serif;
    backdrop-filter: blur(6px);
    -webkit-backdrop-filter: blur(6px);
    box-shadow: 0 4px 16px rgba(0, 0, 0, 0.4);
  }
  .turn-queue-header {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    padding-bottom: 6px;
    margin-bottom: 6px;
    border-bottom: 1px solid rgba(255, 215, 0, 0.25);
    font-size: 13px;
    letter-spacing: 0.4px;
  }
  .turn-queue-count {
    color: rgba(255, 215, 0, 0.55);
    font-weight: 500;
    font-size: 11px;
  }
  .turn-queue-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .turn-queue-row {
    display: flex;
    align-items: baseline;
    gap: 8px;
    padding: 4px 6px;
    border-radius: 4px;
    transition: background 0.15s, color 0.15s;
  }
  .turn-queue-row.pending {
    color: rgba(255, 215, 0, 0.85);
  }
  .turn-queue-row.done {
    color: rgba(255, 215, 0, 0.32);
    text-decoration: line-through;
  }
  .turn-queue-row.active {
    background: rgba(255, 215, 0, 0.18);
    color: #fff3b8;
    font-weight: 700;
  }
  .turn-queue-marker {
    width: 14px;
    text-align: center;
    font-size: 11px;
    color: inherit;
  }
  .turn-queue-name {
    font-variant-numeric: tabular-nums;
  }
  .ctx-menu {
    position: fixed;
    z-index: 20;
    background: rgba(10, 20, 30, 0.88);
    border: 1px solid rgba(255, 215, 0, 0.6);
    border-radius: 8px;
    padding: 6px;
    display: flex;
    flex-direction: column;
    gap: 2px;
    backdrop-filter: blur(6px);
    -webkit-backdrop-filter: blur(6px);
    box-shadow: 0 4px 16px rgba(0, 0, 0, 0.4);
  }
  .ctx-menu button {
    background: transparent;
    color: #ffd700;
    border: 1px solid transparent;
    border-radius: 4px;
    padding: 8px 18px;
    cursor: pointer;
    text-align: left;
    min-width: 110px;
    font: 600 13px/1 system-ui, sans-serif;
    transition: background 0.1s, border-color 0.1s;
  }
  .ctx-menu button:hover {
    background: rgba(255, 215, 0, 0.12);
    border-color: rgba(255, 215, 0, 0.5);
  }
  .ctx-menu button:active {
    background: rgba(255, 215, 0, 0.22);
  }
  .ship-label {
    position: fixed;
    z-index: 12;
    pointer-events: none;
    background: rgba(10, 20, 30, 0.7);
    color: #ffd700;
    border: 1px solid rgba(255, 215, 0, 0.35);
    border-radius: 4px;
    padding: 3px 8px;
    font: 600 11px/1 system-ui, sans-serif;
    letter-spacing: 0.3px;
    white-space: nowrap;
    backdrop-filter: blur(3px);
    -webkit-backdrop-filter: blur(3px);
  }
</style>
