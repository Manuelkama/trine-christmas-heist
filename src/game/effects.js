// AREA 5 — EFFECTS / ATMOSPHERE (fenced file; Game.js call sites unchanged).
//
// Already wired in Game.js (v0.23.2) and kept API-identical here:
//   this.snowfall = createSnowfall();
//   this.scene.add(this.snowfall.points);
//   this.snowfall.update(delta, this.elapsed, this.playerGroup.position);
//   this.treeGlow = attachTreeGlow(this.tree);            // .update(elapsed)
//   this.shrineGlows = shrines.map((s, i) => attachShrineGlow(s.group, i));
//   createMenuSnowfall(...) in src/ui/app.js.
//
// What rides those existing calls (no Game.js edit needed):
//   * Snowfall is now two layers: a far 190 m wrap box plus a dense near
//     46 m box around the player, so flakes are actually visible near the
//     camera instead of diluted over the whole campus. Y wraps relative
//     to the player's ground height (terrain is not flat y=0).
//   * Footprints in snow and breath puffs spawn from the player position
//     already passed to snowfall.update(). Facing is inferred from the
//     movement direction (the API carries no rotation), so breath starts
//     after the player first moves, and crouch head-height is not known.
//   * Tree/shrine glow gains slow ambient motes (gold / crystal colours).
//     Opacity is hard-capped (see EFFECT_CAPS): NormalBlending, no bloom,
//     no additive glare — the user's no-blinding-light rule.
//
// Window shatter: Game.js shootWindow() still runs its own 14-shard burst
// (Window Panic untouched and working). createWindowShatter() below is a
// pooled, allocation-free 18-shard drop-in for the Game.js owner:
//   import { createWindowShatter } from './effects.js';
//   this.shatters.push(createWindowShatter(this.scene,
//     { x: target.x, y: target.y, z: target.z }, target.color));
//   // in updateMode(), replacing the this.shards loop:
//   this.shatters = this.shatters.filter((s) => s.update(delta));
// Until that swap is made, shatter visuals in-game are unchanged.
//
// Perf guards: every system is pooled/preallocated at creation, counts are
// hard-capped below, and hot loops do no allocation (typed arrays + reused
// temp objects only).

import * as THREE from 'three';

export const SNOW_CAPS = Object.freeze({
  desktop: 1300, // total flakes, far + near layers
  small: 600,
  hardMax: 1400,
  smallHardMax: 700,
  boxWidth: 190, // far layer, metres, centred on the focus (player)
  boxDepth: 190,
  boxHeight: 42,
  nearBoxWidth: 46, // near layer: where the camera actually looks
  nearBoxDepth: 46,
  nearBoxHeight: 20,
  nearShare: 0.31, // fraction of the total count in the near layer
});

export const EFFECT_CAPS = Object.freeze({
  footprintPoolDesktop: 120,
  footprintPoolSmall: 64,
  footprintLifeSeconds: 16,
  footprintOpacity: 0.6, // x texture alpha (<=0.55) => peak ~0.33
  breathPoolDesktop: 10,
  breathPoolSmall: 6,
  breathMaxOpacity: 0.15,
  breathLifeSeconds: 1.5,
  treeMotes: 56,
  shrineMotes: 24, // per shrine (3 shrines)
  moteMaxOpacity: 0.36,
  glowMaxOpacity: 0.26, // base + pulse can never exceed this
  shatterShardsPerBurst: 18,
  shatterMaxBursts: 4, // pooled: <= 72 shard meshes ever
  shatterMaxOpacity: 0.92,
  shatterEmissiveCap: 0.35,
});

export function prefersReducedMotion() {
  return typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function isSmallScreen() {
  if (typeof window === 'undefined') return false;
  return window.innerWidth < 700
    || (typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches && window.innerWidth < 1024);
}

// Soft round sprite texture so flakes/glows are discs, not squares.
// Generated once per call; 64x64 is plenty for a radial falloff.
function radialTexture(innerAlpha = 1) {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const gradient = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  gradient.addColorStop(0, `rgba(255,255,255,${innerAlpha})`);
  gradient.addColorStop(0.55, `rgba(255,255,255,${innerAlpha * 0.55})`);
  gradient.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, size, size);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

// Boot-print alpha shape: toe pad + heel, soft edges. Drawn dark slate so
// it reads as pressed/shadowed snow on grass, road and snow alike.
function footprintTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = 'rgba(38,52,64,0.55)';
  ctx.beginPath(); // toe / forefoot (top of canvas = forward)
  ctx.ellipse(32, 34, 17, 30, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath(); // heel
  ctx.ellipse(32, 98, 14, 20, 0, 0, Math.PI * 2);
  ctx.fill();
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

// One Points layer of the snowfall. All state in typed arrays; update()
// writes positions in place and allocates nothing.
function createSnowLayer({ count, boxWidth, boxDepth, boxHeight, size, opacity, texture }) {
  const positions = new Float32Array(count * 3);
  const fallSpeed = new Float32Array(count);
  const swayPhase = new Float32Array(count);
  const swayAmp = new Float32Array(count);
  for (let i = 0; i < count; i += 1) {
    positions[i * 3] = (Math.random() - 0.5) * boxWidth;
    positions[i * 3 + 1] = Math.random() * boxHeight;
    positions[i * 3 + 2] = (Math.random() - 0.5) * boxDepth;
    fallSpeed[i] = 1.1 + Math.random() * 1.5; // 1.1–2.6 m/s, readable not blizzard
    swayPhase[i] = Math.random() * Math.PI * 2;
    swayAmp[i] = 0.25 + Math.random() * 0.55;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  // The cloud follows the player; never frustum-cull it away.
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), Math.max(boxWidth, boxDepth));
  const material = new THREE.PointsMaterial({
    color: '#f7fbfc',
    size,
    map: texture,
    transparent: true,
    opacity,
    depthWrite: false,
    sizeAttenuation: true,
    // NormalBlending on purpose: additive snow reads as glare (user rule).
    blending: THREE.NormalBlending,
  });
  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  points.renderOrder = 5;
  const halfW = boxWidth / 2;
  const halfD = boxDepth / 2;

  return {
    points,
    count,
    // Wrap into [centre-half, centre+half). Branch wrap for the common
    // case; modulo fallback after a teleport leaves flakes far outside.
    update(dt, elapsed, cx, groundY, cz, windX) {
      for (let i = 0; i < count; i += 1) {
        const j = i * 3;
        let y = positions[j + 1] - fallSpeed[i] * dt;
        const floorY = groundY - 1;
        if (y < floorY) y += boxHeight;
        else if (y > floorY + boxHeight) y = floorY + ((y - floorY) % boxHeight);
        positions[j + 1] = y;

        let x = positions[j] + (windX + Math.sin(elapsed * 0.9 + swayPhase[i]) * swayAmp[i]) * dt;
        if (x > cx + halfW) x -= boxWidth;
        else if (x < cx - halfW) x += boxWidth;
        if (x > cx + halfW || x < cx - halfW) {
          x = cx - halfW + (((x - cx + halfW) % boxWidth) + boxWidth) % boxWidth;
        }
        positions[j] = x;

        let z = positions[j + 2] + Math.cos(elapsed * 0.7 + swayPhase[i]) * swayAmp[i] * 0.6 * dt;
        if (z > cz + halfD) z -= boxDepth;
        else if (z < cz - halfD) z += boxDepth;
        if (z > cz + halfD || z < cz - halfD) {
          z = cz - halfD + (((z - cz + halfD) % boxDepth) + boxDepth) % boxDepth;
        }
        positions[j + 2] = z;
      }
      geometry.attributes.position.needsUpdate = true;
    },
    dispose() {
      geometry.dispose();
      material.dispose(); // shared texture disposed by the owner, once
    },
  };
}

/**
 * Player-following snowfall (2 Points draw calls) + pooled footprints and
 * breath puffs driven by the same per-frame player position.
 * @param {{count?:number, boxWidth?:number, boxDepth?:number, boxHeight?:number,
 *          size?:number, opacity?:number, windX?:number}} [options]
 * @returns {{points:THREE.Points, count:number, stats:object,
 *            update:(delta:number, elapsed:number, focus?:{x:number,y?:number,z:number})=>void,
 *            dispose:(scene?:THREE.Scene)=>void}}
 */
export function createSnowfall(options = {}) {
  const small = isSmallScreen();
  const cap = small ? SNOW_CAPS.smallHardMax : SNOW_CAPS.hardMax;
  const requested = options.count ?? (small ? SNOW_CAPS.small : SNOW_CAPS.desktop);
  const count = Math.max(0, Math.min(cap, Math.floor(requested)));
  const nearCount = Math.round(count * SNOW_CAPS.nearShare);
  const farCount = count - nearCount;
  const windBase = options.windX ?? 0.35; // gentle sideways drift, m/s

  const texture = radialTexture(0.95);
  const far = createSnowLayer({
    count: farCount,
    boxWidth: options.boxWidth ?? SNOW_CAPS.boxWidth,
    boxDepth: options.boxDepth ?? SNOW_CAPS.boxDepth,
    boxHeight: options.boxHeight ?? SNOW_CAPS.boxHeight,
    size: options.size ?? 0.34,
    opacity: options.opacity ?? 0.78,
    texture,
  });
  const near = createSnowLayer({
    count: nearCount,
    boxWidth: SNOW_CAPS.nearBoxWidth,
    boxDepth: SNOW_CAPS.nearBoxDepth,
    boxHeight: SNOW_CAPS.nearBoxHeight,
    size: 0.17, // small + faint: flakes pass close to the third-person camera
    opacity: 0.5,
    texture,
  });
  const points = far.points;
  points.add(near.points);

  // ---- Footprints: one InstancedMesh ring buffer, 1 draw call ----
  const printPool = small ? EFFECT_CAPS.footprintPoolSmall : EFFECT_CAPS.footprintPoolDesktop;
  const printGeo = new THREE.PlaneGeometry(0.15, 0.34);
  printGeo.rotateX(-Math.PI / 2); // lie flat; texture toe points to -Z
  const printTex = footprintTexture();
  const printMat = new THREE.MeshBasicMaterial({
    map: printTex,
    transparent: true,
    opacity: EFFECT_CAPS.footprintOpacity,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const printMesh = new THREE.InstancedMesh(printGeo, printMat, printPool);
  printMesh.frustumCulled = false;
  printMesh.renderOrder = 2;
  printMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  const printData = new Float32Array(printPool * 5); // x, y, z, yaw, age
  const printAge = new Float32Array(printPool).fill(Infinity);
  let printCursor = 0;
  let printsAlive = 0;
  // Reused temps: composing instance matrices allocates nothing.
  const tmpMatrix = new THREE.Matrix4();
  const tmpQuat = new THREE.Quaternion();
  const tmpEuler = new THREE.Euler();
  const tmpPos = new THREE.Vector3();
  const tmpScale = new THREE.Vector3();
  const writePrint = (i, scale) => {
    const j = i * 5;
    tmpEuler.set(0, printData[j + 3], 0);
    tmpQuat.setFromEuler(tmpEuler);
    tmpPos.set(printData[j], printData[j + 1], printData[j + 2]);
    tmpScale.set(scale, 1, scale);
    tmpMatrix.compose(tmpPos, tmpQuat, tmpScale);
    printMesh.setMatrixAt(i, tmpMatrix);
  };
  for (let i = 0; i < printPool; i += 1) {
    printData[i * 5 + 1] = -100; // parked underground until first used
    writePrint(i, 0.001);
  }
  printMesh.instanceMatrix.needsUpdate = true;
  points.add(printMesh);

  // ---- Breath puffs: pooled sprites, at most ~1 visible at a time ----
  const breathPool = small ? EFFECT_CAPS.breathPoolSmall : EFFECT_CAPS.breathPoolDesktop;
  const breathTex = radialTexture(0.85);
  const breath = [];
  for (let i = 0; i < breathPool; i += 1) {
    const material = new THREE.SpriteMaterial({
      map: breathTex,
      color: '#eef6f8',
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.NormalBlending,
    });
    const sprite = new THREE.Sprite(material);
    sprite.visible = false;
    sprite.frustumCulled = false;
    sprite.renderOrder = 6;
    points.add(sprite);
    breath.push({ sprite, material, age: Infinity, vx: 0, vz: 0 });
  }
  let breathCursor = 0;
  let breathTimer = 1.2; // first puff shortly after spawn, once facing known

  // Player tracking state (from focus positions only; no rotation in API).
  let hasPrev = false;
  let prevX = 0;
  let prevZ = 0;
  let groundY = 0;
  let faceX = 0;
  let faceZ = -1;
  let hasFacing = false;
  let strideAcc = 0;
  let stepSide = 1;

  const stats = {
    farFlakes: farCount,
    nearFlakes: nearCount,
    totalFlakes: count,
    footprintPool: printPool,
    breathPool,
    get footprintsAlive() { return printsAlive; },
    get breathVisible() { return breath.reduce((n, b) => n + (b.sprite.visible ? 1 : 0), 0); },
  };

  return {
    points,
    count,
    stats,
    update(delta, elapsed, focus) {
      if (delta <= 0) return;
      const dt = Math.min(delta, 0.05);
      const cx = focus?.x ?? 0;
      const cz = focus?.z ?? 0;
      const focusY = focus?.y ?? 0;

      // Ground estimate: follow focus.y down instantly and up only at
      // walking-slope rates (<0.045 m/frame); a jump rises ~0.09 m/frame
      // initially, so prints stay on the ground instead of floating.
      let teleported = false;
      let speed = 0;
      let moveX = 0;
      let moveZ = 0;
      if (focus && hasPrev) {
        moveX = cx - prevX;
        moveZ = cz - prevZ;
        const step = Math.hypot(moveX, moveZ);
        teleported = step > 3;
        speed = step / dt;
        if (teleported) {
          groundY = focusY;
          strideAcc = 0;
        } else if (focusY <= groundY || focusY - groundY < 0.045) {
          groundY = focusY;
        }
        if (!teleported && step > 0.001) {
          faceX = moveX / step;
          faceZ = moveZ / step;
          hasFacing = true;
        }
      } else if (focus) {
        groundY = focusY;
      }
      if (focus) { prevX = cx; prevZ = cz; hasPrev = true; }
      const grounded = focus && (focusY - groundY) < 0.12;

      // Slow wind gusts, shared by both layers (one sin per frame).
      const windX = windBase * (1 + 0.55 * Math.sin(elapsed * 0.23) + 0.25 * Math.sin(elapsed * 0.71 + 1.7));
      if (farCount) far.update(dt, elapsed, cx, groundY, cz, windX);
      if (nearCount) near.update(dt, elapsed, cx, groundY, cz, windX);

      // Footprints: one per stride, alternating sides, only while
      // grounded and actually moving (walk 4.6 m/s, sprint 7.0 m/s).
      if (focus && grounded && !teleported && speed > 0.8 && speed < 11) {
        strideAcc += Math.hypot(moveX, moveZ);
        const stride = speed > 5.5 ? 0.95 : 0.7;
        if (strideAcc >= stride) {
          strideAcc = 0;
          stepSide = -stepSide;
          const i = printCursor;
          printCursor = (printCursor + 1) % printPool;
          const j = i * 5;
          // Lateral offset perpendicular to travel, toe along travel.
          printData[j] = cx + faceZ * 0.11 * stepSide;
          printData[j + 1] = groundY + 0.03;
          printData[j + 2] = cz - faceX * 0.11 * stepSide;
          printData[j + 3] = Math.atan2(-faceX, -faceZ); // -Z-forward yaw
          printAge[i] = 0;
          writePrint(i, 1);
          printMesh.instanceMatrix.needsUpdate = true;
        }
      }
      // Age prints; shrink away over the last 3 s (melting into the snow)
      // instead of popping out. Only alive prints are touched.
      printsAlive = 0;
      let printsDirty = false;
      for (let i = 0; i < printPool; i += 1) {
        if (printAge[i] === Infinity) continue;
        printAge[i] += dt;
        if (printAge[i] >= EFFECT_CAPS.footprintLifeSeconds) {
          printAge[i] = Infinity;
          printData[i * 5 + 1] = -100;
          writePrint(i, 0.001);
          printsDirty = true;
        } else {
          printsAlive += 1;
          const fade = EFFECT_CAPS.footprintLifeSeconds - printAge[i];
          if (fade < 3) {
            writePrint(i, Math.max(0.001, fade / 3));
            printsDirty = true;
          }
        }
      }
      if (printsDirty) printMesh.instanceMatrix.needsUpdate = true;

      // Breath: a soft puff every ~2.6 s (1.8 s when sprinting), drifting
      // forward from head height, expanding and fading. Peak opacity is
      // capped at 0.15 — visible in cold air, never a cloud.
      if (focus && hasFacing && !teleported) {
        breathTimer -= dt;
        if (breathTimer <= 0) {
          breathTimer = speed > 5.5 ? 1.8 : 2.6;
          const puff = breath[breathCursor];
          breathCursor = (breathCursor + 1) % breathPool;
          puff.age = 0;
          puff.vx = faceX * 0.55 + windX * 0.35;
          puff.vz = faceZ * 0.55;
          puff.sprite.position.set(cx + faceX * 0.34, groundY + 1.52, cz + faceZ * 0.34);
          puff.sprite.visible = true;
        }
      }
      for (const puff of breath) {
        if (!puff.sprite.visible) continue;
        puff.age += dt;
        const t = puff.age / EFFECT_CAPS.breathLifeSeconds;
        if (t >= 1) {
          puff.sprite.visible = false;
          puff.material.opacity = 0;
          continue;
        }
        puff.sprite.position.x += puff.vx * dt;
        puff.sprite.position.z += puff.vz * dt;
        puff.sprite.position.y += 0.12 * dt;
        const scale = 0.18 + 0.42 * t;
        puff.sprite.scale.set(scale, scale * 0.82, 1);
        // Fade in fast, out slow; sin curve peaks mid-life at the cap.
        puff.material.opacity = EFFECT_CAPS.breathMaxOpacity * Math.sin(Math.PI * Math.min(1, t * 1.15));
      }
    },
    dispose(scene) {
      scene?.remove(points);
      far.dispose();
      near.dispose();
      texture.dispose();
      printGeo.dispose();
      printTex.dispose();
      printMat.dispose();
      breathTex.dispose();
      for (const puff of breath) puff.material.dispose();
    },
  };
}

/**
 * Slow ambient motes drifting up around the tree / shrine crystals.
 * Preallocated typed arrays; update(elapsed) allocates nothing.
 */
function createAmbientMotes({ count, radius, height, color, size = 0.09 }) {
  const positions = new Float32Array(count * 3);
  const phase = new Float32Array(count);
  const orbitR = new Float32Array(count);
  const rise = new Float32Array(count);
  for (let i = 0; i < count; i += 1) {
    phase[i] = Math.random() * Math.PI * 2;
    orbitR[i] = radius * (0.35 + Math.random() * 0.65);
    rise[i] = Math.random(); // 0..1 fraction of height, wraps
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, height / 2, 0), radius + height);
  const texture = radialTexture(0.9);
  const material = new THREE.PointsMaterial({
    color,
    size,
    map: texture,
    transparent: true,
    opacity: 0.3,
    depthWrite: false,
    sizeAttenuation: true,
    blending: THREE.NormalBlending, // never additive glare
  });
  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  points.renderOrder = 4;
  return {
    points,
    count,
    update(elapsed) {
      for (let i = 0; i < count; i += 1) {
        const j = i * 3;
        const angle = phase[i] + elapsed * 0.14; // slow swirl
        positions[j] = Math.cos(angle) * orbitR[i];
        positions[j + 2] = Math.sin(angle) * orbitR[i];
        const frac = (rise[i] + elapsed * 0.03) % 1; // ~33 s to float up
        positions[j + 1] = 0.3 + frac * height;
      }
      // Gentle breathing, hard-capped well under any glare threshold.
      material.opacity = Math.min(EFFECT_CAPS.moteMaxOpacity, 0.27 + 0.07 * Math.sin(elapsed * 0.9));
      geometry.attributes.position.needsUpdate = true;
    },
    dispose(parent) {
      parent?.remove(points);
      geometry.dispose();
      texture.dispose();
      material.dispose();
    },
  };
}

/**
 * Soft pulsing halo sprite. Base + pulse opacity is hard-capped at 0.26
 * and blending is normal, so it reads as a gentle glow in daylight/dusk —
 * never a beam, never bloom, never blinding (explicit user rule; the
 * guide beam was removed for exactly that reason).
 */
export function createHaloGlow({ color = '#f5cc79', radius = 3.2, baseOpacity = 0.17, pulse = 0.07, speed = 1.6 } = {}) {
  const clampedBase = Math.min(0.22, Math.max(0.04, baseOpacity));
  const clampedPulse = Math.min(0.08, Math.max(0, pulse), EFFECT_CAPS.glowMaxOpacity - clampedBase);
  const material = new THREE.SpriteMaterial({
    map: radialTexture(0.9),
    color,
    transparent: true,
    opacity: clampedBase,
    depthWrite: false,
    blending: THREE.NormalBlending,
  });
  const sprite = new THREE.Sprite(material);
  sprite.scale.set(radius * 2, radius * 2, 1);
  sprite.renderOrder = 4;
  return {
    sprite,
    maxOpacity: clampedBase + clampedPulse,
    update(elapsed, phase = 0) {
      const wave = 0.5 + 0.5 * Math.sin(elapsed * speed + phase);
      material.opacity = Math.min(EFFECT_CAPS.glowMaxOpacity, clampedBase + clampedPulse * wave);
      const scale = radius * 2 * (0.94 + 0.09 * wave); // ±~5% breathing
      sprite.scale.set(scale, scale, 1);
    },
    dispose(parent) {
      parent?.remove(sprite);
      material.map?.dispose();
      material.dispose();
    },
  };
}

/** Gold halo + rising motes around the hidden tree (origin at its base). */
export function attachTreeGlow(tree) {
  const glow = createHaloGlow({ color: '#f5cc79', radius: 3.4, baseOpacity: 0.16, pulse: 0.07, speed: 1.5 });
  glow.sprite.position.y = 2.1;
  tree.add(glow.sprite);
  const motes = createAmbientMotes({
    count: EFFECT_CAPS.treeMotes, radius: 3.6, height: 4.6, color: '#f5cc79', size: 0.1,
  });
  tree.add(motes.points);
  return {
    ...glow,
    motes,
    update: (elapsed) => { glow.update(elapsed, 0); motes.update(elapsed); },
    dispose: () => { glow.dispose(tree); motes.dispose(tree); },
  };
}

/** Teal/violet halo + motes matching createKiskoShrine's crystal colours. */
export function attachShrineGlow(shrineGroup, index = 0) {
  const color = index % 2 ? '#74d5d4' : '#b38be8';
  const glow = createHaloGlow({
    color,
    radius: 2.3,
    baseOpacity: 0.15,
    pulse: 0.07,
    speed: 1.9,
  });
  glow.sprite.position.y = 1.8; // crystal height in world.js
  shrineGroup.add(glow.sprite);
  const motes = createAmbientMotes({
    count: EFFECT_CAPS.shrineMotes, radius: 2.2, height: 3.2, color, size: 0.085,
  });
  shrineGroup.add(motes.points);
  return {
    ...glow,
    motes,
    update: (elapsed) => { glow.update(elapsed, index * 1.37); motes.update(elapsed + index * 2.1); },
    dispose: () => { glow.dispose(shrineGroup); motes.dispose(shrineGroup); },
  };
}

/**
 * Optional dusk ambience. Interpolates scene background/fog, sun and
 * hemisphere light, and tone-mapping exposure between the CURRENT values
 * (captured at call time, so setAmount(0) is an exact no-op) and a soft
 * dusk. Exposure only drops 0.95 -> 0.92 and sun 2.1 -> 1.65, so nothing
 * gets dark or blinding; it just warms/cools the palette toward evening.
 */
export function applyDuskAmbience(scene, { sun, hemisphere, renderer } = {}) {
  const from = {
    background: scene.background?.isColor ? scene.background.clone() : new THREE.Color('#9fb4c0'),
    fogColor: scene.fog?.color?.clone(),
    fogDensity: scene.fog?.density,
    sunColor: sun?.color?.clone(),
    sunIntensity: sun?.intensity,
    hemiIntensity: hemisphere?.intensity,
    exposure: renderer?.toneMappingExposure,
  };
  const to = {
    background: new THREE.Color('#7e93ad'),
    fogColor: new THREE.Color('#93a7bc'),
    fogDensity: from.fogDensity != null ? from.fogDensity * 1.18 : undefined,
    sunColor: new THREE.Color('#ffd9ae'),
    sunIntensity: from.sunIntensity != null ? from.sunIntensity * 0.79 : undefined,
    hemiIntensity: from.hemiIntensity != null ? from.hemiIntensity * 0.83 : undefined,
    exposure: from.exposure != null ? from.exposure * 0.97 : undefined,
  };
  const lerp = (a, b, t) => a + (b - a) * t;
  function setAmount(amount) {
    const t = Math.min(1, Math.max(0, amount));
    if (scene.background?.isColor) scene.background.copy(from.background).lerp(to.background, t);
    else scene.background = from.background.clone().lerp(to.background, t);
    if (scene.fog && from.fogColor) {
      scene.fog.color.copy(from.fogColor).lerp(to.fogColor, t);
      if (to.fogDensity != null) scene.fog.density = lerp(from.fogDensity, to.fogDensity, t);
    }
    if (sun && from.sunColor) {
      sun.color.copy(from.sunColor).lerp(to.sunColor, t);
      sun.intensity = lerp(from.sunIntensity, to.sunIntensity, t);
    }
    if (hemisphere && from.hemiIntensity != null) {
      hemisphere.intensity = lerp(from.hemiIntensity, to.hemiIntensity, t);
    }
    if (renderer && from.exposure != null) {
      renderer.toneMappingExposure = lerp(from.exposure, to.exposure, t);
    }
    return t;
  }
  return { setAmount, restore: () => setAmount(0) };
}

// ---- Window shatter: pooled bursts, zero allocation after warm-up ----
// At most EFFECT_CAPS.shatterMaxBursts (4) bursts x 18 shards exist per
// scene, ever. A burst slot is allocated on first use and then reused;
// firing a 5th concurrent burst steals the oldest slot.
const shatterPools = new WeakMap(); // scene -> slot array
let shatterGeometry = null;

function acquireShatterSlot(scene) {
  let slots = shatterPools.get(scene);
  if (!slots) {
    slots = [];
    shatterPools.set(scene, slots);
  }
  let slot = slots.find((s) => !s.active);
  if (!slot && slots.length < EFFECT_CAPS.shatterMaxBursts) {
    if (!shatterGeometry) shatterGeometry = new THREE.TetrahedronGeometry(0.22);
    const material = new THREE.MeshStandardMaterial({
      roughness: 0.2, transparent: true, opacity: EFFECT_CAPS.shatterMaxOpacity,
      emissiveIntensity: EFFECT_CAPS.shatterEmissiveCap,
    });
    const meshes = [];
    for (let i = 0; i < EFFECT_CAPS.shatterShardsPerBurst; i += 1) {
      const mesh = new THREE.Mesh(shatterGeometry, material);
      mesh.visible = false;
      scene.add(mesh);
      meshes.push(mesh);
    }
    slot = {
      meshes,
      material,
      velocity: new Float32Array(EFFECT_CAPS.shatterShardsPerBurst * 3),
      spin: new Float32Array(EFFECT_CAPS.shatterShardsPerBurst * 3),
      life: 0,
      active: false,
      generation: 0,
    };
    slots.push(slot);
  }
  if (!slot) {
    // All slots busy: steal the one closest to finishing.
    slot = slots.reduce((oldest, s) => (s.life < oldest.life ? s : oldest), slots[0]);
  }
  return slot;
}

/**
 * Pooled window-shatter burst: 18 shards, gravity, spin, fade-out.
 * Returns an update(delta)->alive handle; call it every frame until it
 * returns false. (Game.js currently runs its own 14-shard version; see
 * the wiring note at the top of this file.)
 */
export function createWindowShatter(scene, position, color = '#bfe3ea') {
  const slot = acquireShatterSlot(scene);
  slot.generation += 1;
  const generation = slot.generation;
  slot.active = true;
  slot.life = 0.9;
  slot.material.color.set(color);
  slot.material.emissive.set(color);
  slot.material.opacity = EFFECT_CAPS.shatterMaxOpacity;
  for (let i = 0; i < slot.meshes.length; i += 1) {
    const mesh = slot.meshes[i];
    mesh.position.set(position.x, position.y, position.z);
    mesh.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
    const scale = 0.6 + Math.random() * 0.9; // varied shard sizes
    mesh.scale.set(scale, scale, scale);
    mesh.visible = true;
    if (mesh.parent !== scene) scene.add(mesh);
    const j = i * 3;
    slot.velocity[j] = (Math.random() - 0.5) * 7;
    slot.velocity[j + 1] = Math.random() * 4.5;
    slot.velocity[j + 2] = (Math.random() - 0.5) * 7;
    slot.spin[j] = Math.random() * 7;
    slot.spin[j + 1] = Math.random() * 5;
    slot.spin[j + 2] = Math.random() * 6;
  }
  return {
    shardCount: EFFECT_CAPS.shatterShardsPerBurst,
    update(delta) {
      if (!slot.active || slot.generation !== generation) return false; // stolen/finished
      slot.life -= delta;
      slot.material.opacity = Math.max(0, Math.min(EFFECT_CAPS.shatterMaxOpacity, slot.life * 1.4));
      for (let i = 0; i < slot.meshes.length; i += 1) {
        const mesh = slot.meshes[i];
        const j = i * 3;
        slot.velocity[j + 1] -= 9.8 * delta;
        mesh.position.x += slot.velocity[j] * delta;
        mesh.position.y += slot.velocity[j + 1] * delta;
        mesh.position.z += slot.velocity[j + 2] * delta;
        mesh.rotation.x += slot.spin[j] * delta;
        mesh.rotation.y += slot.spin[j + 1] * delta;
        mesh.rotation.z += slot.spin[j + 2] * delta;
      }
      if (slot.life <= 0) {
        slot.active = false;
        for (const mesh of slot.meshes) mesh.visible = false; // back to pool
        return false;
      }
      return true;
    },
  };
}

/**
 * Gentle 2D snowfall behind the simple first page. Capped at 80 flakes
 * (40 on small screens), DPR capped at 1.5, pauses while `watchElement`
 * (the menu) is hidden or the tab is backgrounded, and does not animate
 * at all under prefers-reduced-motion. Returns a stop() handle.
 */
export function createMenuSnowfall(canvas, { watchElement } = {}) {
  if (!canvas?.getContext) return { flakeCount: 0, stop() {} };
  const ctx = canvas.getContext('2d');
  if (!ctx) return { flakeCount: 0, stop() {} };
  const small = typeof window !== 'undefined' && window.innerWidth < 700;
  const flakeCount = small ? 40 : 80;
  const dpr = Math.min(1.5, (typeof window !== 'undefined' && window.devicePixelRatio) || 1);
  let width = 0;
  let height = 0;
  let raf = 0;
  let last = 0;
  let stopped = false;

  const flakes = Array.from({ length: flakeCount }, () => ({
    x: Math.random(),
    y: Math.random(),
    r: 1 + Math.random() * 2.1,
    speed: 14 + Math.random() * 26, // px/s — slow, calm
    sway: Math.random() * Math.PI * 2,
    alpha: 0.25 + Math.random() * 0.5,
  }));

  function resize() {
    width = canvas.clientWidth || window.innerWidth;
    height = canvas.clientHeight || window.innerHeight;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
  }
  resize();
  window.addEventListener('resize', resize);

  function draw(now) {
    if (stopped) return;
    raf = requestAnimationFrame(draw);
    const hidden = document.hidden
      || (watchElement && watchElement.classList.contains('hidden'));
    const delta = Math.min(0.05, last ? (now - last) / 1000 : 0.016);
    last = now;
    if (hidden || !width || !height) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = '#ffffff';
    for (const flake of flakes) {
      flake.y += (flake.speed * delta) / height;
      flake.sway += delta * 0.8;
      if (flake.y > 1.02) { flake.y = -0.02; flake.x = Math.random(); }
      const x = (flake.x + Math.sin(flake.sway) * 0.006) * width;
      ctx.globalAlpha = flake.alpha;
      ctx.beginPath();
      ctx.arc(x, flake.y * height, flake.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
  if (!prefersReducedMotion()) raf = requestAnimationFrame(draw);

  return {
    flakeCount,
    stop() {
      stopped = true;
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
    },
  };
}
