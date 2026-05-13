<script lang="ts">
  import { T, useTask } from '@threlte/core';
  import { DoubleSide, MeshBasicMaterial, RingGeometry } from 'three';

  let {
    x,
    z,
    y = 0.55,
    duration = 0.55,
    // 1 = baseline ring. Caller can pass higher (e.g. 1.6) for a dramatic
    // primary impact and lower (e.g. 0.8) for downstream chain reactions —
    // scales the max expansion radius linearly so the visual hierarchy
    // (big bang first, smaller ripples after) reads at a glance.
    intensity = 1,
    onDone,
  }: {
    x: number;
    z: number;
    y?: number;
    duration?: number;
    intensity?: number;
    onDone?: () => void;
  } = $props();
  // svelte-ignore state_referenced_locally
  const initialIntensity = intensity;

  // Thin ring laid flat on the water. Inner/outer radii are small at base
  // and get multiplied by `scaleVal` during the animation — visually grows
  // from a tight nick at the collision spot to a wide shockwave fading out.
  const geometry = new RingGeometry(0.4, 0.5, 36);
  // depthWrite off so multiple overlapping rings (chain pile-up) blend
  // additively. depthTest stays on so the ring sits correctly under ships
  // it overlaps with.
  const material = new MeshBasicMaterial({
    color: '#ffe066',
    transparent: true,
    opacity: 1,
    depthWrite: false,
    side: DoubleSide,
  });

  let elapsed = $state(0);
  let dispatched = false;

  useTask((delta) => {
    elapsed += delta;
    if (!dispatched && elapsed >= duration) {
      dispatched = true;
      onDone?.();
    }
  });

  // Normalized progress 0..1. Capped so the visual hits its final state
  // exactly at duration even if useTask overshoots by a frame.
  const t = $derived(Math.min(1, elapsed / duration));
  // Ease-out expansion (fast at start, slow at end) — reads as a sharp
  // collision impulse decaying outward rather than a smooth ramp. The
  // max-expansion factor scales with `initialIntensity`, so a 1.6 ring
  // covers ~5 hexes while a 0.8 chain ring covers ~2.5.
  const scaleVal = $derived(
    0.3 * initialIntensity + (1 - (1 - t) * (1 - t)) * (3.2 * initialIntensity)
  );
  // Opacity follows a fast-fall curve so the ring is bright on impact and
  // mostly invisible halfway through, before fully expanding off-screen.
  // Intensity also boosts peak opacity (clamped at 1) so primary impacts
  // hold their saturation longer than chain ripples.
  const opacityVal = $derived(
    Math.min(1, (1 - t) * (1 - t) * initialIntensity)
  );

  $effect(() => {
    material.opacity = opacityVal;
  });
</script>

<T.Mesh
  {geometry}
  {material}
  position={[x, y, z]}
  rotation={[-Math.PI / 2, 0, 0]}
  scale={[scaleVal, scaleVal, 1]}
  renderOrder={3}
/>
