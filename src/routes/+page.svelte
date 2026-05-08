<script lang="ts">
  import { Canvas, T } from '@threlte/core';
  import Board from '$lib/Board.svelte';
  import Warship from '$lib/Warship.svelte';
  import Cargo from '$lib/Cargo.svelte';
  import ShipStats from '$lib/ShipStats.svelte';
  import { worldToAxial, axialRound, axialToWorld } from '$lib/hex';
  import { canShipMove, getReachableHexes, shipMoveRange } from '$lib/rules';
  import { createShip, SHIP_CLASS_STATS, type Ship } from '$lib/ship';
  import { untrack } from 'svelte';
  import { Vector3, type OrthographicCamera as ThreeOrthoCam } from 'three';

  type ShipMode = null | 'move' | 'action' | 'wait' | 'load';

  const ZOOM = 45;
  const TILE_SIZE = 1;
  const TILT = Math.sqrt(3);
  const SQRT2 = Math.SQRT2;
  const CLICK_THRESHOLD_PX = 5;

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
  ]);
  let selectedShipId = $state<string | null>(null);
  // Sub-state of "selected": null = ctx menu open, 'move' = picking destination.
  let mode = $state<ShipMode>(null);

  const selectedShip = $derived(
    selectedShipId === null ? null : ships.find((s) => s.id === selectedShipId) ?? null
  );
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

  // Project the selected ship's world position to screen pixels so the ctx menu
  // can be positioned next to it. We read panX/panZ to register reactive deps
  // even though Three.js mutates the cam matrices imperatively.
  const menuScreen = $derived.by(() => {
    if (!cam || !selectedShip || mode !== null) return null;
    void camTick;
    const wp = axialToWorld(selectedShip.q, selectedShip.r, TILE_SIZE);
    cam.updateMatrixWorld(true);
    cam.matrixWorldInverse.copy(cam.matrixWorld).invert();
    const v = new Vector3(wp.x, 0, wp.z).project(cam);
    return {
      sx: (v.x * 0.5 + 0.5) * window.innerWidth,
      sy: (-v.y * 0.5 + 0.5) * window.innerHeight,
    };
  });

  // Floating ship-name labels for map orientation. Only shown when no ship is
  // selected; selection takes over the visual focus via the ctx menu / stats
  // panel and labels would just clutter.
  const shipLabels = $derived.by(() => {
    if (!cam || selectedShipId !== null) return [];
    void camTick;
    cam.updateMatrixWorld(true);
    cam.matrixWorldInverse.copy(cam.matrixWorld).invert();
    const labels: { id: string; name: string; sx: number; sy: number }[] = [];
    for (const s of ships) {
      const wp = axialToWorld(s.q, s.r, TILE_SIZE);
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

  function handleTileClick(q: number, r: number) {
    // Threlte's onclick fires after the wrapper's pointerup. If the user dragged
    // more than a few pixels between down and up, treat it as a pan and ignore.
    if (dragDistance > CLICK_THRESHOLD_PX) return;

    // If a ship lives on the clicked hex, that's a ship-selection action: select
    // it (or toggle off if it was already selected). Switching from one ship to
    // another goes through this same path.
    const shipAtHex = ships.find((s) => s.q === q && s.r === r);
    if (shipAtHex) {
      if (selectedShipId === shipAtHex.id) deselect();
      else selectShipById(shipAtHex.id);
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
        selectedShip.q = q;
        selectedShip.r = r;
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

  function recenterOnShip() {
    // Center on the selected ship if any, else default to the lead (Greyhound).
    const t = selectedShip ?? ships[0];
    if (!t) return;
    const target = axialToWorld(t.q, t.r, TILE_SIZE);
    panX = target.x;
    panZ = target.z;
  }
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
      {#if ship.shipClass === 'cargo'}
        <Cargo
          q={ship.q}
          r={ship.r}
          tileSize={TILE_SIZE}
          scale={SHIP_CLASS_STATS[ship.shipClass].visualScale}
          onclick={() => handleShipClick(ship.id)}
        />
      {:else}
        <Warship
          q={ship.q}
          r={ship.r}
          tileSize={TILE_SIZE}
          scale={SHIP_CLASS_STATS[ship.shipClass].visualScale}
          onclick={() => handleShipClick(ship.id)}
        />
      {/if}
    {/each}
  </Canvas>
</div>

<button class="recenter-btn" onclick={recenterOnShip} aria-label="Centrar barco">
  <span aria-hidden="true">⊙</span> Centrar barco
</button>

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
  .recenter-btn {
    position: fixed;
    bottom: 20px;
    right: 20px;
    z-index: 10;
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
