import * as THREE from 'three';
import { GAME_CONFIG, TREE_SPAWNS, DELIVERY_POINT, KISKO_TYPES, CAMPUS_LOCATIONS, CAMPUS_ROADS, SHRINE_POSITIONS, SIGNAL_POSITIONS, BUILDINGS } from './config.js';
import { createWorld, createChristmasTree, createKiskoShrine, heightAt } from './world.js';
import { createPlayer } from './player.js';
import { createGuard, GUARD_ROUTES } from './guards.js';
import { buildNavGrid, findPath, navLineClear } from './nav.js';
import { InputController } from './input.js';
import { createSnowfall, attachTreeGlow, attachShrineGlow } from './effects.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

// Drawing-buffer budget (~3.4 Mpx): cap pixel ratio by total pixels, not
// just DPR, so a large/retina window cannot multiply fill cost unchecked.
// 1512x982 @DPR2 -> 1.51 (was 1.75), 1920x1080 @DPR2 -> 1.28, phones keep
// the 1.75 cap, DPR1 desktops are unchanged.
const MAX_DRAWING_BUFFER_PIXELS = 3_400_000;
function pixelRatioFor(width, height) {
  const dpr = window.devicePixelRatio || 1;
  const budget = Math.sqrt(MAX_DRAWING_BUFFER_PIXELS / Math.max(1, width * height));
  return clamp(Math.min(dpr, 1.75, budget), 0.75, 1.75);
}
const distance2D = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

// Footprint helpers for Window Panic pane placement and shot occlusion.
function pointInPolygon(x, z, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i, i += 1) {
    const [xi, zi] = poly[i];
    const [xj, zj] = poly[j];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}
function polygonCentroid(poly) {
  let x = 0;
  let z = 0;
  for (const point of poly) { x += point[0]; z += point[1]; }
  return [x / poly.length, z / poly.length];
}
function polygonPerimeter(poly) {
  let total = 0;
  for (let i = 0; i < poly.length; i += 1) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    total += Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  return total;
}
// Point (plus unit edge direction) at an arc-length fraction of the outline.
function polygonEdgePoint(poly, fraction) {
  let remaining = (((fraction % 1) + 1) % 1) * polygonPerimeter(poly);
  for (let i = 0; i < poly.length; i += 1) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (remaining <= length) {
      const t = length ? remaining / length : 0;
      return {
        x: a[0] + (b[0] - a[0]) * t,
        z: a[1] + (b[1] - a[1]) * t,
        dx: (b[0] - a[0]) / (length || 1),
        dz: (b[1] - a[1]) / (length || 1),
      };
    }
    remaining -= length;
  }
  return { x: poly[0][0], z: poly[0][1], dx: 1, dz: 0 };
}

export class Game {
  constructor({ mount, mode = 'christmas-heist', character = 'heister', room = null, onHudUpdate = () => {}, onToast = () => {}, onGameComplete = () => {} }) {
    this.character = character;
    this.room = room;
    this.remotePlayers = new Map();
    this.lastNetSendAt = 0;
    this.mode = mode;
    this.mount = mount;
    this.onHudUpdate = onHudUpdate;
    this.onToast = onToast;
    this.onGameComplete = onGameComplete;
    this.running = false;
    this.disposed = false;
    this.elapsed = 0;
    this.timeRemaining = GAME_CONFIG.matchSeconds;
    this.radarRemaining = 0;
    this.radarClock = 0;
    this.cameraYaw = -Math.PI / 2;
    this.cameraPitch = 0.20;
    this.stamina = 100;
    this.isCarrying = false;
    this.gamePhase = 'find';
    this.completed = false;
    this.playerShield = false;
    this.ghostUntil = 0;
    this.effectUntil = 0;
    this.activePowerName = '';
    this.inventory = [];
    this.lastHudAt = 0;
    this.clock = new THREE.Clock();
    this.tempVector = new THREE.Vector3();

    const width = mount.clientWidth || window.innerWidth;
    const height = mount.clientHeight || window.innerHeight;
    this.scene = new THREE.Scene();
    // Sky/fog matched: fog is tone-mapped in material shaders but the
    // background clear colour is not, so the background is the ACES result
    // (exposure 0.95) of the fog colour. Distant ground now fades exactly
    // into the sky instead of a lighter fog band against a darker sky.
    this.scene.background = new THREE.Color('#b7c7ce');
    this.scene.fog = new THREE.FogExp2('#9fb4c0', 0.00045);
    // Far plane 1800 m covers the whole 1264x1056 m campus diagonal from
    // any corner; near 0.25 (camera sits 7.2 m behind the player) gives
    // far better depth precision for roads/decals than 0.1/3200 did.
    this.camera = new THREE.PerspectiveCamera(58, width / height, 0.25, 1800);
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, stencil: false, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(pixelRatioFor(width, height));
    this.renderer.setSize(width, height);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.95;
    this.renderer.domElement.className = 'game-canvas';
    this.renderer.domElement.setAttribute('aria-label', '3D Trine campus game. Use WASD or the on-screen joystick to move.');
    mount.replaceChildren(this.renderer.domElement);

    // Image-based lighting: subtle reflections on cars, glass, skin. Kept
    // low (0.45) so the bright indoor RoomEnvironment cannot wash out the
    // overcast outdoor scene or read as blinding light; it also caps the
    // async-loaded GLB cars/characters that arrive after the setup pass
    // below. No bloom anywhere (user found the glow blinding, v0.20.2).
    try {
      const pmrem = new THREE.PMREMGenerator(this.renderer);
      this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
      this.scene.environmentIntensity = 0.45;
      pmrem.dispose();
    } catch { /* environment is optional */ }
    const hemisphere = new THREE.HemisphereLight('#dfeef5', '#5d6b5e', 1.15);
    this.scene.add(hemisphere);
    const sun = new THREE.DirectionalLight('#fff2df', 2.1);
    sun.position.set(-320, 300, 210);
    sun.castShadow = true;
    // Tight follow frustum (sun tracks the player in updateCamera):
    // 2048 map over +/-115 m = 11.2 cm/texel, sharper than the old
    // 3072 over +/-190 m (12.4 cm/texel) with 56% fewer shadow texels
    // redrawn per frame. Near/far bracket the ~486 m sun offset (the old
    // default far=500 barely reached the player). normalBias does the
    // acne/peter-panning work at this texel size; shadow.radius is
    // ignored by PCFSoftShadowMap, so it is deliberately left alone.
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.left = -115;
    sun.shadow.camera.right = 115;
    sun.shadow.camera.top = 115;
    sun.shadow.camera.bottom = -115;
    sun.shadow.camera.near = 240;
    sun.shadow.camera.far = 760;
    sun.shadow.camera.updateProjectionMatrix();
    sun.shadow.bias = -0.0002;
    sun.shadow.normalBias = 0.35;
    this.scene.add(sun);

    // Direct rendering, no EffectComposer: the old RenderPass+OutputPass
    // chain had no bloom to justify it, cost a full-screen HalfFloat
    // render-target pass, and silently bypassed MSAA (composer targets
    // default to samples=0), so antialias:true never took effect.
    // frame()/resize() already fall back when composer is null.
    this.composer = null;
    // Material sanity pass, run after the world and again at the end of
    // the constructor for guards/tree/shrines: untouched envMapIntensity
    // defaults (1) become 0.45 for rough diffuse surfaces, 0.9 for
    // metal/glossy ones (car paint, glass, chrome, water), on top of
    // environmentIntensity 0.45; every texture gets max anisotropy
    // (capped at 16) for roads/ground seen at grazing angles. Async GLB
    // loads arrive later and rely on the environmentIntensity cap.
    const maxAnisotropy = Math.min(16, this.renderer.capabilities.getMaxAnisotropy?.() || 1);
    const tuneMaterials = () => {
      const seenMaterials = new Set();
      this.scene.traverse((object) => {
        const materials = Array.isArray(object.material) ? object.material : [object.material];
        for (const material of materials) {
          if (!material || seenMaterials.has(material)) continue;
          seenMaterials.add(material);
          if (material.isMeshStandardMaterial && material.envMapIntensity === 1) {
            material.envMapIntensity = (material.metalness >= 0.5 || material.roughness <= 0.35) ? 0.9 : 0.45;
          }
          for (const key of ['map', 'emissiveMap', 'normalMap', 'roughnessMap']) {
            const texture = material[key];
            if (texture && texture.anisotropy !== maxAnisotropy) {
              texture.anisotropy = maxAnisotropy;
              texture.needsUpdate = true;
            }
          }
        }
      });
    };
    const world = createWorld(this.scene);
    // Freeze the static campus (player, guards, tree and shrines are
    // created after this and stay dynamic): ~2.4k static objects no
    // longer recompose local matrices every frame.
    this.scene.traverse((object) => {
      if (!object.isLight) {
        object.updateMatrix();
        object.matrixAutoUpdate = false;
      }
    });
    tuneMaterials();
    this.collisions = world.collisions;
    this.propColliders = world.propColliders || [];
    this.locationLabels = world.locationLabels || [];
    this.player = createPlayer(this.scene, character);
    this.playerGroup = this.player.group;
    this.input = new InputController(this.renderer.domElement, {
      stick: document.querySelector('#virtual-stick'),
      knob: document.querySelector('#virtual-stick-knob'),
      sprint: document.querySelector('#touch-sprint'),
      crouch: document.querySelector('#touch-crouch'),
      jump: document.querySelector('#touch-jump'),
      interact: document.querySelector('#touch-interact'),
      ability: document.querySelector('#touch-ability'),
      cycle: document.querySelector('#touch-cycle'),
    });

    const treeSpawn = TREE_SPAWNS[Math.floor(Math.random() * TREE_SPAWNS.length)];
    this.treeLocation = { x: treeSpawn.x, z: treeSpawn.z, label: treeSpawn.label };
    const startPosition = this.playerGroup.position;
    this.cameraYaw = Math.atan2(treeSpawn.x - startPosition.x, -(treeSpawn.z - startPosition.z));
    this.tree = createChristmasTree(this.scene, treeSpawn.x, treeSpawn.z);
    this.treeLabel = this.makeWorldLabel('HIDDEN CHRISTMAS TREE', '#ffe1a0');
    this.treeLabel.position.set(treeSpawn.x, 5.2, treeSpawn.z);
    this.scene.add(this.treeLabel);

    this.guideBeam = new THREE.Mesh(
      new THREE.CylinderGeometry(1.6, 2.6, 90, 20, 1, true),
      new THREE.MeshBasicMaterial({ color: '#ffd66b', transparent: true, opacity: 0.22, depthWrite: false, side: THREE.DoubleSide }),
    );
    this.scene.add(this.guideBeam);
    this.shrines = SHRINE_POSITIONS.map((p, i) => {
      const shrine = createKiskoShrine(this.scene, p.x, p.z, i);
      shrine.group.position.y = heightAt(p.x, p.z);
      return shrine;
    });
    this.shrinePositions = this.shrines.map((item) => ({ x: item.group.position.x, z: item.group.position.z, collected: false }));

    this.signals = SIGNAL_POSITIONS;
    this.navGrid = buildNavGrid(this.collisions, this.propColliders);
    this.guards = GUARD_ROUTES.map((route, i) => createGuard(this.scene, route, i));
    this.detection = 0;
    this.alertState = 'hidden';
    this.caughtCount = 0;
    this.playerCrouching = false;
    this.playerSprinting = false;
    this.playerMoving = false;
    this.spawnPoint = { x: this.playerGroup.position.x, z: this.playerGroup.position.z };
    this.setupMode();

    this.snowfall = createSnowfall();
    this.scene.add(this.snowfall.points);
    this.treeGlow = attachTreeGlow(this.tree);
    this.shrineGlows = this.shrines.map((s, i) => attachShrineGlow(s.group, i));
    this.minimap = document.querySelector('#minimap');
    this.mapContext = this.minimap?.getContext('2d');
    this.onResize = () => this.resize();
    window.addEventListener('resize', this.onResize);
    this.sun = sun;
    this.scene.add(sun.target);
    tuneMaterials(); // guards/tree/shrines/mode props created since the world pass
    this.updateCamera(1);
    this.emitHud(true);
  }

  makeWorldLabel(text, color) {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 90;
    const context = canvas.getContext('2d');
    context.fillStyle = 'rgba(7, 19, 28, .82)';
    context.roundRect(8, 8, 496, 74, 18);
    context.fill();
    context.fillStyle = color;
    context.font = '700 28px Arial';
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillText(text, 256, 45);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false }));
    sprite.scale.set(18, 3.2, 1);
    return sprite;
  }

  createSnow() {
    const count = window.innerWidth < 700 ? 420 : 850;
    const positions = new Float32Array(count * 3);
    const velocities = new Float32Array(count);
    for (let i = 0; i < count; i += 1) {
      positions[i * 3] = (Math.random() - 0.5) * (GAME_CONFIG.world.width - 24);
      positions[i * 3 + 1] = Math.random() * 38 + 3;
      positions[i * 3 + 2] = (Math.random() - 0.5) * (GAME_CONFIG.world.depth - 24);
      velocities[i] = 0.55 + Math.random() * 1.1;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.userData.velocities = velocities;
    const material = new THREE.PointsMaterial({ color: '#f6fbfb', size: 0.24, transparent: true, opacity: 0.78, sizeAttenuation: true });
    return new THREE.Points(geometry, material);
  }

  start() {
    if (this.running || this.disposed) return;
    this.running = true;
    this.clock.start();
    this.renderer.setAnimationLoop(() => this.frame());
    const startToasts = {
      'christmas-heist': 'Find the hidden tree. Then deliver it to the golden zone.',
      'window-panic': 'Shoot the colored windows! Click, tap, or press F. Destroy 30 before time runs out.',
      'hide-seek': 'Find the 8 hidden students.',
      infection: 'Tag everyone — they join your team.',
      artifact: 'Grab the artifact and extract it past security.',
      traitor: 'Finish 5 tasks. Dodge the traitor.',
      'team-tag': 'Tag 10 opponents at the stadium.',
    };
    this.onToast(startToasts[this.mode] || startToasts['christmas-heist']);
    if (this.mode === 'window-panic' && !this.shootBound) {
      this.shootBound = true;
      this.onShootPointer = () => this.shootWindow();
      this.onShootKey = (event) => { if (event.code === 'KeyF') this.shootWindow(); };
      this.renderer.domElement.addEventListener('pointerdown', this.onShootPointer);
      window.addEventListener('keydown', this.onShootKey);
    }
  }

  frame() {
    if (!this.running || this.disposed) return;
    const delta = Math.min(this.clock.getDelta(), 0.05);
    this.elapsed += delta;
    this.timeRemaining = Math.max(0, this.timeRemaining - delta);
    this.radarClock += delta;
    if (this.radarClock >= GAME_CONFIG.radarIntervalSeconds) {
      this.radarClock = 0;
      this.radarRemaining = GAME_CONFIG.radarRevealSeconds;
      this.onToast('RADAR PULSE — signals revealed for 3 seconds.');
    }
    this.radarRemaining = Math.max(0, this.radarRemaining - delta);

    this.handleInput(delta);
    this.playerGroup.position.y = heightAt(this.playerGroup.position.x, this.playerGroup.position.z)
      + (this.jumpHeight || 0);
    if (this.mode === 'christmas-heist' || this.mode === 'artifact' || this.mode === 'traitor') this.updateGuards(delta);
    this.updateMode(delta);
    this.updateShrines(delta);
    this.updateTree(delta);
    this.interact(true); // simple: walking into things picks them up
    this.updateGuideBeam();
    this.syncMultiplayer();
    this.snowfall.update(delta, this.elapsed, this.playerGroup.position);
    this.treeGlow.update(this.elapsed);
    this.shrineGlows.forEach((glow, i) => { if (!this.shrinePositions[i].collected) glow.update(this.elapsed); });
    this.updateCamera(delta);
    if (this.composer) this.composer.render();
    else this.renderer.render(this.scene, this.camera);
    if (this.elapsed - (this.lastMinimapAt || 0) > 0.12) {
      this.lastMinimapAt = this.elapsed;
      try { this.drawMinimap(); } catch (error) { console.warn('Minimap skipped', error); }
    }

    if (this.elapsed - this.lastHudAt > 0.12) this.emitHud();
    if (this.timeRemaining <= 0 && !this.completed) {
      this.running = false;
      this.renderer.setAnimationLoop(null);
      this.onToast('Time expired.');
      this.onGameComplete({ success: false, title: 'TIME<br><em>UP.</em>', copy: this.modeObjective().detail });
      this.emitHud(true);
    }
  }

  handleInput(delta) {
    const controls = this.input.read();
    this.cameraYaw += controls.cameraDelta;
    this.cameraPitch = clamp(this.cameraPitch + controls.cameraPitchDelta, -0.58, 0.92);
    const actions = this.input.consumeActions();
    if (actions.interact) this.interact();
    if (actions.cyclePower) this.cyclePower();
    if (actions.ability) this.activatePower();

    let forwardX = Math.sin(this.cameraYaw);
    let forwardZ = -Math.cos(this.cameraYaw);
    let rightX = Math.cos(this.cameraYaw);
    let rightZ = Math.sin(this.cameraYaw);
    let moveX = forwardX * controls.y + rightX * controls.x;
    let moveZ = forwardZ * controls.y + rightZ * controls.x;
    const magnitude = Math.hypot(moveX, moveZ);
    if (magnitude > 1) { moveX /= magnitude; moveZ /= magnitude; }
    const moving = magnitude > 0.035;
    const sprinting = moving && controls.sprint && this.stamina > 1 && !controls.crouch;
    const crouching = controls.crouch;
    this.playerCrouching = crouching;
    this.playerSprinting = sprinting;
    this.playerMoving = moving;
    let speed = sprinting ? GAME_CONFIG.playerSprintSpeed : GAME_CONFIG.playerWalkSpeed;
    if (crouching) speed *= 0.5;
    if (this.isCarrying) speed *= GAME_CONFIG.playerCarrySpeedMultiplier;
    if (sprinting) this.stamina = Math.max(0, this.stamina - 22 * delta);
    else this.stamina = Math.min(100, this.stamina + 17 * delta);

    // Fortnite-style movement: slower top speeds, smooth acceleration and
    // deceleration, gradual turning, and a crouch-slide out of a sprint.
    if (!this.velocity) this.velocity = { x: 0, z: 0 };
    const sliding = this.slideUntil && this.elapsed < this.slideUntil;
    if (crouching && sprinting === false && this.wasSprinting && moving && !sliding
      && (this.slideCooldownUntil || 0) < this.elapsed) {
      this.slideUntil = this.elapsed + 0.85;
      this.slideCooldownUntil = this.elapsed + 1.6;
      const vLen = Math.hypot(this.velocity.x, this.velocity.z) || 1;
      this.slideDir = { x: this.velocity.x / vLen, z: this.velocity.z / vLen };
      this.onToast('Slide. Very Fortnite of you.');
    }
    this.wasSprinting = sprinting;
    let targetVX = moveX * speed;
    let targetVZ = moveZ * speed;
    if (sliding && this.slideDir) {
      const slideSpeed = 10.5 * Math.max(0, (this.slideUntil - this.elapsed) / 0.85);
      targetVX = this.slideDir.x * slideSpeed;
      targetVZ = this.slideDir.z * slideSpeed;
    }
    const accel = moving || sliding ? 7.5 : 10.5;
    const blend = 1 - Math.exp(-accel * delta);
    this.velocity.x += (targetVX - this.velocity.x) * blend;
    this.velocity.z += (targetVZ - this.velocity.z) * blend;
    const velMag = Math.hypot(this.velocity.x, this.velocity.z);
    if (velMag > 0.05) {
      this.tryMove(
        this.playerGroup.position.x + this.velocity.x * delta,
        this.playerGroup.position.z + this.velocity.z * delta,
      );
      const desiredYaw = Math.atan2(-this.velocity.x, -this.velocity.z);
      let turn = desiredYaw - this.playerGroup.rotation.y;
      while (turn > Math.PI) turn -= Math.PI * 2;
      while (turn < -Math.PI) turn += Math.PI * 2;
      this.playerGroup.rotation.y += turn * Math.min(1, delta * 11);
      this.playerGroup.rotation.z = THREE.MathUtils.clamp(-turn * 0.22, -0.16, 0.16);
    } else {
      this.playerGroup.rotation.z *= 0.85;
    }
    this.playerMoving = velMag > 0.4;
    this.player.updateAnimation(this.elapsed, velMag > 0.4, sprinting || sliding, crouching || sliding);

    // Real jump arc with gravity instead of a fixed hop.
    if (this.jumpHeight === undefined) { this.jumpHeight = 0; this.jumpVelocity = 0; }
    if (actions.jump && !crouching && this.jumpHeight <= 0.001) {
      this.jumpVelocity = 5.4;
    }
    if (this.jumpVelocity !== 0 || this.jumpHeight > 0) {
      this.jumpHeight += this.jumpVelocity * delta;
      this.jumpVelocity -= 15.5 * delta;
      if (this.jumpHeight <= 0) { this.jumpHeight = 0; this.jumpVelocity = 0; }
    }

    if (this.ghostUntil > this.elapsed) this.player.setGhost(true);
    else this.player.setGhost(false);
  }

  // Buildings collide as their real footprint polygons (v0.4.0), not boxes.
  pointBlocked(x, z, radius, ignoreGhost = false, minPropRadius = 0) {
    if (!ignoreGhost && this.ghostUntil > this.elapsed) return false; // ghost power phases through
    for (const prop of this.propColliders) {
      if (prop.r < minPropRadius) continue;
      const dx = x - prop.x; const dz = z - prop.z;
      const rr = radius + prop.r;
      if (dx * dx + dz * dz < rr * rr) return true;
    }
    for (const building of this.collisions) {
      const poly = building.poly;
      if (!building.bbox) {
        const xs = poly.map((p) => p[0]);
        const zs = poly.map((p) => p[1]);
        building.bbox = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
      }
      const [minX, maxX, minZ, maxZ] = building.bbox;
      if (x < minX - radius || x > maxX + radius || z < minZ - radius || z > maxZ + radius) continue;
      let inside = false;
      for (let i = 0, j = poly.length - 1; i < poly.length; j = i, i += 1) {
        const [xi, zi] = poly[i];
        const [xj, zj] = poly[j];
        if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
        // Distance to this edge, so the player radius keeps them off the wall.
        const dx = xj - xi; const dz = zj - zi;
        const len2 = dx * dx + dz * dz || 1;
        let t = ((x - xi) * dx + (z - zi) * dz) / len2;
        t = Math.max(0, Math.min(1, t));
        const ex = xi + t * dx; const ez = zi + t * dz;
        if ((x - ex) ** 2 + (z - ez) ** 2 < radius * radius) return true;
      }
      if (inside) return true;
    }
    return false;
  }

  tryMove(nextX, nextZ) {
    const radius = 0.48;
    const boundary = GAME_CONFIG.world.boundary - radius;
    const depthBoundary = GAME_CONFIG.world.depthBoundary - radius;
    if (Math.abs(nextX) < boundary && !this.pointBlocked(nextX, this.playerGroup.position.z, radius)) {
      this.playerGroup.position.x = nextX;
    }
    if (Math.abs(nextZ) < depthBoundary && !this.pointBlocked(this.playerGroup.position.x, nextZ, radius)) {
      this.playerGroup.position.z = nextZ;
    }
  }

  updateCamera(delta) {
    const targetFov = this.playerSprinting ? 65 : 58;
    if (Math.abs(this.camera.fov - targetFov) > 0.05) {
      this.camera.fov += (targetFov - this.camera.fov) * Math.min(1, delta * 5);
      this.camera.updateProjectionMatrix();
    }
    const playerPosition = this.playerGroup.position;
    if (this.sun) {
      this.sun.position.set(playerPosition.x - 320, 300, playerPosition.z + 210);
      this.sun.target.position.set(playerPosition.x, 0, playerPosition.z);
      this.sun.target.updateMatrixWorld();
    }
    const distance = 7.2;
    const targetHeight = 1.35;
    const horizontalDistance = Math.cos(this.cameraPitch) * distance;
    const desired = new THREE.Vector3(
      playerPosition.x - Math.sin(this.cameraYaw) * horizontalDistance,
      playerPosition.y + targetHeight + Math.sin(this.cameraPitch) * distance,
      playerPosition.z + Math.cos(this.cameraYaw) * horizontalDistance,
    );
    this.camera.position.lerp(desired, 1 - Math.exp(-6.2 * delta));
    this.tempVector.set(playerPosition.x, playerPosition.y + targetHeight, playerPosition.z);
    this.camera.lookAt(this.tempVector);
    // Keep only the five nearest campus labels visible to prevent text clutter in dense areas.
    const nearbyLabels = this.locationLabels
      .map((item) => ({ item, distance: Math.hypot(item.x - playerPosition.x, item.z - playerPosition.z) }))
      .filter((entry) => entry.distance < 85)
      .sort((a, b) => a.distance - b.distance)
      .slice(0, 5);
    const visibleLabels = new Set(nearbyLabels.map((entry) => entry.item));
    for (const item of this.locationLabels) item.sprite.visible = visibleLabels.has(item);
  }

  interact(auto = false) {
    const position = this.playerGroup.position;
    if ((this.mode === 'christmas-heist' || this.mode === 'artifact') && !this.isCarrying && distance2D(position, this.treeLocation) < GAME_CONFIG.interactionRadius + 1.8) {
      this.isCarrying = true;
      this.gamePhase = 'deliver';
      this.tree.visible = false;
      this.treeLabel.visible = false;
      this.onToast('Tree secured. Take it to the golden delivery zone!');
      this.emitHud(true);
      return;
    }

    let bestIndex = -1;
    let bestDistance = Infinity;
    for (let i = 0; i < this.shrinePositions.length; i += 1) {
      const shrine = this.shrinePositions[i];
      if (shrine.collected) continue;
      const distance = distance2D(position, shrine);
      if (distance < bestDistance) { bestIndex = i; bestDistance = distance; }
    }
    if (bestIndex !== -1 && bestDistance < GAME_CONFIG.interactionRadius + 1.4) {
      if (this.inventory.length >= 2) {
        this.onToast('Kisko slots full. Activate a power with Q first.');
        return;
      }
      this.shrinePositions[bestIndex].collected = true;
      this.shrines[bestIndex].group.visible = false;
      const available = KISKO_TYPES.filter((power) => !this.inventory.some((item) => item.id === power.id));
      const power = available[Math.floor(Math.random() * available.length)] || KISKO_TYPES[0];
      this.inventory.push({ ...power, readyAt: 0 });
      this.onToast(`KISKO DISCOVERED: ${power.name}. Press Q to activate.`);
      this.emitHud(true);
      return;
    }

    if (this.mode === 'christmas-heist' && this.isCarrying && distance2D(position, DELIVERY_POINT) < 5.8) {
      this.completeGame();
      return;
    }
    if (this.isCarrying && distance2D(position, DELIVERY_POINT) < 8) {
      this.onToast('Move into the golden ring to deliver the tree.');
      return;
    }
    if (!auto) this.onToast('Just walk into the tree, a shrine, or the golden ring. No button needed.');
  }

  updateGuideBeam() {
    if (!this.guideBeam) return;
    const target = this.modeTarget();
    this.guideBeam.visible = false; // removed: blinding light
    this.guideBeam.position.set(target.x, heightAt(target.x, target.z) + 45, target.z);
    this.guideBeam.material.opacity = 0.16 + Math.sin(this.elapsed * 2.4) * 0.07;
    this.guideBeam.rotation.y = this.elapsed * 0.7;
  }

  updateTree(delta) {
    if (this.mode !== 'christmas-heist' && this.mode !== 'artifact') return;
    if (this.isCarrying) {
      const x = this.playerGroup.position.x + Math.sin(this.playerGroup.rotation.y) * -0.95;
      const z = this.playerGroup.position.z + Math.cos(this.playerGroup.rotation.y) * 0.95;
      this.tree.position.set(x, 0, z);
      this.tree.rotation.y += delta * 0.8;
      this.tree.visible = true;
    } else {
      this.tree.rotation.y += delta * 0.18;
      this.tree.position.y = heightAt(this.treeLocation.x, this.treeLocation.z) + Math.sin(this.elapsed * 2) * 0.16;
      this.treeLabel.position.y = heightAt(this.treeLocation.x, this.treeLocation.z) + 6.2 + Math.sin(this.elapsed * 2) * 0.16;
      this.treeLabel.visible = true;
    }
    if (this.isCarrying && distance2D(this.playerGroup.position, DELIVERY_POINT) < 5.8) {
      this.completeGame();
    }
  }

  updateShrines(delta) {
    this.shrines.forEach((shrine, index) => {
      if (!this.shrinePositions[index].collected) {
        shrine.crystal.rotation.y += delta * 0.75;
        shrine.crystal.position.y = 1.8 + Math.sin(this.elapsed * 2.3 + index) * 0.18;
      }
    });
  }

  cyclePower() {
    if (this.inventory.length < 2) {
      this.onToast(this.inventory.length ? 'Only one Kisko power carried. Find another shrine to unlock a second slot.' : 'No Kisko power collected yet.');
      return;
    }
    const next = this.inventory.shift();
    this.inventory.push(next);
    this.onToast(`KISKO SELECTED: ${this.inventory[0].name}. Press Q to use.`);
    this.emitHud(true);
  }

  activatePower() {
    if (this.inventory.length === 0) {
      this.onToast('No Kisko power collected yet. Find a glowing shrine.');
      return;
    }
    const power = this.inventory[0];
    if (power.readyAt > this.elapsed) {
      this.onToast(`${power.name} recharging: ${Math.ceil(power.readyAt - this.elapsed)}s.`);
      return;
    }
    if (power.id === 'phantom') {
      if (this.isCarrying) { this.onToast('Phantom cannot be used while carrying the tree.'); return; }
      this.ghostUntil = this.elapsed + power.duration;
      this.onToast('PHANTOM active — you are harder to spot.');
    } else if (power.id === 'emp') {
      this.effectUntil = this.elapsed + power.duration;
      this.onToast('EMP pulse emitted — tracking is disrupted.');
    } else if (power.id === 'rift') {
      const forward = new THREE.Vector3(Math.sin(this.cameraYaw), 0, -Math.cos(this.cameraYaw));
      const destination = this.playerGroup.position.clone().addScaledVector(forward, 10);
      this.tryMove(destination.x, destination.z);
      this.onToast('RIFT activated — short blink complete.');
    } else if (power.id === 'guardian') {
      this.playerShield = true;
      this.onToast('GUARDIAN shield ready. It blocks one future capture.');
    } else if (power.id === 'decoy') {
      const decoy = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 0.15, 12), new THREE.MeshBasicMaterial({ color: '#db9ee7', transparent: true, opacity: 0.8 }));
      decoy.position.set(this.playerGroup.position.x, heightAt(this.playerGroup.position.x, this.playerGroup.position.z) + 0.2, this.playerGroup.position.z);
      this.scene.add(decoy);
      setTimeout(() => this.scene.remove(decoy), power.duration * 1000);
      this.onToast('DECOY deployed — a false radar trace remains briefly.');
    } else if (power.id === 'pulse') {
      this.radarRemaining = Math.max(this.radarRemaining, power.duration);
      this.onToast('PULSE activated — nearby signals revealed.');
    }
    power.readyAt = this.elapsed + power.cooldown;
    this.emitHud(true);
  }

  updateSnow(delta) {
    const position = this.snow.geometry.attributes.position;
    const velocities = this.snow.geometry.userData.velocities;
    for (let i = 0; i < position.count; i += 1) {
      const y = position.getY(i) - velocities[i] * delta;
      position.setY(i, y < 0 ? 38 : y);
      position.setX(i, position.getX(i) + Math.sin(this.elapsed * 0.4 + i) * delta * 0.24);
    }
    position.needsUpdate = true;
  }

  drawMinimap() {
    if (!this.mapContext || !this.minimap) return;
    const ctx = this.mapContext;
    const width = this.minimap.width;
    const height = this.minimap.height;
    // Clear local map: a 320 m window that follows the player, Fortnite-style,
    // instead of the whole campus squeezed into a corner.
    const view = 320;
    const px = this.playerGroup.position.x;
    const pz = this.playerGroup.position.z;
    const scale = width / view;
    const mapX = (x) => width / 2 + (x - px) * scale;
    const mapY = (z) => height / 2 + (z - pz) * scale;
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = '#dfe9e4';
    ctx.fillRect(0, 0, width, height);
    // Roads: pale paths, grey streets with white casing.
    for (const pass of [0, 1]) {
      for (const road of CAMPUS_ROADS) {
        const isPath = road.cls === 'footway';
        if ((pass === 0) !== isPath) continue;
        ctx.strokeStyle = isPath ? '#f2ecdc' : '#ffffff';
        ctx.lineWidth = isPath ? 3 : Math.max(5, road.width * scale + 3);
        ctx.lineCap = 'round';
        ctx.beginPath();
        road.points.forEach(([x, z], i) => (i ? ctx.lineTo(mapX(x), mapY(z)) : ctx.moveTo(mapX(x), mapY(z))));
        ctx.stroke();
        if (!isPath) {
          ctx.strokeStyle = road.subtype === 'rail' ? '#8a7f72' : '#aeb6ba';
          ctx.lineWidth = Math.max(3, road.width * scale);
          ctx.stroke();
        }
      }
    }
    // Buildings and fields with name labels when close.
    ctx.textAlign = 'center';
    for (const place of CAMPUS_LOCATIONS) {
      const x = mapX(place.x);
      const y = mapY(place.z);
      if (x < -80 || x > width + 80 || y < -60 || y > height + 60) continue;
      const w = Math.max(7, place.w * scale);
      const h = Math.max(5, place.d * scale);
      const field = ['soccer', 'practice', 'football', 'stadium', 'baseball', 'softball', 'tennis', 'golf'].includes(place.kind);
      ctx.fillStyle = field ? '#7fb069' : place.kind === 'parking' ? '#c3c9cc' : '#b5654a';
      ctx.strokeStyle = 'rgba(255,255,255,0.85)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.roundRect(x - w / 2, y - h / 2, w, h, 3);
      ctx.fill(); ctx.stroke();
      if (place.kind === 'building' && Math.hypot(place.x - px, place.z - pz) < 150) {
        ctx.font = '600 15px -apple-system, Arial, sans-serif';
        ctx.fillStyle = 'rgba(255,255,255,0.85)';
        const label = place.name.replace(' Hall', '').replace(' Center', '');
        ctx.fillText(label, x + 1, y - h / 2 - 5);
        ctx.fillStyle = '#22303c';
        ctx.fillText(label, x, y - h / 2 - 6);
      }
    }
    const clampToEdge = (x, y) => [Math.max(20, Math.min(width - 20, x)), Math.max(20, Math.min(height - 20, y))];
    // Shrines.
    this.shrinePositions.forEach((shrine) => {
      if (shrine.collected) return;
      const [x, y] = clampToEdge(mapX(shrine.x), mapY(shrine.z));
      ctx.fillStyle = '#17b6a6';
      ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2.4;
      ctx.beginPath(); ctx.arc(x, y, 7, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    });
    // Guards.
    for (const guard of this.guards || []) {
      const x = mapX(guard.group.position.x);
      const y = mapY(guard.group.position.z);
      if (x < 0 || x > width || y < 0 || y > height) continue;
      ctx.fillStyle = guard.state === 'chase' ? '#e63946' : guard.state === 'suspicious' ? '#f77f00' : '#5a6b7a';
      ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2.2;
      ctx.beginPath(); ctx.arc(x, y, 6.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    }
    // Objective: tree or delivery, always shown, clamped to the edge with distance.
    const target = this.modeTarget();
    const [tx, ty] = clampToEdge(mapX(target.x), mapY(target.z));
    const pulse = 11 + Math.sin(this.elapsed * 4) * 2.5;
    ctx.strokeStyle = 'rgba(232,199,102,0.9)';
    ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(tx, ty, pulse, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = '#e8c766';
    ctx.strokeStyle = '#7a5a12'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(tx, ty, 8, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#22303c';
    ctx.font = '700 17px -apple-system, Arial, sans-serif';
    ctx.fillText(this.isCarrying ? 'DELIVER' : 'TREE', tx, ty - 18);
    const dist = Math.round(Math.hypot(target.x - px, target.z - pz));
    ctx.font = '600 15px -apple-system, Arial, sans-serif';
    ctx.fillText(`${dist} m`, tx, ty + 30);
    // Player arrow, centre.
    ctx.save();
    ctx.translate(width / 2, height / 2);
    ctx.rotate(-this.playerGroup.rotation.y + Math.PI);
    ctx.fillStyle = '#16294d';
    ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(0, -15); ctx.lineTo(10, 11); ctx.lineTo(0, 5); ctx.lineTo(-10, 11);
    ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.restore();
    // North marker.
    ctx.fillStyle = '#22303c';
    ctx.font = '700 19px -apple-system, Arial, sans-serif';
    ctx.fillText('N', width - 24, 30);
    ctx.beginPath();
    ctx.moveTo(width - 24, 38); ctx.lineTo(width - 30, 52); ctx.lineTo(width - 18, 52);
    ctx.closePath(); ctx.fill();
  }


  lineOfSightClear(ax, az, bx, bz) {
    const dist = Math.hypot(bx - ax, bz - az);
    const steps = Math.max(2, Math.floor(dist / 2.5));
    for (let i = 1; i < steps; i += 1) {
      const t = i / steps;
      const x = ax + (bx - ax) * t;
      const z = az + (bz - az) * t;
      for (const building of this.collisions) {
        const poly = building.poly;
        if (!building.bbox) continue;
        const [minX, maxX, minZ, maxZ] = building.bbox;
        if (x < minX || x > maxX || z < minZ || z > maxZ) continue;
        let inside = false;
        for (let a = 0, b = poly.length - 1; a < poly.length; b = a, a += 1) {
          const [xi, zi] = poly[a];
          const [xj, zj] = poly[b];
          if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
        }
        if (inside) return false;
      }
    }
    return true;
  }

  guardCanSee(guard) {
    const player = this.playerGroup.position;
    const pos = guard.group.position;
    const dx = player.x - pos.x;
    const dz = player.z - pos.z;
    const dist = Math.hypot(dx, dz);
    if (dist > 32) return { seen: false, dist };
    if (this.ghostUntil > this.elapsed) return { seen: false, dist };
    if (this.effectUntil > this.elapsed) return { seen: false, dist }; // EMP blinds guards
    const facingX = -Math.sin(guard.heading);
    const facingZ = -Math.cos(guard.heading);
    const dot = dist > 0.01 ? (dx * facingX + dz * facingZ) / dist : 1;
    const inCone = dot > 0.72 || dist < 3.6;
    if (!inCone) {
      if (this.playerSprinting && dist < 9) return { seen: true, dist, noisy: true };
      return { seen: false, dist };
    }
    if (this.playerCrouching && dist > 8) {
      const cover = this.propColliders.some((prop) => prop.r >= 0.85
        && Math.hypot(prop.x - player.x, prop.z - player.z) < 2.4);
      if (cover) return { seen: false, dist };
    }
    if (!this.lineOfSightClear(pos.x, pos.z, player.x, player.z)) return { seen: false, dist };
    return { seen: true, dist };
  }

  // At most two fresh A* searches per frame, so nine guards repathing on
  // the same tick can never stall rendering; the rest follow their old
  // path (or steer straight) for one frame and retry next tick.
  claimPathBudget() {
    if (this._pathBudgetAt !== this.elapsed) {
      this._pathBudgetAt = this.elapsed;
      this._pathBudget = 0;
    }
    if (this._pathBudget >= 2) return false;
    this._pathBudget += 1;
    return true;
  }

  // Shared guard/NPC movement: follow an A* path over the nav grid whenever
  // the direct line is not clear, recomputing when the target moves, the
  // path runs out, or the actor wedges on something the grid missed (then
  // it sidesteps and repaths). Straight steering is only the fallback for
  // a grid-clear line or an unreachable target. Returns true on arrival.
  steerActor(actor, targetX, targetZ, speed, delta, { smoothHeading = true, arrivalRadius = 0.9 } = {}) {
    const pos = actor.group.position;
    const finalDist = Math.hypot(targetX - pos.x, targetZ - pos.z);
    if (finalDist < arrivalRadius) {
      actor.animate(delta, 0);
      return true;
    }
    if (!actor.nav) {
      actor.nav = {
        path: null, index: 0, goalX: NaN, goalZ: NaN, repathAt: 0,
        stuck: 0, avoidUntil: 0, avoidX: 0, avoidZ: 0,
      };
    }
    const nav = actor.nav;
    let waypoint = null;
    if (this.elapsed < nav.avoidUntil) {
      // Sidestepping around whatever we wedged on.
      if (Math.hypot(nav.avoidX - pos.x, nav.avoidZ - pos.z) < 0.6) {
        nav.avoidUntil = 0;
        nav.path = null;
      } else {
        waypoint = { x: nav.avoidX, z: nav.avoidZ };
      }
    }
    if (!waypoint) {
      const directClear = this.navGrid
        && navLineClear(this.navGrid, pos.x, pos.z, targetX, targetZ);
      if (directClear) {
        nav.path = null;
        waypoint = { x: targetX, z: targetZ };
      } else {
        const pathDone = !nav.path || nav.index >= nav.path.length;
        const goalMoved = Math.hypot(targetX - nav.goalX, targetZ - nav.goalZ) > 7;
        if ((pathDone || goalMoved) && this.elapsed >= nav.repathAt && this.claimPathBudget()) {
          const path = this.navGrid ? findPath(this.navGrid, pos.x, pos.z, targetX, targetZ) : null;
          nav.path = path && path.length ? path : null;
          nav.index = 0;
          nav.goalX = targetX;
          nav.goalZ = targetZ;
          // Moving targets (chase/flee) repath at most ~once a second;
          // unreachable targets back off longer instead of hammering A*.
          nav.repathAt = this.elapsed + (nav.path ? 1.1 : 2.5);
        }
        if (nav.path) {
          while (nav.index < nav.path.length
            && Math.hypot(nav.path[nav.index].x - pos.x, nav.path[nav.index].z - pos.z) < 1.35) {
            nav.index += 1;
          }
          if (nav.index < nav.path.length) {
            waypoint = nav.path[nav.index];
          } else {
            // Path exhausted: the reachable end of the route. Close enough
            // counts as arrival (e.g. goal cell snapped out of a car row).
            nav.path = null;
            if (finalDist < 3.2) {
              actor.animate(delta, 0);
              return true;
            }
            waypoint = { x: targetX, z: targetZ };
          }
        } else {
          waypoint = { x: targetX, z: targetZ };
        }
      }
    }
    const dx = waypoint.x - pos.x;
    const dz = waypoint.z - pos.z;
    const dist = Math.hypot(dx, dz) || 1;
    const step = Math.min(dist, speed * delta);
    const beforeX = pos.x;
    const beforeZ = pos.z;
    const nx = pos.x + (dx / dist) * step;
    const nz = pos.z + (dz / dist) * step;
    if (this.pointBlocked(pos.x, pos.z, 0.45, true)) {
      // Already inside a collider (spawn/teleport overlap): every small
      // step's destination is still blocked, so axis-separated collision
      // would trap the actor forever. Walk straight out instead.
      pos.x = nx;
      pos.z = nz;
    } else {
      if (!this.pointBlocked(nx, pos.z, 0.45, true)) pos.x = nx;
      if (!this.pointBlocked(pos.x, nz, 0.45, true)) pos.z = nz;
    }
    pos.y = heightAt(pos.x, pos.z);
    const desired = Math.atan2(-dx, -dz);
    if (smoothHeading) {
      let turn = desired - actor.heading;
      while (turn > Math.PI) turn -= Math.PI * 2;
      while (turn < -Math.PI) turn += Math.PI * 2;
      actor.heading += turn * Math.min(1, delta * 5);
    } else {
      actor.heading = desired;
    }
    actor.group.rotation.y = actor.heading;
    actor.animate(delta, speed);
    // Wedge detection: barely moved despite intending to. Sidestep
    // perpendicular (toward whichever side is actually clear), drop the
    // path, and repath once clear of the obstacle.
    const moved = Math.hypot(pos.x - beforeX, pos.z - beforeZ);
    if (moved < step * 0.25) nav.stuck += delta;
    else nav.stuck = Math.max(0, nav.stuck - delta * 2);
    if (nav.stuck > 0.55 && this.elapsed >= nav.avoidUntil) {
      nav.stuck = 0;
      nav.path = null;
      nav.repathAt = this.elapsed + 0.8;
      const perpX = -dz / dist;
      const perpZ = dx / dist;
      let chosen = null;
      for (const side of [1, -1]) {
        const candidate = {
          x: pos.x + perpX * 3.2 * side + (dx / dist) * 0.8,
          z: pos.z + perpZ * 3.2 * side + (dz / dist) * 0.8,
        };
        if (!this.pointBlocked(candidate.x, candidate.z, 0.45, true)) { chosen = candidate; break; }
      }
      const avoid = chosen || { x: pos.x + perpX * 3.2, z: pos.z + perpZ * 3.2 };
      nav.avoidX = avoid.x;
      nav.avoidZ = avoid.z;
      nav.avoidUntil = this.elapsed + 0.85;
    }
    return Math.hypot(targetX - pos.x, targetZ - pos.z) < arrivalRadius;
  }

  moveGuard(guard, targetX, targetZ, speed, delta) {
    return this.steerActor(guard, targetX, targetZ, speed, delta, { smoothHeading: true });
  }

  // A random point near (cx, cz) that is not inside a building or prop, so
  // wander/respawn targets never send an NPC into a wall to freeze there.
  clearPointNear(cx, cz, spread) {
    for (let attempt = 0; attempt < 24; attempt += 1) {
      const x = cx + (Math.random() - 0.5) * spread;
      const z = cz + (Math.random() - 0.5) * spread;
      if (!this.pointBlocked(x, z, 0.6, true)) return [x, z];
    }
    return [cx, cz];
  }

  updateGuards(delta) {
    if (this.completed) return;
    const player = this.playerGroup.position;
    let maxDetection = 0;
    let anyChase = false;
    let anySuspicious = false;
    for (const guard of this.guards) {
      guard.group.position.y = heightAt(guard.group.position.x, guard.group.position.z);
      const { seen, dist, noisy } = this.guardCanSee(guard);
      if (seen) {
        let rate = Math.max(0.25, 1.55 - dist / 26);
        if (this.playerCrouching) rate *= 0.45;
        if (this.playerSprinting) rate *= 1.5;
        if (!this.playerMoving) rate *= 0.65;
        if (this.isCarrying) rate *= 1.35;
        if (noisy) rate *= 0.5;
        guard.detection = Math.min(1, guard.detection + rate * delta);
        guard.lastSeen = { x: player.x, z: player.z };
      } else {
        guard.detection = Math.max(0, guard.detection - delta * (guard.state === 'chase' ? 0.12 : 0.3));
      }
      maxDetection = Math.max(maxDetection, guard.detection);
      if (guard.detection >= 1 && guard.state !== 'chase') {
        guard.state = 'chase';
        this.onToast(`Spotted by ${guard.route.name} security. Run or break line of sight.`);
      } else if (guard.state === 'chase' && guard.detection <= 0.05) {
        guard.state = 'search';
        guard.searchUntil = this.elapsed + 4;
      } else if (guard.state !== 'chase' && guard.state !== 'search') {
        guard.state = guard.detection > 0.22 ? 'suspicious' : 'patrol';
      }
      if (guard.state === 'chase') {
        anyChase = true;
        const target = seen ? player : (guard.lastSeen || player);
        this.moveGuard(guard, target.x, target.z, 6.0, delta);
        if (dist < 1.7) { this.caughtByGuard(guard); return; }
      } else if (guard.state === 'suspicious') {
        anySuspicious = true;
        const look = guard.lastSeen || player;
        const desired = Math.atan2(-(look.x - guard.group.position.x), -(look.z - guard.group.position.z));
        let turn = desired - guard.heading;
        while (turn > Math.PI) turn -= Math.PI * 2;
        while (turn < -Math.PI) turn += Math.PI * 2;
        guard.heading += turn * Math.min(1, delta * 4);
        guard.group.rotation.y = guard.heading;
        guard.animate(delta, 0);
      } else if (guard.state === 'search') {
        const target = guard.lastSeen || guard.route.points[guard.waypoint];
        const arrived = this.moveGuard(guard, target[0] ?? target.x, target[1] ?? target.z, 3.6, delta);
        if (arrived || this.elapsed > guard.searchUntil) {
          guard.heading += delta * 1.8;
          guard.group.rotation.y = guard.heading;
          guard.animate(delta, 0);
          if (this.elapsed > guard.searchUntil) {
            guard.state = 'patrol';
            guard.detection = 0;
          }
        }
      } else if (this.elapsed < guard.pauseUntil) {
        guard.heading += Math.sin(this.elapsed * 1.4 + guard.waypoint) * delta * 0.7;
        guard.group.rotation.y = guard.heading;
        guard.animate(delta, 0);
      } else {
        const [wx, wz] = guard.route.points[guard.waypoint];
        if (this.moveGuard(guard, wx, wz, 2.6, delta)) {
          guard.waypoint = (guard.waypoint + 1) % guard.route.points.length;
          guard.pauseUntil = this.elapsed + 1.7;
        }
      }
      guard.setAlert(guard.state === 'chase' ? 'chase' : guard.state === 'suspicious' || guard.state === 'search' ? 'suspicious' : 'none');
    }
    this.detection = maxDetection;
    this.alertState = anyChase ? 'chased' : anySuspicious ? 'suspicious' : maxDetection > 0.03 ? 'seen' : 'hidden';
  }

  caughtByGuard(guard) {
    if (this.playerShield) {
      this.playerShield = false;
      guard.detection = 0.35;
      guard.state = 'search';
      guard.searchUntil = this.elapsed + 3;
      this.onToast('Guardian shield blocked the capture. Move, now.');
      this.emitHud(true);
      return;
    }
    this.caughtCount += 1;
    const droppedTree = this.isCarrying;
    this.isCarrying = false;
    if (this.tree) this.tree.visible = true;
    if (this.treeLabel) this.treeLabel.visible = true;
    this.gamePhase = 'find';
    this.playerGroup.position.set(this.spawnPoint.x, heightAt(this.spawnPoint.x, this.spawnPoint.z), this.spawnPoint.z);
    this.velocity = { x: 0, z: 0 };
    // Floor of 10 s, but a capture must never add time.
    this.timeRemaining = Math.min(this.timeRemaining, Math.max(10, this.timeRemaining - 20));
    for (const item of this.guards) {
      item.detection = 0;
      item.state = 'patrol';
      item.nav = null; // drop any chase path; patrol repaths from here
      item.setAlert('none');
    }
    this.detection = 0;
    this.alertState = 'hidden';
    this.onToast(droppedTree
      ? `Caught by ${guard.route.name} security. Tree returned, 20 seconds lost.`
      : `Caught by ${guard.route.name} security. Back to Forman Hall, 20 seconds lost.`);
    this.emitHud(true);
  }


  // ---- Other modes (local AI versions of the six designed modes) ----
  setupMode() {
    this.npcs = [];
    this.modeScore = 0;
    this.modeGoal = 0;
    // Every hardcoded mode point is verified outside all 181 footprints
    // with >= 3 m to the nearest wall. Audit fixes: (170, -320) was 12.4 m
    // inside Thunder Ice Arena -> (170, -292) just north of it; (-140, 160)
    // was 17.9 m inside the ARC -> (-140, 196) south of it; (-300, -100)
    // was 0.9 m off Fabiani Hall's wall -> (-302, -95).
    const hideSpots = [[120, -40], [390, -90], [60, 60], [-210, -60], [450, -400], [170, -292], [-302, -95], [-140, 196]];
    const spawnNpc = (x, z, role) => {
      const npc = createGuard(this.scene, { name: role, points: [[x, z], [x + 30, z], [x + 30, z + 30], [x, z + 30]] }, this.npcs.length + 3);
      npc.group.position.set(x, heightAt(x, z), z);
      npc.coneVisible = false;
      npc.group.children.forEach((child) => { if (child.geometry && child.geometry.type === 'ConeGeometry') child.visible = false; });
      const entry = { npc, role, x, z, tx: x, tz: z, found: false, infected: false, cooldown: 0 };
      this.npcs.push(entry);
      return entry;
    };
    if (this.mode === 'hide-seek') {
      this.timeRemaining = 300;
      this.modeGoal = hideSpots.length;
      hideSpots.forEach(([x, z]) => spawnNpc(x, z, 'hider'));
      this.tree.visible = false; this.treeLabel.visible = false;
    } else if (this.mode === 'infection') {
      this.timeRemaining = 240;
      this.modeGoal = 10;
      // Rows shifted off the walls: z=-60/-24 put runners 0.7-2.2 m from
      // Fawick/Taylor footprints and inside a car collider.
      for (let i = 0; i < 10; i += 1) spawnNpc(300 + (i % 5) * 28, -56 + Math.floor(i / 5) * 34, 'runner');
      this.tree.visible = false; this.treeLabel.visible = false;
    } else if (this.mode === 'artifact') {
      this.timeRemaining = 420;
      this.treeLabel.visible = false;
    } else if (this.mode === 'traitor') {
      this.timeRemaining = 360;
      this.modeGoal = 5;
      // Task 5 was (170, -320), inside Thunder Ice Arena and unreachable
      // within its 4 m radius; now just north of the arena, like the hider.
      this.tasks = [[390, -90], [120, -40], [60, 60], [-210, -60], [170, -292]];
      this.taskIndex = 0;
      spawnNpc(292, -80, 'traitor'); // was (300, -80), 1 m off Fawick's wall
      this.tree.visible = false; this.treeLabel.visible = false;
    } else if (this.mode === 'team-tag') {
      this.timeRemaining = 300;
      this.modeGoal = 10;
      // Explicit clear spawns around Zollner Stadium: the old grid put an
      // opponent at (92, 10), 6 m inside the stadium footprint, frozen and
      // untaggable, and another 0.5 m off its wall at (20, 54).
      const opponentSpawns = [[20, 10], [56, 10], [20, 90], [56, 54], [92, 54], [128, 54]];
      opponentSpawns.forEach(([x, z]) => spawnNpc(x, z, 'opponent'));
      this.playerGroup.position.set(60, heightAt(60, 90), 90);
      this.spawnPoint = { x: 60, z: 90 };
      this.tree.visible = false; this.treeLabel.visible = false;
    }
    if (this.mode === 'window-panic') {
      // 180 s for 30 panes: the clustered placement's greedy 30-pane tour
      // is ~800 m = 114 s at sprint (7 m/s) + ~45 s of aiming slack, and
      // the 90 m shooting range means the real route is shorter still.
      // (The old campus-wide placement needed 1874 m = 268 s in 120 s.)
      this.timeRemaining = 180;
      this.modeGoal = 30;
      this.tree.visible = false; this.treeLabel.visible = false;
      this.setupWindowTargets();
    }
    if (this.mode !== 'christmas-heist' && this.mode !== 'artifact' && this.mode !== 'traitor') {
      this.guards.forEach((guard) => { guard.group.visible = false; });
    }
  }

  modeTarget() {
    if (this.mode === 'window-panic' && this.windowTargets) {
      const alive = this.windowTargets.filter((t) => !t.destroyed);
      if (!alive.length) return DELIVERY_POINT;
      const p = this.playerGroup.position;
      const nearest = alive.reduce((a, b) => (Math.hypot(a.x - p.x, a.z - p.z) < Math.hypot(b.x - p.x, b.z - p.z) ? a : b));
      return { x: nearest.x, z: nearest.z };
    }
    if (this.mode === 'traitor' && this.tasks) {
      const [x, z] = this.tasks[Math.min(this.taskIndex, this.tasks.length - 1)];
      return { x, z };
    }
    if (this.mode === 'hide-seek' || this.mode === 'infection' || this.mode === 'team-tag') {
      const alive = this.npcs.filter((n) => !n.found && !n.infected);
      if (!alive.length) return DELIVERY_POINT;
      const p = this.playerGroup.position;
      const nearest = alive.reduce((a, b) => (Math.hypot(a.npc.group.position.x - p.x, a.npc.group.position.z - p.z)
        < Math.hypot(b.npc.group.position.x - p.x, b.npc.group.position.z - p.z) ? a : b));
      return { x: nearest.npc.group.position.x, z: nearest.npc.group.position.z };
    }
    return this.isCarrying ? DELIVERY_POINT : this.treeLocation;
  }

  modeObjective() {
    const p = this.playerGroup.position;
    const target = this.modeTarget();
    const dist = Math.round(Math.hypot(target.x - p.x, target.z - p.z));
    switch (this.mode) {
      case 'hide-seek': return { title: 'FIND THE STUDENTS', detail: `${this.modeScore} / ${this.modeGoal} found · nearest ${dist} m` };
      case 'infection': return { title: 'TAG EVERYONE', detail: `${this.modeScore} / ${this.modeGoal} infected · nearest ${dist} m` };
      case 'artifact': return { title: this.isCarrying ? 'EXTRACT THE ARTIFACT' : 'GRAB THE ARTIFACT', detail: `${dist} m — follow the golden beam` };
      case 'traitor': return { title: 'FINISH THE TASKS', detail: `${this.modeScore} / ${this.modeGoal} tasks · next ${dist} m · dodge the traitor` };
      case 'team-tag': return { title: 'TAG THE OPPONENTS', detail: `${this.modeScore} / ${this.modeGoal} tags · nearest ${dist} m` };
      case 'window-panic': return { title: 'SHATTER THE WINDOWS', detail: `${this.modeScore} / ${this.modeGoal} destroyed · nearest ${dist} m · click or F to shoot` };
      default: return {
        title: this.completed ? 'TREE DELIVERED' : this.isCarrying ? 'DELIVER THE TREE' : 'FIND THE HIDDEN TREE',
        detail: this.completed ? 'Mission complete' : `${dist} m — follow the golden beam`,
      };
    }
  }

  moveNpc(entry, targetX, targetZ, speed, delta) {
    // Same A* path-following as guards: the traitor, fleeing runners and
    // opponents route around buildings/cars instead of wedging on them.
    return this.steerActor(entry.npc, targetX, targetZ, speed, delta, { smoothHeading: false });
  }

  winMode(title, copy) {
    if (this.completed) return;
    this.completed = true;
    this.running = false;
    this.renderer.setAnimationLoop(null);
    this.onGameComplete({ success: true, title, copy });
    this.emitHud(true);
  }

  updateMode(delta) {
    if (this.mode === 'window-panic') {
      for (const shard of this.shards || []) {
        shard.life -= delta;
        shard.mesh.position.addScaledVector(shard.velocity, delta);
        shard.velocity.y -= 9.8 * delta;
        shard.mesh.rotation.x += delta * 7;
        shard.mesh.rotation.y += delta * 5;
        if (shard.life <= 0) { this.scene.remove(shard.mesh); shard.mesh.geometry.dispose(); }
      }
      this.shards = (this.shards || []).filter((shard) => shard.life > 0);
      // Windows stay fixed on their facades (spinning made them edge-on
      // and unhittable half the time).
      return;
    }
    if (this.mode === 'christmas-heist' || this.completed) return;
    const p = this.playerGroup.position;
    if (this.mode === 'artifact') {
      if (this.isCarrying && Math.hypot(p.x - DELIVERY_POINT.x, p.z - DELIVERY_POINT.z) < 6) {
        this.winMode('ARTIFACT<br><em>EXTRACTED.</em>', 'You got the artifact past campus security.');
      }
      return;
    }
    if (this.mode === 'traitor') {
      const [tx, tz] = this.tasks[this.taskIndex] || [0, 0];
      if (Math.hypot(p.x - tx, p.z - tz) < 4) {
        this.taskIndex += 1;
        this.modeScore += 1;
        this.onToast(`Task ${this.modeScore} of ${this.modeGoal} done.`);
        if (this.modeScore >= this.modeGoal) {
          this.winMode('TASKS<br><em>DONE.</em>', 'All five tasks finished, traitor avoided.');
          return;
        }
        this.emitHud(true);
      }
      const traitor = this.npcs[0];
      if (traitor) {
        traitor.cooldown -= delta;
        this.moveNpc(traitor, p.x, p.z, 4.4, delta);
        if (Math.hypot(traitor.npc.group.position.x - p.x, traitor.npc.group.position.z - p.z) < 2 && traitor.cooldown <= 0) {
          traitor.cooldown = 12;
          this.timeRemaining = Math.max(10, this.timeRemaining - 25);
          this.onToast('The traitor sabotaged you. 25 seconds lost.');
          this.emitHud(true);
        }
      }
      return;
    }
    for (const entry of this.npcs) {
      if (entry.found) continue;
      const pos = entry.npc.group.position;
      const dist = Math.hypot(pos.x - p.x, pos.z - p.z);
      entry.cooldown -= delta;
      if (this.mode === 'hide-seek') {
        entry.npc.animate(delta, 0);
        if (dist < 2.4) {
          entry.found = true;
          entry.npc.setAlert('chase');
          this.modeScore += 1;
          this.onToast(`Found ${this.modeScore} of ${this.modeGoal}.`);
          this.emitHud(true);
          if (this.modeScore >= this.modeGoal) this.winMode('ALL<br><em>FOUND.</em>', 'Every hidden student found.');
        }
      } else if (this.mode === 'infection') {
        if (entry.infected) {
          const prey = this.npcs.filter((n) => !n.infected)
            .sort((a, b) => Math.hypot(a.npc.group.position.x - pos.x, a.npc.group.position.z - pos.z)
              - Math.hypot(b.npc.group.position.x - pos.x, b.npc.group.position.z - pos.z))[0];
          if (prey) this.moveNpc(entry, prey.npc.group.position.x, prey.npc.group.position.z, 5.2, delta);
          if (prey && Math.hypot(prey.npc.group.position.x - pos.x, prey.npc.group.position.z - pos.z) < 2) {
            prey.infected = true;
            prey.npc.setAlert('chase');
            this.modeScore += 1;
            this.emitHud(true);
            if (this.modeScore >= this.modeGoal) this.winMode('EVERYONE<br><em>INFECTED.</em>', 'The whole campus joined your team.');
          }
        } else {
          if (dist < 26) {
            const away = Math.atan2(pos.x - p.x, pos.z - p.z);
            this.moveNpc(entry, pos.x + Math.sin(away) * 30, pos.z + Math.cos(away) * 30, 5.0, delta);
          } else if (this.moveNpc(entry, entry.tx, entry.tz, 2.2, delta)) {
            [entry.tx, entry.tz] = this.clearPointNear(pos.x, pos.z, 120);
          }
          if (dist < 2.2) {
            entry.infected = true;
            entry.npc.setAlert('chase');
            this.modeScore += 1;
            this.onToast(`${this.modeScore} of ${this.modeGoal} infected.`);
            this.emitHud(true);
            if (this.modeScore >= this.modeGoal) this.winMode('EVERYONE<br><em>INFECTED.</em>', 'The whole campus joined your team.');
          }
        }
      } else if (this.mode === 'team-tag') {
        if (dist < 30) {
          const away = Math.atan2(pos.x - p.x, pos.z - p.z);
          this.moveNpc(entry, pos.x + Math.sin(away) * 34, pos.z + Math.cos(away) * 34, 5.4, delta);
        } else if (this.moveNpc(entry, entry.tx, entry.tz, 2.6, delta)) {
          [entry.tx, entry.tz] = this.clearPointNear(55, 45, 110);
        }
        if (dist < 2.2 && entry.cooldown <= 0) {
          entry.cooldown = 4;
          this.modeScore += 1;
          // Respawn on clear ground: the old random rectangle overlapped
          // the stadium footprint and could drop an opponent inside it.
          const [respawnX, respawnZ] = this.clearPointNear(55, 45, 110);
          entry.npc.group.position.set(respawnX, heightAt(respawnX, respawnZ), respawnZ);
          entry.npc.nav = null;
          [entry.tx, entry.tz] = [respawnX, respawnZ];
          this.onToast(`Tag ${this.modeScore} of ${this.modeGoal}.`);
          this.emitHud(true);
          if (this.modeScore >= this.modeGoal) this.winMode('YOU<br><em>WIN.</em>', 'Ten tags at Zollner Stadium.');
        }
      }
    }
  }


  setupWindowTargets() {
    const colors = ['#e63946', '#f77f00', '#ffd60a', '#2a9d8f', '#4361ee', '#9d4edd', '#ff5d8f', '#00b4d8'];
    this.windowTargets = [];
    this.shards = [];
    // Occluders for shootWindow(): every footprint with an approximate roof
    // height, so a pane on the far side of a building cannot be shot
    // through it.
    this.windowOccluders = BUILDINGS.map((building) => {
      const xs = building.poly.map((p) => p[0]);
      const zs = building.poly.map((p) => p[1]);
      const [cx, cz] = polygonCentroid(building.poly);
      return {
        poly: building.poly,
        bbox: [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)],
        top: heightAt(cx, cz) + building.h,
      };
    });
    // Playable cluster instead of the whole campus: named footprints in the
    // academic core / James University Center / quad zone, nearest the quad
    // centre first. The old (i * 7) % 35 cycle put all 40 panes on just 5
    // buildings scattered campus-wide (greedy 30-pane tour 1874 m against a
    // 120 s limit); these 14 footprints (9 named buildings) tour in ~800 m.
    const zoneCentre = { x: 260, z: -145 };
    const chosen = BUILDINGS
      .map((building) => ({
        building,
        centroid: polygonCentroid(building.poly),
        perimeter: polygonPerimeter(building.poly),
      }))
      .filter(({ building, centroid, perimeter }) => building.name
        && building.h >= 5.5 && perimeter >= 35
        && centroid[0] >= 0 && centroid[0] <= 470
        && centroid[1] >= -265 && centroid[1] <= -15)
      .sort((a, b) => Math.hypot(a.centroid[0] - zoneCentre.x, a.centroid[1] - zoneCentre.z)
        - Math.hypot(b.centroid[0] - zoneCentre.x, b.centroid[1] - zoneCentre.z))
      .slice(0, 14);
    const counts = chosen.map(() => 0);
    for (let i = 0; i < 40; i += 1) counts[i % chosen.length] += 1;
    const paneGeo = new THREE.BoxGeometry(2.4, 3.2, 0.12);
    const frameGeo = new THREE.BoxGeometry(2.7, 3.5, 0.08);
    const frameMat = new THREE.MeshStandardMaterial({ color: '#f2ead8', roughness: 0.6 });
    let paneIndex = 0;
    chosen.forEach(({ building, centroid }, buildingIndex) => {
      for (let k = 0; k < counts[buildingIndex]; k += 1) {
        // Snap the pane to the footprint edge itself (spread by arc length
        // around the outline), 0.35 m proud of the facade and facing
        // outward. The old placement floated panes a median 9.3 m off the
        // facade, with 3 of 40 inside footprints. Retry along the outline
        // if a spot lands inside a neighbouring building, has no clear
        // ground 4 m out to shoot from, or crowds another pane.
        let placed = null;
        for (let attempt = 0; attempt < 20 && !placed; attempt += 1) {
          const fraction = (k + 0.5) / counts[buildingIndex] + buildingIndex * 0.037 + attempt * 0.041;
          const edge = polygonEdgePoint(building.poly, fraction);
          let normalX = edge.dz;
          let normalZ = -edge.dx;
          if ((edge.x + normalX - centroid[0]) * normalX
            + (edge.z + normalZ - centroid[1]) * normalZ < 0) {
            normalX = -normalX;
            normalZ = -normalZ;
          }
          const x = edge.x + normalX * 0.35;
          const z = edge.z + normalZ * 0.35;
          if (BUILDINGS.some((other) => pointInPolygon(x, z, other.poly))) continue;
          if (BUILDINGS.some((other) => pointInPolygon(x + normalX * 4, z + normalZ * 4, other.poly))) continue;
          if (this.windowTargets.some((t) => Math.hypot(t.x - x, t.z - z) < 5)) continue;
          placed = { x, z, normalX, normalZ };
        }
        if (!placed) continue;
        const { x, z, normalX, normalZ } = placed;
        // 2.6-5.8 m up, capped below the roofline of low buildings.
        const heightSpan = Math.min(3.2, Math.max(0.8, building.h - 4.2));
        const y = heightAt(x, z) + 2.6 + ((k % 3) / 2) * heightSpan;
        const color = colors[paneIndex % colors.length];
        paneIndex += 1;
        const group = new THREE.Group();
        const frame = new THREE.Mesh(frameGeo, frameMat);
        const pane = new THREE.Mesh(paneGeo, new THREE.MeshPhysicalMaterial({
          color, roughness: 0.12, metalness: 0.1, transparent: true, opacity: 0.82,
          emissive: color, emissiveIntensity: 0.35, side: THREE.DoubleSide,
        }));
        frame.position.z = -0.04; // against the wall
        pane.position.z = 0.03; // proud of the frame, facing outward
        group.add(frame, pane);
        group.position.set(x, y, z);
        group.lookAt(x + normalX, y, z + normalZ);
        this.scene.add(group);
        const target = {
          x, z, y, color, mesh: group, pane, destroyed: false,
          building: building.name, normalX, normalZ,
        };
        pane.userData.windowTarget = target;
        frame.userData.windowTarget = target;
        this.windowTargets.push(target);
      }
    });
  }

  // True when a building footprint blocks the shot segment before the pane.
  // Samples the ray every 0.75 m; the first metres are skipped because the
  // camera sits ~7 m behind the player and may clip a wall behind them.
  windowShotBlocked(origin, hitPoint, hitDistance) {
    const direction = hitPoint.clone().sub(origin).normalize();
    const start = Math.min(8.5, hitDistance * 0.5);
    for (let d = start; d < hitDistance - 0.6; d += 0.75) {
      const x = origin.x + direction.x * d;
      const y = origin.y + direction.y * d;
      const z = origin.z + direction.z * d;
      for (const occluder of this.windowOccluders || []) {
        const [minX, maxX, minZ, maxZ] = occluder.bbox;
        if (x < minX || x > maxX || z < minZ || z > maxZ) continue;
        if (y > occluder.top || y < heightAt(x, z) - 0.5) continue;
        if (pointInPolygon(x, z, occluder.poly)) return true;
      }
    }
    return false;
  }

  shootWindow() {
    if (this.mode !== 'window-panic' || this.completed || !this.running) return false;
    this.scene.updateMatrixWorld(true);
    this.camera.updateMatrixWorld(true);
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(new THREE.Vector2(0, 0), this.camera);
    // 90 m range (was 220 m with no occlusion, so panes could be sniped
    // through whole buildings from across campus).
    raycaster.far = 90;
    const panes = [];
    for (const target of this.windowTargets || []) {
      if (!target.destroyed) panes.push(target.pane, target.mesh.children[0]);
    }
    const hits = raycaster.intersectObjects(panes, false);
    if (!hits.length) {
      this.onToast('Missed — aim the crosshair at a colored window.');
      return false;
    }
    if (this.windowShotBlocked(raycaster.ray.origin, hits[0].point, hits[0].distance)) {
      this.onToast('Blocked — a building is in the way. Get line of sight.');
      return false;
    }
    const target = hits[0].object.userData.windowTarget;
    target.destroyed = true;
    this.scene.remove(target.mesh);
    this.modeScore += 1;
    // Shatter: 14 colored shards with gravity.
    const shardGeo = new THREE.TetrahedronGeometry(0.22);
    const shardMat = new THREE.MeshStandardMaterial({
      color: target.color, roughness: 0.2, transparent: true, opacity: 0.9,
      emissive: target.color, emissiveIntensity: 0.4,
    });
    for (let i = 0; i < 14; i += 1) {
      const mesh = new THREE.Mesh(shardGeo, shardMat);
      mesh.position.set(target.x, target.y, target.z);
      this.scene.add(mesh);
      this.shards.push({
        mesh,
        life: 0.9,
        velocity: new THREE.Vector3((Math.random() - 0.5) * 7, Math.random() * 4.5, (Math.random() - 0.5) * 7),
      });
    }
    this.onToast(`Shattered! ${this.modeScore} / ${this.modeGoal}`);
    this.emitHud(true);
    if (this.modeScore >= this.modeGoal) {
      this.winMode('WINDOWS<br><em>SHATTERED.</em>', `You destroyed ${this.modeScore} colored windows with ${Math.ceil(this.timeRemaining)} seconds to spare.`);
    }
    return true;
  }

  // ---- Multiplayer (room-code WebRTC, position sync) ----
  syncMultiplayer() {
    if (!this.room) return;
    if (this.elapsed - this.lastNetSendAt > 0.1) {
      this.lastNetSendAt = this.elapsed;
      const p = this.playerGroup.position;
      this.room.sendState({
        character: this.character,
        x: p.x, y: p.y, z: p.z,
        rotationY: this.playerGroup.rotation.y,
        moving: this.playerMoving,
        sprinting: this.playerSprinting,
        crouching: this.playerCrouching,
      });
    }
    for (const remote of this.remotePlayers.values()) {
      remote.avatar.group.position.lerp(remote.targetPosition, 0.35);
      remote.avatar.group.rotation.y = remote.targetRotationY;
      remote.avatar.updateAnimation(this.elapsed, remote.moving, remote.sprinting, remote.crouching);
    }
  }

  applyRemoteState(data) {
    if (!data || !data.id || data.id === this.room?.localId) return;
    let remote = this.remotePlayers.get(data.id);
    if (!remote) {
      const avatar = createPlayer(this.scene, data.character || 'heister');
      remote = {
        avatar,
        targetPosition: new THREE.Vector3(data.x, data.y, data.z),
        targetRotationY: data.rotationY || 0,
        moving: false, sprinting: false, crouching: false,
      };
      avatar.group.position.copy(remote.targetPosition);
      this.remotePlayers.set(data.id, remote);
      this.onToast('A friend joined your campus.');
    }
    remote.targetPosition.set(data.x, data.y, data.z);
    remote.targetRotationY = data.rotationY || 0;
    remote.moving = Boolean(data.moving);
    remote.sprinting = Boolean(data.sprinting);
    remote.crouching = Boolean(data.crouching);
  }

  removeRemotePlayer(id) {
    const remote = this.remotePlayers.get(id);
    if (!remote) return;
    this.scene.remove(remote.avatar.group);
    this.remotePlayers.delete(id);
    this.onToast('A friend left the room.');
  }

  completeGame() {
    if (this.completed) return;
    this.completed = true;
    this.gamePhase = 'complete';
    this.running = false;
    this.renderer.setAnimationLoop(null);
    this.onGameComplete({ success: true });
    this.emitHud(true);
  }

  emitHud(force = false) {
    if (!force) this.lastHudAt = this.elapsed;
    else this.lastHudAt = this.elapsed;
    const target = this.modeTarget();
    const distance = Math.round(distance2D(this.playerGroup.position, target));
    const nextPower = this.inventory[0];
    this.onHudUpdate({
      time: this.timeRemaining,
      objective: this.modeObjective().title,
      objectiveDetail: this.modeObjective().detail,
      distance,
      carrying: this.isCarrying,
      radarActive: this.radarRemaining > 0,
      radarNext: Math.max(0, Math.ceil(GAME_CONFIG.radarIntervalSeconds - this.radarClock)),
      radarLeft: Math.ceil(this.radarRemaining),
      stamina: Math.round(this.stamina),
      kisko: nextPower ? nextPower.name : 'NONE',
      kiskoCount: this.inventory.length,
      kiskoCooldown: nextPower && nextPower.readyAt > this.elapsed ? Math.ceil(nextPower.readyAt - this.elapsed) : 0,
      shield: this.playerShield,
      detection: Math.round(this.detection * 100),
      alertState: this.alertState,
      caught: this.caughtCount,
      phase: this.gamePhase,
      crosshair: this.mode === 'window-panic',
      modeScore: this.modeScore,
      modeGoal: this.modeGoal,
    });
  }

  resize() {
    if (!this.renderer || this.disposed) return;
    const width = this.mount.clientWidth || window.innerWidth;
    const height = this.mount.clientHeight || window.innerHeight;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(pixelRatioFor(width, height));
    this.renderer.setSize(width, height);
    this.composer?.setSize(width, height);
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.running = false;
    this.renderer.setAnimationLoop(null);
    window.removeEventListener('resize', this.onResize);
    if (this.onShootPointer) this.renderer.domElement.removeEventListener('pointerdown', this.onShootPointer);
    if (this.onShootKey) window.removeEventListener('keydown', this.onShootKey);
    this.input?.dispose();
    this.scene.traverse((object) => {
      if (object.geometry) object.geometry.dispose();
      if (object.material) {
        const materials = Array.isArray(object.material) ? object.material : [object.material];
        materials.forEach((item) => {
          if (item.map) item.map.dispose();
          item.dispose();
        });
      }
    });
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
