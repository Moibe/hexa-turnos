<script lang="ts">
  import { T, useTask } from '@threlte/core';
  import { interactivity } from '@threlte/extras';
  import {
    Color,
    CylinderGeometry,
    InstancedMesh,
    MeshStandardMaterial,
    Object3D,
  } from 'three';
  import { Line2 } from 'three/examples/jsm/lines/Line2.js';
  import { LineGeometry } from 'three/examples/jsm/lines/LineGeometry.js';
  import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
  import { buildBoard, type HexCell } from './hex';

  let {
    centerQ = 0,
    centerR = 0,
    radius = 6,
    tileSize = 1,
    seed = 1,
    selectedQ = null as number | null,
    selectedR = null as number | null,
    reachableHexes = new Set<string>(),
    // When false, hover tracking is suppressed and any active hover is
    // cleared. Used while the camera is orbiting: the middle-drag would
    // otherwise sweep the cursor across many cells, each at a different
    // wave-phase Y, making the gold outline bounce around.
    interactive = true,
    // Color the reachable hexes are tinted toward (lerped with the cell's
    // base ocean color). Defaults to gold for "move"; the page passes a
    // dark navy when in "turn" mode so the two highlight states don't get
    // confused with each other on the board.
    reachableTint = '#ffd700',
    // How strongly the tint dominates the base ocean color (0..1). A
    // higher value yields a more saturated highlight — useful when the
    // tint is dark, since dark colors at low lerp values look almost
    // identical to the base ocean.
    reachableLerp = 0.3,
    onTileClick,
  }: {
    centerQ?: number;
    centerR?: number;
    radius?: number;
    tileSize?: number;
    seed?: number;
    selectedQ?: number | null;
    selectedR?: number | null;
    reachableHexes?: Set<string>;
    interactive?: boolean;
    reachableTint?: string;
    reachableLerp?: number;
    onTileClick?: (q: number, r: number) => void;
  } = $props();

  interactivity();

  const TILE_HEIGHT = 0.4;
  // Upper bound on simultaneous instances. The viewport-fit radius caps cell
  // count well below this in practice (~1500 at 1080p, ~2200 at 4K).
  const MAX_INSTANCES = 5000;
  const WAVE_AMP = 0.06;
  const WAVE_FREQ = 1.4;
  const WAVE_SPATIAL = 0.35;

  const cells = $derived(
    buildBoard(centerQ, centerR, radius, tileSize, seed, TILE_HEIGHT)
  );

  let hoveredIdx = $state(-1);

  // Shared geometry + material — one of each across all instances. This is
  // the core of the InstancedMesh win: 1 draw call instead of N. The default
  // CylinderGeometry has its first vertex at +Z, giving pointy-top orientation
  // that matches the axialToWorld pointy-top spacing.
  const geometry = $derived(new CylinderGeometry(tileSize, tileSize, TILE_HEIGHT, 6));
  // Flat 2D hex outline as a closed Line2 polyline. Using LineGeometry instead
  // of plain BufferGeometry because we want fat lines (pixel-thick), which
  // require the Line2 / LineMaterial path — plain LineBasicMaterial ignores
  // linewidth in WebGL.
  const topOutlineGeometry = $derived.by(() => {
    const positions: number[] = [];
    // 7 vertices (last == first) for a closed hex loop.
    for (let i = 0; i <= 6; i++) {
      const theta = ((i % 6) / 6) * Math.PI * 2;
      positions.push(Math.sin(theta) * tileSize, 0, Math.cos(theta) * tileSize);
    }
    const geo = new LineGeometry();
    geo.setPositions(positions);
    return geo;
  });
  const material = new MeshStandardMaterial({ flatShading: true });
  // Fat-line gold outline. depthTest:false + depthWrite:false combined with
  // the renderOrder sandwich (hexes 0 < outline 1 < ships 2) lets the outline
  // draw over the wave-occluded edges of adjacent hexes WITHOUT drawing over
  // the ships. linewidth is in pixels; toneMapped off keeps the gold raw.
  const goldLine = new LineMaterial({
    color: 0xffd700,
    linewidth: 3.5,
    toneMapped: false,
    depthTest: false,
    depthWrite: false,
  });
  const OUTLINE_LIFT = 0;

  // LineMaterial needs the viewport size in pixels to compute screen-space
  // line width. Keep it in sync with window resize.
  $effect(() => {
    const update = () => {
      goldLine.resolution.set(window.innerWidth, window.innerHeight);
    };
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  });

  // $state.raw on three.js refs — see project memory: deep $state Proxy on a
  // three.js object causes infinite reactivity loops via internal mutations.
  let instancedRef = $state.raw<InstancedMesh | undefined>(undefined);
  let hoverEdgesRef = $state.raw<Line2 | undefined>(undefined);
  let selectedEdgesRef = $state.raw<Line2 | undefined>(undefined);

  // Reused scratch objects so we don't allocate per-frame.
  const dummy = new Object3D();
  const tmpColor = new Color();
  const goldColor = new Color('#ffd700');

  let elapsed = 0;

  // Which cell is currently hovered / selected — used for outline rendering.
  const hoveredCell = $derived<HexCell | null>(
    hoveredIdx >= 0 && hoveredIdx < cells.length ? cells[hoveredIdx] : null
  );
  const selectedCell = $derived<HexCell | null>(
    selectedQ === null || selectedR === null
      ? null
      : cells.find((c) => c.q === selectedQ && c.r === selectedR) ?? null
  );

  function waveAt(x: number, z: number): number {
    return WAVE_AMP * Math.sin(elapsed * WAVE_FREQ + (x + z) * WAVE_SPATIAL);
  }

  // Per-frame: update instance matrices for the sea wave + sync outline Y.
  useTask((delta) => {
    elapsed += delta;
    const inst = instancedRef;
    if (!inst) return;

    if (inst.count !== cells.length) {
      inst.count = cells.length;
    }

    for (let i = 0; i < cells.length; i++) {
      const cell = cells[i];
      dummy.position.set(cell.x, cell.height / 2 + waveAt(cell.x, cell.z), cell.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
    }
    inst.instanceMatrix.needsUpdate = true;
    inst.computeBoundingSphere();

    if (hoveredCell && hoverEdgesRef) {
      hoverEdgesRef.position.y =
        hoveredCell.height + OUTLINE_LIFT + waveAt(hoveredCell.x, hoveredCell.z);
    }
    if (selectedCell && selectedEdgesRef) {
      selectedEdgesRef.position.y =
        selectedCell.height + OUTLINE_LIFT + waveAt(selectedCell.x, selectedCell.z);
    }
  });

  // Reuses one Color across re-renders. Reassigned via .set() inside the
  // effect when reachableTint changes — cheaper than allocating new Colors.
  const reachableThreeColor = new Color();

  // Per-instance colors. Runs only when cells / selection / reachable set
  // change, NOT every frame. Selected = solid gold, reachable = base tile
  // color tinted toward `reachableTint` at `reachableLerp` weight,
  // otherwise the deterministic ocean blue.
  $effect(() => {
    const inst = instancedRef;
    if (!inst) return;
    reachableThreeColor.set(reachableTint);
    for (let i = 0; i < cells.length; i++) {
      const cell = cells[i];
      const isSelected = cell.q === selectedQ && cell.r === selectedR;
      const isReachable = reachableHexes.has(cell.q + ',' + cell.r);
      if (isSelected) {
        inst.setColorAt(i, goldColor);
      } else if (isReachable) {
        tmpColor.set(cell.color).lerp(reachableThreeColor, reachableLerp);
        inst.setColorAt(i, tmpColor);
      } else {
        tmpColor.set(cell.color);
        inst.setColorAt(i, tmpColor);
      }
    }
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
  });

  type PointerLike = {
    instanceId?: number;
    stopPropagation?: () => void;
  };

  function onPointerMove(e: PointerLike) {
    // Ignore hover updates while the parent has gated interactivity (e.g.
    // during camera orbit). Without this, sweeping the cursor across cells
    // during a middle-drag would re-target the gold outline every frame.
    if (!interactive) return;
    const idx = e.instanceId;
    if (idx === undefined) return;
    if (idx !== hoveredIdx) hoveredIdx = idx;
  }

  function onPointerLeave() {
    hoveredIdx = -1;
  }

  // When interactivity gets gated off mid-hover (orbit starts while the
  // cursor sits on a tile), clear the hover state so the outline disappears
  // immediately rather than freezing on its last cell.
  $effect(() => {
    if (!interactive) hoveredIdx = -1;
  });

  function onClick(e: PointerLike) {
    const idx = e.instanceId;
    if (idx === undefined) return;
    e.stopPropagation?.();
    const cell = cells[idx];
    if (!cell) return;
    onTileClick?.(cell.q, cell.r);
  }
</script>

<T.InstancedMesh
  bind:ref={instancedRef}
  args={[geometry, material, MAX_INSTANCES]}
  castShadow
  receiveShadow
  onpointermove={onPointerMove}
  onpointerleave={onPointerLeave}
  onclick={onClick}
/>


{#if hoveredCell}
  <T
    is={Line2}
    bind:ref={hoverEdgesRef}
    position={[hoveredCell.x, hoveredCell.height + OUTLINE_LIFT, hoveredCell.z]}
    geometry={topOutlineGeometry}
    material={goldLine}
    renderOrder={1}
  />
{/if}

{#if selectedCell}
  <T
    is={Line2}
    bind:ref={selectedEdgesRef}
    position={[selectedCell.x, selectedCell.height + OUTLINE_LIFT, selectedCell.z]}
    geometry={topOutlineGeometry}
    material={goldLine}
    renderOrder={1}
  />
{/if}
