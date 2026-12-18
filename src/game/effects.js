// AREA 5+6 — UI/HUD + EFFECTS/ATMOSPHERE (no Game.js edits in this pass).
//
// WIRING FOR THE COORDINATOR (Game.js owner) — 4 small hooks, all optional
// and independent; nothing here runs until wired, except the menu snowfall
// which src/ui/app.js already mounts:
//
//   import { createSnowfall, attachTreeGlow, attachShrineGlow,
//            applyDuskAmbience } from './effects.js';
//
//   // 1) Snowfall — replaces createSnow()/updateSnow(). The old system put
//   //    850 flakes over the whole 1280x1072 m campus (~0.0006/m^2, nearly
//   //    invisible). This one keeps a capped cloud in a 190x190 m box that
//   //    wraps around the player, so flakes are actually seen near camera.
//   this.snowfall = createSnowfall();              // 1200 desktop / 550 small
//   this.scene.add(this.snowfall.points);
//   //    in frame(), instead of this.updateSnow(delta):
//   this.snowfall.update(delta, this.elapsed, this.playerGroup.position);
//   //    in dispose(): this.snowfall.dispose(this.scene);
//
//   // 2) Tree / shrine glow pulse — soft radial sprites, opacity capped at
//   //    0.26, NormalBlending, NO bloom and NO additive glare (user rule).
//   this.treeGlow = attachTreeGlow(this.tree);
//   this.shrineGlows = this.shrines.map((s, i) => attachShrineGlow(s.group, i));
//   //    in frame(): this.treeGlow.update(this.elapsed);
//   //    this.shrineGlows.forEach((g, i) => { if (!this.shrinePositions[i].collected) g.update(this.elapsed); });
//   //    (collected shrines already hide their whole group, glow included.)
//
//   // 3) Dusk ambience OPTION (off by default; call only if wanted):
//   this.dusk = applyDuskAmbience(this.scene, { sun, hemisphere, renderer: this.renderer });
//   this.dusk.setAmount(1);   // 0 = current daylight exactly, 1 = full dusk
//   //    this.dusk.restore() returns every value to the pre-call original.
//
//   // 4) Window shatter already exists in Game.js shootWindow() (14 tetra
//   //    shards, 0.9 s life, gravity in updateMode). createWindowShatter()
//   //    below is an optional drop-in with 18 shards + fade-out if wanted.
//
// Perf caps: snowfall hard-capped at 1400 points (700 on small/coarse
// screens), one draw call, no per-frame allocation. Menu snow capped at
// 80 flakes (40 small), DPR capped at 1.5, paused while the menu is hidden,
// and disabled under prefers-reduced-motion.

import * as THREE from 'three';

export const SNOW_CAPS = Object.freeze({
  desktop: 1200,
  small: 550,
  hardMax: 1400,
  smallHardMax: 700,
  boxWidth: 190, // metres, centred on the focus (player)
  boxDepth: 190,
  boxHeight: 42,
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

/**
 * Local, player-following snowfall (single THREE.Points draw call).
 * @param {{count?:number, boxWidth?:number, boxDepth?:number, boxHeight?:number,
 *          size?:number, opacity?:number, windX?:number}} [options]
 * @returns {{points:THREE.Points, count:number,
 *            update:(delta:number, elapsed:number, focus?:{x:number,z:number})=>void,
 *            dispose:(scene?:THREE.Scene)=>void}}
 */
export function createSnowfall(options = {}) {
  const small = isSmallScreen();
  const cap = small ? SNOW_CAPS.smallHardMax : SNOW_CAPS.hardMax;
  const requested = options.count ?? (small ? SNOW_CAPS.small : SNOW_CAPS.desktop);
  const count = Math.max(0, Math.min(cap, Math.floor(requested)));
  const boxWidth = options.boxWidth ?? SNOW_CAPS.boxWidth;
  const boxDepth = options.boxDepth ?? SNOW_CAPS.boxDepth;
  const boxHeight = options.boxHeight ?? SNOW_CAPS.boxHeight;
  const windX = options.windX ?? 0.35; // gentle sideways drift, m/s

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
    size: options.size ?? 0.34,
    map: radialTexture(0.95),
    transparent: true,
    opacity: options.opacity ?? 0.82,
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
  // Wrap a coordinate into [centre-half, centre+half) with no allocation.
  const wrap = (value, centre, half) => {
    const span = half * 2;
    let rel = (value - centre + half) % span;
    if (rel < 0) rel += span;
    return centre - half + rel;
  };

  return {
    points,
    count,
    update(delta, elapsed, focus) {
      if (!count || delta <= 0) return;
      const cx = focus?.x ?? 0;
      const cz = focus?.z ?? 0;
      const dt = Math.min(delta, 0.05);
      for (let i = 0; i < count; i += 1) {
        const j = i * 3;
        let y = positions[j + 1] - fallSpeed[i] * dt;
        if (y < 0) y += boxHeight;
        positions[j + 1] = y;
        positions[j] = wrap(
          positions[j] + (windX + Math.sin(elapsed * 0.9 + swayPhase[i]) * swayAmp[i]) * dt,
          cx, halfW,
        );
        positions[j + 2] = wrap(
          positions[j + 2] + Math.cos(elapsed * 0.7 + swayPhase[i]) * swayAmp[i] * 0.6 * dt,
          cz, halfD,
        );
      }
      geometry.attributes.position.needsUpdate = true;
    },
    dispose(scene) {
      scene?.remove(points);
      geometry.dispose();
      material.map?.dispose();
      material.dispose();
    },
  };
}

/**
 * Soft pulsing halo sprite. Opacity is clamped to <= 0.26 and blending is
 * normal, so it reads as a gentle glow in daylight/dusk — never a beam,
 * never bloom, never blinding (explicit user rule; guide beam was removed
 * for exactly that reason).
 */
export function createHaloGlow({ color = '#f5cc79', radius = 3.2, baseOpacity = 0.17, pulse = 0.07, speed = 1.6 } = {}) {
  const clampedBase = Math.min(0.22, Math.max(0.04, baseOpacity));
  const clampedPulse = Math.min(0.08, Math.max(0, pulse));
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
      material.opacity = clampedBase + clampedPulse * wave;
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

/** Gold halo around the hidden tree (tree group origin is at its base). */
export function attachTreeGlow(tree) {
  const glow = createHaloGlow({ color: '#f5cc79', radius: 3.4, baseOpacity: 0.16, pulse: 0.07, speed: 1.5 });
  glow.sprite.position.y = 2.1;
  tree.add(glow.sprite);
  return {
    ...glow,
    update: (elapsed) => glow.update(elapsed, 0),
    dispose: () => glow.dispose(tree),
  };
}

/** Teal/violet halo matching createKiskoShrine's alternating crystal colours. */
export function attachShrineGlow(shrineGroup, index = 0) {
  const glow = createHaloGlow({
    color: index % 2 ? '#74d5d4' : '#b38be8',
    radius: 2.3,
    baseOpacity: 0.15,
    pulse: 0.07,
    speed: 1.9,
  });
  glow.sprite.position.y = 1.8; // crystal height in world.js
  shrineGroup.add(glow.sprite);
  return {
    ...glow,
    update: (elapsed) => glow.update(elapsed, index * 1.37),
    dispose: () => glow.dispose(shrineGroup),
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

/**
 * Optional window-shatter burst (Game.js already shatters with 14 shards;
 * this adds 18 shards with a fade-out and self-disposal if the coordinator
 * prefers it). Returns an update(delta)->alive handle; no scene scan needed.
 */
export function createWindowShatter(scene, position, color = '#bfe3ea') {
  const shardCount = 18;
  const geometry = new THREE.TetrahedronGeometry(0.22);
  const material = new THREE.MeshStandardMaterial({
    color, roughness: 0.2, transparent: true, opacity: 0.92,
    emissive: color, emissiveIntensity: 0.35,
  });
  const shards = [];
  for (let i = 0; i < shardCount; i += 1) {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.copy(position);
    mesh.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
    scene.add(mesh);
    shards.push({
      mesh,
      velocity: new THREE.Vector3((Math.random() - 0.5) * 7, Math.random() * 4.5, (Math.random() - 0.5) * 7),
      spin: new THREE.Vector3(Math.random() * 7, Math.random() * 5, Math.random() * 6),
    });
  }
  let life = 0.9;
  return {
    shardCount,
    update(delta) {
      life -= delta;
      material.opacity = Math.max(0, Math.min(0.92, life * 1.4));
      for (const shard of shards) {
        shard.mesh.position.addScaledVector(shard.velocity, delta);
        shard.velocity.y -= 9.8 * delta;
        shard.mesh.rotation.x += shard.spin.x * delta;
        shard.mesh.rotation.y += shard.spin.y * delta;
      }
      if (life <= 0) {
        for (const shard of shards) scene.remove(shard.mesh);
        geometry.dispose();
        material.dispose();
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
