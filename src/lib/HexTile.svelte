<script lang="ts">
  import { T, useTask } from '@threlte/core';
  import {
    CylinderGeometry,
    EdgesGeometry,
    LineBasicMaterial,
    LineSegments,
    Mesh,
    MeshStandardMaterial,
  } from 'three';

  let {
    x = 0,
    z = 0,
    q = 0,
    r = 0,
    height = 0.5,
    color = '#6ea84a',
    radius = 1,
    selected = false,
    reachable = false,
    onTileClick,
  }: {
    x?: number;
    z?: number;
    q?: number;
    r?: number;
    height?: number;
    color?: string;
    radius?: number;
    selected?: boolean;
    reachable?: boolean;
    onTileClick?: (q: number, r: number) => void;
  } = $props();

  let hovered = $state(false);

  // Imperative refs so the per-frame sea wave can write y directly without
  // going through reactive props (~1500 reactive prop updates per frame would
  // be wasteful; direct mutation is essentially free).
  // $state.raw because three.js objects mutate position/quaternion/matrix
  // internally — a deep Proxy would treat those as reactive writes and trigger
  // infinite update loops. Raw still lets bind:ref assignments be tracked.
  let meshRef = $state.raw<Mesh | undefined>(undefined);
  let baseEdgesRef = $state.raw<LineSegments | undefined>(undefined);
  let goldEdgesRef = $state.raw<LineSegments | undefined>(undefined);

  const geometry = $derived(new CylinderGeometry(radius, radius, height, 6));
  const edgesGeometry = $derived(new EdgesGeometry(geometry));
  const material = new MeshStandardMaterial({ flatShading: true });
  // Two outline materials: subtle base (always on, defines tile boundaries)
  // and gold (drawn over the base when the tile is selected).
  const baseLineMaterial = new LineBasicMaterial({ color: '#1e4060' });
  // Gold outline: drawn always on top (depthTest off) so hover/selection is
  // visible regardless of Z-fighting against the hex mesh's coplanar faces.
  const lineMaterial = new LineBasicMaterial({
    color: '#ffd700',
    depthTest: false,
    transparent: true,
  });

  // Sea wave: small Y offset varying with time + world position. Spatial
  // frequency is small enough that adjacent hexes are slightly out of phase.
  const WAVE_AMP = 0.06;
  const WAVE_FREQ = 1.4;
  const WAVE_SPATIAL = 0.35;
  let elapsed = 0;

  // Visual priority for the emissive overlay (hover no longer tints the tile —
  // it only shows the gold outline now):
  //   selected (gold strong) > reachable (gold faint) > none
  $effect(() => {
    material.color.set(color);
    if (selected) {
      material.emissive.set('#ffd700');
      material.emissiveIntensity = 0.55;
    } else if (reachable) {
      material.emissive.set('#ffd700');
      material.emissiveIntensity = 0.18;
    } else {
      material.emissive.set(color);
      material.emissiveIntensity = 0;
    }
  });

  // Note: the hover-lift lerp was removed per user request and is reserved for
  // future special events (submarine emerging/submerging, depth-charge drops).
  // To restore: re-add `let lift = $state(0)` and lerp it toward
  // `hovered ? amount : 0`, then add it into y below.
  useTask((delta) => {
    elapsed += delta;
    const wave = WAVE_AMP * Math.sin(elapsed * WAVE_FREQ + (x + z) * WAVE_SPATIAL);
    const y = height / 2 + wave;

    if (meshRef) meshRef.position.y = y;
    if (baseEdgesRef) baseEdgesRef.position.y = y;
    if (goldEdgesRef) goldEdgesRef.position.y = y;
  });
</script>

<T.Mesh
  bind:ref={meshRef}
  position={[x, height / 2, z]}
  {geometry}
  {material}
  castShadow
  receiveShadow
  onpointerenter={(e: { stopPropagation?: () => void }) => {
    e.stopPropagation?.();
    hovered = true;
  }}
  onpointerleave={() => {
    hovered = false;
  }}
  onclick={(e: { stopPropagation?: () => void }) => {
    e.stopPropagation?.();
    onTileClick?.(q, r);
  }}
/>

<!-- Base outline temporarily disabled while evaluating the wave look. Restore by
     uncommenting:
<T.LineSegments
  bind:ref={baseEdgesRef}
  position={[x, height / 2, z]}
  geometry={edgesGeometry}
  material={baseLineMaterial}
/>
-->

{#if selected || hovered}
  <T.LineSegments
    bind:ref={goldEdgesRef}
    position={[x, height / 2, z]}
    geometry={edgesGeometry}
    material={lineMaterial}
    renderOrder={2}
  />
{/if}
