<script lang="ts">
  import { Canvas, T } from '@threlte/core';
  import Board from '$lib/Board.svelte';
  import Warship from '$lib/Warship.svelte';
  import Cargo from '$lib/Cargo.svelte';
  import Tanker from '$lib/Tanker.svelte';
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
  const TILT = Math.sqrt(3);
  const SQRT2 = Math.SQRT2;
  const CLICK_THRESHOLD_PX = 5;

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
    createShip({ id: 'tanker-1', name: 'RFA Pegasus', shipClass: 'tanker', q: 1, r: 1 }),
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
    const path = shipPaths[id];
    if (!path || path.length === 0) return;
    const ship = ships.find((s) => s.id === id);
    if (!ship) return;
    const target = axialToWorld(ship.q, ship.r, TILE_SIZE);
    if (Math.hypot(x - target.x, z - target.z) > ARRIVAL_EPS) return;
    // Arrived at current waypoint — pop the next one off the queue.
    const next = path[0];
    ship.q = next.q;
    ship.r = next.r;
    if (path.length === 1) {
      const { [id]: _done, ...rest } = shipPaths;
      shipPaths = rest;
    } else {
      shipPaths = { ...shipPaths, [id]: path.slice(1) };
    }
  }
  // Highlight the selected ship's hex via the existing Board API (q/r based).
  const selectedQ = $derived(selectedShip ? selectedShip.q : null);
  const selectedR = $derived(selectedShip ? selectedShip.r : null);

  const center = $derived.by(() => {
    const { q, r } = worldToAxial(panX, panZ, TILE_SIZE);
    return axialRound(q, r);
  });

  // Hexes occupied by ships OTHER than the selected one (own hex doesn't block
  // its own movement options).
  const occupiedByOthers = $derived.by(() => {
    const set = new Set<string>();
    for (const s of ships) {
      if (s.id !== selectedShipId) set.add(s.q + ',' + s.r);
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

  function calcRadius(width: number, height: number): number {
    const wScreen = width / ZOOM;
    const hScreen = (height / ZOOM) * TILT;
    const halfDiagonal = Math.sqrt(wScreen * wScreen + hScreen * hScreen) / 2;
    return Math.ceil(halfDiagonal / (1.5 * TILE_SIZE)) + 1;
  }

  $effect(() => {
    const update = () => {
      radius = calcRadius(window.innerWidth, window.innerHeight);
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
  let dragDistance = 0;
  let lastPx = 0;
  let lastPy = 0;

  function onPointerDown(e: PointerEvent) {
    // Only the left button starts a drag. Right click is reserved for cancel.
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
    if (!dragging) return;
    const dx = e.clientX - lastPx;
    const dy = e.clientY - lastPy;
    lastPx = e.clientX;
    lastPy = e.clientY;
    dragDistance += Math.hypot(dx, dy);
    // Drag-the-world math for the fixed iso NE camera. Camera axes:
    //   cam_right = (1,0,-1)/√2, cam_up_world = (-1,2,-1)/√6
    panX -= (dx + dy * TILT) / (SQRT2 * ZOOM);
    panZ += (dx - dy * TILT) / (SQRT2 * ZOOM);
  }

  function onPointerUp() {
    dragging = false;
  }

  // Safety net: if the user releases the mouse outside the window we still
  // want the drag to end cleanly.
  $effect(() => {
    const reset = () => {
      dragging = false;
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
    // mode=null so the action menu (Mover/Acción/Esperar/Cargar) opens —
    // this is the deliberate distinction from "Elegir Barco" (browse mode).
    mode = null;
    // Pay cruise the moment the turn becomes active — even if the player
    // closes the menu without ordering anything, the ship still burned fuel
    // keeping pace with the convoy this turn.
    consumeCruise(id);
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
      position={[20 + panX, 20, 20 + panZ]}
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
      onTileClick={handleTileClick}
    />
    {#each ships as ship (ship.id)}
      {#if ship.shipClass === 'tanker'}
        <Tanker
          q={ship.q}
          r={ship.r}
          tileSize={TILE_SIZE}
          scale={SHIP_CLASS_STATS[ship.shipClass].visualScale}
          showWake
          onclick={() => handleShipClick(ship.id)}
          onAnimate={(x, z) => handleShipAnimate(ship.id, x, z)}
          forwardX={CONVOY_HEADING_WORLD.x}
          forwardZ={CONVOY_HEADING_WORLD.z}
        />
      {:else if ship.shipClass === 'cargo'}
        <Cargo
          q={ship.q}
          r={ship.r}
          tileSize={TILE_SIZE}
          scale={SHIP_CLASS_STATS[ship.shipClass].visualScale}
          showWake
          onclick={() => handleShipClick(ship.id)}
          onAnimate={(x, z) => handleShipAnimate(ship.id, x, z)}
          forwardX={CONVOY_HEADING_WORLD.x}
          forwardZ={CONVOY_HEADING_WORLD.z}
        />
      {:else}
        <Warship
          q={ship.q}
          r={ship.r}
          tileSize={TILE_SIZE}
          scale={SHIP_CLASS_STATS[ship.shipClass].visualScale}
          showWake
          onclick={() => handleShipClick(ship.id)}
          onAnimate={(x, z) => handleShipAnimate(ship.id, x, z)}
          forwardX={CONVOY_HEADING_WORLD.x}
          forwardZ={CONVOY_HEADING_WORLD.z}
        />
      {/if}
    {/each}
  </Canvas>
</div>

<div class="bottom-bar">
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
    background: linear-gradient(135deg, #FF8C42 0%, #C2410C 100%);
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
