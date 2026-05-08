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

  const target = $derived(axialToWorld(q, r, tileSize));
  const baseY = $derived(tileHeight + 0.10);

  // svelte-ignore state_referenced_locally
  let currentX = $state(target.x);
  // svelte-ignore state_referenced_locally
  let currentZ = $state(target.z);
  let currentRotY = $state(0);
  let bobY = $state(0);
  let roll = $state(0);

  // Cargo is slower than warships and bobs more sluggishly (heavier, fully laden).
  const SPEED = 1.2;
  const ROT_LERP = 5;
  const EPS = 0.001;
  const BOB_AMP = 0.05;
  const BOB_FREQ = 0.9;
  const ROLL_AMP = 0.04;
  const ROLL_FREQ = 0.7;
  // svelte-ignore state_referenced_locally
  const phase = q * 1.7 + r * 2.3 + 1.1;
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

    const step = Math.min(SPEED * delta, dist);
    currentX += (dx / dist) * step;
    currentZ += (dz / dist) * step;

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
  <!-- Hull (long, wide; forward = -Z) -->
  <T.Mesh castShadow receiveShadow renderOrder={2} onclick={handleClick}>
    <T.BoxGeometry args={[0.65, 0.20, 1.8]} />
    <T.MeshStandardMaterial color="#3a4a5a" flatShading />
  </T.Mesh>

  <!-- Bow (4-sided pyramid, blunter than warship) -->
  <T.Mesh
    position={[0, 0, -1.05]}
    rotation={[Math.PI / 2, 0, 0]}
    castShadow
    renderOrder={2}
    onclick={handleClick}
  >
    <T.ConeGeometry args={[0.30, 0.3, 4]} />
    <T.MeshStandardMaterial color="#3a4a5a" flatShading />
  </T.Mesh>

  <!-- Forward cargo hold -->
  <T.Mesh
    position={[0, 0.19, -0.4]}
    castShadow
    renderOrder={2}
    onclick={handleClick}
  >
    <T.BoxGeometry args={[0.5, 0.18, 0.45]} />
    <T.MeshStandardMaterial color="#6b4a2e" flatShading />
  </T.Mesh>

  <!-- Mid cargo hold -->
  <T.Mesh
    position={[0, 0.19, 0.15]}
    castShadow
    renderOrder={2}
    onclick={handleClick}
  >
    <T.BoxGeometry args={[0.5, 0.18, 0.45]} />
    <T.MeshStandardMaterial color="#6b4a2e" flatShading />
  </T.Mesh>

  <!-- Bridge / superstructure (rear) -->
  <T.Mesh
    position={[0, 0.20, 0.62]}
    castShadow
    renderOrder={2}
    onclick={handleClick}
  >
    <T.BoxGeometry args={[0.45, 0.20, 0.32]} />
    <T.MeshStandardMaterial color="#6a7a7a" flatShading />
  </T.Mesh>

  <!-- Smokestack -->
  <T.Mesh position={[0, 0.50, 0.62]} castShadow renderOrder={2}>
    <T.CylinderGeometry args={[0.07, 0.08, 0.4, 12]} />
    <T.MeshStandardMaterial color="#2a2a2a" flatShading />
  </T.Mesh>

  <!-- Forward mast -->
  <T.Mesh position={[0, 0.4, -0.6]} castShadow renderOrder={2}>
    <T.CylinderGeometry args={[0.022, 0.022, 0.45, 6]} />
    <T.MeshStandardMaterial color="#2a2a2a" flatShading />
  </T.Mesh>
</T.Group>
