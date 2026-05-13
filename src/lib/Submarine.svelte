<script lang="ts">
  import { T, useTask } from '@threlte/core';
  import {
    BufferAttribute,
    BufferGeometry,
    DoubleSide,
    InstancedMesh,
    Mesh,
    MeshBasicMaterial,
    Object3D,
    SphereGeometry,
  } from 'three';
  import { axialToWorld } from './hex';

  let {
    q = 0,
    r = 0,
    tileSize = 1,
    tileHeight = 0.4,
    scale = 1,
    // When true, the sub is below the waterline: hull renders as a
    // translucent dark silhouette, the conning tower / vela disappear, and
    // the bubble field becomes active. When false, full surfaced model.
    submerged = false,
    // Periscope visibility. Always visible when surfaced. When submerged,
    // only visible if this is true — the periscope mast becomes the player's
    // single "tell" that there's something below.
    periscopeUp = false,
    // Foam wake on the surface. Only renders when surfaced (a submerged sub
    // doesn't kick up surface foam). Parent typically passes this as
    // `fuel > 0` so a dead-in-the-water sub also loses its wake.
    showWake = false,
    // When false, the wake also disappears while the sub is STATIONARY.
    // Parent passes `false` when the sub has been turned away from the
    // convoy heading — a sub idling sideways isn't pushing water forward,
    // so the foam trail should vanish until it starts moving again.
    wakeWhenStatic = true,
    onclick,
    onAnimate,
    forwardX,
    forwardZ,
    forceForward = false,
  }: {
    q?: number;
    r?: number;
    tileSize?: number;
    tileHeight?: number;
    scale?: number;
    submerged?: boolean;
    periscopeUp?: boolean;
    showWake?: boolean;
    wakeWhenStatic?: boolean;
    onclick?: () => void;
    onAnimate?: (x: number, z: number, rotY: number) => void;
    forwardX?: number;
    forwardZ?: number;
    forceForward?: boolean;
  } = $props();

  const target = $derived(axialToWorld(q, r, tileSize));
  // Surfaced subs share the warship base Y so they sit at the same waterline
  // (a noticeably lower freeboard introduces wave-clipping artifacts that
  // aren't worth the realism gain). Submerged drops the hull just a hair so
  // wave peaks visibly slice across the silhouette — which actually sells
  // the "below the water" reading rather than breaking it.
  const baseY = $derived(
    submerged ? tileHeight + 0.05 : tileHeight + 0.09
  );

  // svelte-ignore state_referenced_locally
  let currentX = $state(target.x);
  // svelte-ignore state_referenced_locally
  let currentZ = $state(target.z);
  // svelte-ignore state_referenced_locally
  let currentRotY = $state(
    forwardX !== undefined && forwardZ !== undefined
      ? Math.atan2(-forwardX, -forwardZ)
      : 0
  );
  let bobY = $state(0);
  let roll = $state(0);

  const SPEED = 2.0;
  const ROT_LERP = 7;
  const STRAIGHTEN_LERP = 0.9;
  const STRAIGHTEN_EPS = 0.02;
  const EPS = 0.001;
  // Surfaced subs ride flatter than warships (long slim hull, ballast tanks
  // dampen roll). Submerged subs barely move at all — water absorbs surface
  // motion, so we leave only a whisper of bob/roll for "alive but quiet".
  const BOB_AMP_SURFACED = 0.025;
  const BOB_AMP_SUBMERGED = 0.006;
  const BOB_FREQ = 1.0;
  const ROLL_AMP_SURFACED = 0.018;
  const ROLL_AMP_SUBMERGED = 0.004;
  const ROLL_FREQ = 0.7;
  // svelte-ignore state_referenced_locally
  const phase = q * 1.7 + r * 2.3 + 3.3;
  let elapsed = 0;

  // Bubble pool — only animated/rendered when submerged. Positions are
  // LOCAL to the sub's group so they follow the sub's pose (and any
  // rotation) naturally. Each bubble drifts upward from below the
  // silhouette and recycles when it pops at the upper bound.
  type Bubble = { lx: number; lz: number; ly: number; speed: number };
  const BUBBLE_COUNT = 16;
  const BUBBLE_RANGE = 0.55;
  const BUBBLE_BOTTOM = -0.04;
  const BUBBLE_TOP = 0.10;
  const bubbles: Bubble[] = [];
  for (let i = 0; i < BUBBLE_COUNT; i++) {
    bubbles.push({
      lx: (Math.random() - 0.5) * BUBBLE_RANGE,
      lz: (Math.random() - 0.5) * BUBBLE_RANGE,
      ly: BUBBLE_BOTTOM + Math.random() * (BUBBLE_TOP - BUBBLE_BOTTOM),
      speed: 0.06 + Math.random() * 0.05,
    });
  }
  const bubbleGeometry = new SphereGeometry(0.022, 8, 6);
  const bubbleMaterial = new MeshBasicMaterial({
    color: '#dcecf5',
    transparent: true,
    opacity: 0.6,
    depthWrite: false,
  });
  // $state.raw — see project memory on three.js refs.
  let bubbleMeshRef = $state.raw<InstancedMesh | undefined>(undefined);
  const bubbleDummy = new Object3D();

  // Wake (only used while surfaced). Smaller than warship/cargo wakes —
  // a Type VII riding low in the water doesn't push much foam.
  const wakeGeometry = (() => {
    const geo = new BufferGeometry();
    geo.setAttribute(
      'position',
      new BufferAttribute(
        new Float32Array([
          -0.18, 0, 0,
          0.18, 0, 0,
          0, 0, 1.0,
        ]),
        3
      )
    );
    return geo;
  })();
  const wakeMaterial = new MeshBasicMaterial({
    color: '#e8eef2',
    transparent: true,
    opacity: 0.5,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
  });
  let wakeRef = $state.raw<Mesh | undefined>(undefined);
  const WAKE_PULSE_FREQ = 2.0;
  const WAKE_LEN_BASE = 1.0;
  const WAKE_LEN_AMP = 0.15;
  const WAKE_OPACITY_BASE = 0.50;
  const WAKE_OPACITY_AMP = 0.16;
  let wakeBuildup = 1;
  const WAKE_BUILDUP_RATE = 1.0;

  useTask((delta) => {
    elapsed += delta;
    const bobAmp = submerged ? BOB_AMP_SUBMERGED : BOB_AMP_SURFACED;
    const rollAmp = submerged ? ROLL_AMP_SUBMERGED : ROLL_AMP_SURFACED;
    bobY = bobAmp * Math.sin(elapsed * BOB_FREQ + phase);
    roll = rollAmp * Math.sin(elapsed * ROLL_FREQ + phase + 0.4);

    const dx = target.x - currentX;
    const dz = target.z - currentZ;
    const dist = Math.hypot(dx, dz);

    if (dist > EPS) {
      const step = Math.min(SPEED * delta, dist);
      currentX += (dx / dist) * step;
      currentZ += (dz / dist) * step;
    } else if (currentX !== target.x || currentZ !== target.z) {
      currentX = target.x;
      currentZ = target.z;
    }

    let targetRot = currentRotY;
    const hasForward = forwardX !== undefined && forwardZ !== undefined;
    if (forceForward && hasForward) {
      targetRot = Math.atan2(-forwardX!, -forwardZ!);
    } else if (dist > EPS) {
      targetRot = Math.atan2(-dx, -dz);
    } else if (hasForward) {
      targetRot = Math.atan2(-forwardX!, -forwardZ!);
    }
    let diff = targetRot - currentRotY;
    while (diff > Math.PI) diff -= 2 * Math.PI;
    while (diff < -Math.PI) diff += 2 * Math.PI;
    const isStraightening =
      dist <= EPS && hasForward && Math.abs(diff) > STRAIGHTEN_EPS;
    const rotLerp = isStraightening ? STRAIGHTEN_LERP : ROT_LERP;
    currentRotY += diff * Math.min(delta * rotLerp, 1);

    // Bubble update — only when submerged. We shrink each bubble as it
    // rises (instead of fading opacity, which InstancedMesh doesn't expose
    // per-instance) so the visual reads as a popping/dissipating bubble.
    if (submerged && bubbleMeshRef) {
      const range = BUBBLE_TOP - BUBBLE_BOTTOM;
      for (let i = 0; i < BUBBLE_COUNT; i++) {
        const b = bubbles[i];
        b.ly += b.speed * delta;
        if (b.ly >= BUBBLE_TOP) {
          b.ly = BUBBLE_BOTTOM;
          b.lx = (Math.random() - 0.5) * BUBBLE_RANGE;
          b.lz = (Math.random() - 0.5) * BUBBLE_RANGE;
        }
        const t = (b.ly - BUBBLE_BOTTOM) / range;
        const s = 1.0 - t * 0.65;
        bubbleDummy.position.set(b.lx, b.ly, b.lz);
        bubbleDummy.scale.set(s, s, s);
        bubbleDummy.updateMatrix();
        bubbleMeshRef.setMatrixAt(i, bubbleDummy.matrix);
      }
      bubbleMeshRef.instanceMatrix.needsUpdate = true;
    }

    // Wake animation — only when surfaced. Three visual states:
    //   1. Straightening (post-arrival bow alignment) → wake hidden, full reset.
    //   2. Stationary and turned off convoy heading → SMALL wake on the
    //      sub's LEFT FLANK (local -X). The mesh is rotated 90° so its
    //      tip extends leftward instead of trailing astern — reads as a
    //      faint side-trail from a sub making sideways headway.
    //   3. Moving OR stationary-on-heading → full pulsing wake at the
    //      stern with fade-in buildup (a sub that just emerged ramps its
    //      foam gradually).
    // Position / rotation / scale are all set imperatively below so the
    // mesh seamlessly snaps between the two layouts.
    if (wakeRef && showWake && !submerged) {
      const stoppedFacingOff = dist <= EPS && !wakeWhenStatic;
      if (isStraightening) {
        wakeBuildup = 0;
        wakeMaterial.opacity = 0;
      } else {
        wakeBuildup += (1 - wakeBuildup) * Math.min(WAKE_BUILDUP_RATE * delta, 1);
        const pulse = Math.sin(elapsed * WAKE_PULSE_FREQ + phase);
        const lenZ = WAKE_LEN_BASE + WAKE_LEN_AMP * pulse;
        const op = WAKE_OPACITY_BASE + WAKE_OPACITY_AMP * pulse;
        if (stoppedFacingOff) {
          // Side wake: anchored just past the hull's left edge (X=-0.22 is
          // slightly outside hull radius 0.18) at the sub's midpoint
          // (Z=0). Rotation -π/2 around Y rotates the mesh so the tip
          // extends in -X (leftward) instead of +Z (astern).
          wakeRef.position.set(-0.22, 0.05, 0);
          wakeRef.rotation.y = -Math.PI / 2;
          wakeRef.scale.set(0.5, 1, lenZ * 0.4);
          wakeMaterial.opacity = op * wakeBuildup * 0.5;
        } else {
          wakeRef.position.set(0, 0.05, 0.80);
          wakeRef.rotation.y = 0;
          wakeRef.scale.set(1, 1, lenZ);
          wakeMaterial.opacity = op * wakeBuildup;
        }
      }
    }

    onAnimate?.(currentX, currentZ, currentRotY);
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
  {#if submerged}
    <!-- Submerged silhouette. Transparent dark blue + depthWrite off so
         the foam/wake of nearby ships layers nicely on top. Wave peaks
         occluding parts of the hull is INTENDED — it sells the "below
         the surface" reading. -->
    <T.Mesh
      rotation={[Math.PI / 2, 0, 0]}
      renderOrder={2}
      onclick={handleClick}
    >
      <T.CylinderGeometry args={[0.18, 0.18, 1.5, 14]} />
      <T.MeshBasicMaterial
        color="#0a2030"
        transparent
        opacity={0.40}
        depthWrite={false}
      />
    </T.Mesh>
    <T.Mesh position={[0, 0, -0.75]} renderOrder={2}>
      <T.SphereGeometry args={[0.18, 12, 10]} />
      <T.MeshBasicMaterial
        color="#0a2030"
        transparent
        opacity={0.40}
        depthWrite={false}
      />
    </T.Mesh>
    <T.Mesh position={[0, 0, 0.75]} renderOrder={2}>
      <T.SphereGeometry args={[0.18, 12, 10]} />
      <T.MeshBasicMaterial
        color="#0a2030"
        transparent
        opacity={0.40}
        depthWrite={false}
      />
    </T.Mesh>
    <!-- Bubble particle field. -->
    <T.InstancedMesh
      bind:ref={bubbleMeshRef}
      args={[bubbleGeometry, bubbleMaterial, BUBBLE_COUNT]}
      renderOrder={1}
    />
  {:else}
    <!-- Surfaced: full sub model. Cigar hull + conning tower + vela. -->
    <T.Mesh
      rotation={[Math.PI / 2, 0, 0]}
      castShadow
      receiveShadow
      renderOrder={2}
      onclick={handleClick}
    >
      <T.CylinderGeometry args={[0.18, 0.18, 1.5, 14]} />
      <T.MeshStandardMaterial color="#2a2e30" flatShading />
    </T.Mesh>
    <!-- Bow / stern rounded caps. -->
    <T.Mesh position={[0, 0, -0.75]} castShadow renderOrder={2}>
      <T.SphereGeometry args={[0.18, 12, 10]} />
      <T.MeshStandardMaterial color="#2a2e30" flatShading />
    </T.Mesh>
    <T.Mesh position={[0, 0, 0.75]} castShadow renderOrder={2}>
      <T.SphereGeometry args={[0.18, 12, 10]} />
      <T.MeshStandardMaterial color="#2a2e30" flatShading />
    </T.Mesh>
    <!-- Conning tower. The iconic central block; slightly forward of mid -->
    <T.Mesh
      position={[0, 0.17, -0.05]}
      castShadow
      renderOrder={2}
      onclick={handleClick}
    >
      <T.BoxGeometry args={[0.18, 0.16, 0.36]} />
      <T.MeshStandardMaterial color="#1a1c1e" flatShading />
    </T.Mesh>
    <!-- Vela: the taller wedge at the front of the tower (the bridge). -->
    <T.Mesh position={[0, 0.28, -0.14]} castShadow renderOrder={2}>
      <T.BoxGeometry args={[0.13, 0.1, 0.14]} />
      <T.MeshStandardMaterial color="#1a1c1e" flatShading />
    </T.Mesh>
    <!-- Tiny deck cleats fore and aft — silhouette detail. -->
    <T.Mesh position={[0, 0.20, 0.55]} castShadow renderOrder={2}>
      <T.BoxGeometry args={[0.04, 0.04, 0.04]} />
      <T.MeshStandardMaterial color="#1a1c1e" flatShading />
    </T.Mesh>
    <T.Mesh position={[0, 0.20, -0.55]} castShadow renderOrder={2}>
      <T.BoxGeometry args={[0.04, 0.04, 0.04]} />
      <T.MeshStandardMaterial color="#1a1c1e" flatShading />
    </T.Mesh>
  {/if}

  <!-- Periscope: always visible when surfaced; when submerged, only if
       periscopeUp. The mast is tall enough that even from the submerged
       baseY it pokes well above the water — the player's only visual cue
       that something is down there. -->
  {#if !submerged || periscopeUp}
    <T.Mesh position={[0, 0.45, -0.10]} castShadow renderOrder={2}>
      <T.CylinderGeometry args={[0.014, 0.014, 0.45, 6]} />
      <T.MeshStandardMaterial color="#1a1c1e" flatShading />
    </T.Mesh>
    <T.Mesh position={[0, 0.69, -0.10]} castShadow renderOrder={2}>
      <T.BoxGeometry args={[0.045, 0.025, 0.06]} />
      <T.MeshStandardMaterial color="#1a1c1e" flatShading />
    </T.Mesh>
  {/if}

  <!-- Surfaced wake. Position / rotation / scale are all set imperatively
       in useTask (see the wake animation block) so the mesh can swap
       between the default stern layout and the side-flank layout used
       when the sub is stationary off-heading. -->
  {#if !submerged && showWake}
    <T.Mesh
      bind:ref={wakeRef}
      geometry={wakeGeometry}
      material={wakeMaterial}
      renderOrder={1}
    />
  {/if}
</T.Group>
