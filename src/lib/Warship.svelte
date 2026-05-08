<script lang="ts">
  import { T, useTask } from '@threlte/core';
  import { axialToWorld } from './hex';

  let {
    q = 0,
    r = 0,
    tileSize = 1,
    tileHeight = 0.4,
    scale = 1,
    onclick,
  }: {
    q?: number;
    r?: number;
    tileSize?: number;
    tileHeight?: number;
    scale?: number;
    onclick?: () => void;
  } = $props();

  // Target world position derived from the current (q, r) prop. Whenever the
  // user clicks a new destination, this updates and the animation chases it.
  const target = $derived(axialToWorld(q, r, tileSize));
  const baseY = $derived(tileHeight + 0.09);

  // Animated state. Initialized to the spawn position so the first render
  // doesn't slide in from the origin. We deliberately read target ONCE here.
  // svelte-ignore state_referenced_locally
  let currentX = $state(target.x);
  // svelte-ignore state_referenced_locally
  let currentZ = $state(target.z);
  // Bow defaults to -Z (north). Rotation around Y, in radians.
  let currentRotY = $state(0);
  // Sea bobbing (vertical) and rolling (z-axis tilt). Updated per frame.
  let bobY = $state(0);
  let roll = $state(0);

  const SPEED = 2.5; // world units per second
  const ROT_LERP = 8; // larger = snappier turn
  const EPS = 0.001;
  // Sea motion: gentle bob + slight roll, with a unique phase per ship so the
  // fleet doesn't oscillate in lockstep.
  const BOB_AMP = 0.04;
  const BOB_FREQ = 1.2;
  const ROLL_AMP = 0.05;
  const ROLL_FREQ = 0.9;
  // svelte-ignore state_referenced_locally
  const phase = q * 1.7 + r * 2.3;
  let elapsed = 0;

  useTask((delta) => {
    elapsed += delta;
    bobY = BOB_AMP * Math.sin(elapsed * BOB_FREQ + phase);
    roll = ROLL_AMP * Math.sin(elapsed * ROLL_FREQ + phase + 0.6);

    const dx = target.x - currentX;
    const dz = target.z - currentZ;
    const dist = Math.hypot(dx, dz);

    if (dist <= EPS) {
      if (currentX !== target.x || currentZ !== target.z) {
        currentX = target.x;
        currentZ = target.z;
      }
      return;
    }

    // Constant-speed linear travel toward target (clamped to not overshoot).
    const step = Math.min(SPEED * delta, dist);
    currentX += (dx / dist) * step;
    currentZ += (dz / dist) * step;

    // Steer the bow toward the direction of travel via shortest angular path.
    // Default forward = -Z, so target rotation that aligns -Z with (dx,dz) is
    // atan2(-dx, -dz).
    const targetRot = Math.atan2(-dx, -dz);
    let diff = targetRot - currentRotY;
    while (diff > Math.PI) diff -= 2 * Math.PI;
    while (diff < -Math.PI) diff += 2 * Math.PI;
    currentRotY += diff * Math.min(delta * ROT_LERP, 1);
  });

  function handleClick(e: { stopPropagation?: () => void }) {
    e.stopPropagation?.();
    onclick?.();
  }
</script>

<T.Group
  position={[currentX, baseY + bobY, currentZ]}
  rotation={[0, currentRotY, roll]}
  scale={[scale, scale, scale]}
>
  <!-- Hull (long box, forward = -Z) -->
  <T.Mesh castShadow receiveShadow renderOrder={2} onclick={handleClick}>
    <T.BoxGeometry args={[0.5, 0.18, 1.4]} />
    <T.MeshStandardMaterial color="#3a4a4a" flatShading />
  </T.Mesh>

  <!-- Bow (4-sided pyramid pointing forward) -->
  <T.Mesh
    position={[0, 0, -0.9]}
    rotation={[Math.PI / 2, 0, 0]}
    castShadow
    renderOrder={2}
    onclick={handleClick}
  >
    <T.ConeGeometry args={[0.25, 0.4, 4]} />
    <T.MeshStandardMaterial color="#3a4a4a" flatShading />
  </T.Mesh>

  <!-- Superstructure -->
  <T.Mesh position={[0, 0.215, 0.1]} castShadow renderOrder={2} onclick={handleClick}>
    <T.BoxGeometry args={[0.35, 0.25, 0.5]} />
    <T.MeshStandardMaterial color="#5a6a6a" flatShading />
  </T.Mesh>

  <!-- Bridge -->
  <T.Mesh position={[0, 0.415, 0]} castShadow renderOrder={2} onclick={handleClick}>
    <T.BoxGeometry args={[0.25, 0.15, 0.3]} />
    <T.MeshStandardMaterial color="#6a7a7a" flatShading />
  </T.Mesh>

  <!-- Mast -->
  <T.Mesh position={[0, 0.74, 0.05]} castShadow renderOrder={2}>
    <T.CylinderGeometry args={[0.02, 0.02, 0.5, 6]} />
    <T.MeshStandardMaterial color="#2a2a2a" flatShading />
  </T.Mesh>

  <!-- Turret -->
  <T.Mesh position={[0, 0.14, -0.35]} castShadow renderOrder={2} onclick={handleClick}>
    <T.BoxGeometry args={[0.2, 0.1, 0.2]} />
    <T.MeshStandardMaterial color="#4a5a5a" flatShading />
  </T.Mesh>

  <!-- Cannon barrel (sticks forward over the bow) -->
  <T.Mesh position={[0, 0.16, -0.6]} rotation={[Math.PI / 2, 0, 0]} castShadow renderOrder={2}>
    <T.CylinderGeometry args={[0.025, 0.025, 0.4, 8]} />
    <T.MeshStandardMaterial color="#2a2a2a" flatShading />
  </T.Mesh>
</T.Group>
