// Live 3D character stage for the main menu (v0.29.0).
//
// Reuses the real in-game player (createPlayer): the pack character shows
// instantly and the six humans swap to their Mixamo model when it loads,
// exactly as in-game. The model idles on a glass pedestal, slowly turns,
// and can be dragged to spin (with inertia). Rendering pauses while the
// menu is hidden or the tab is in the background, so it costs nothing
// during gameplay. If WebGL is unavailable the caller keeps its stylised
// fallback card visible instead.
import * as THREE from 'three';
import { createPlayer } from '../game/player.js';

export function createMenuPreview(canvas, menuElement) {
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
  } catch {
    return null; // no WebGL: fallback card stays visible
  }
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 30);
  camera.position.set(0, 1.42, 4.35);
  camera.lookAt(0, 0.92, 0);

  scene.add(new THREE.HemisphereLight(0xdfeef5, 0x2a3a55, 1.25));
  const key = new THREE.DirectionalLight(0xfff2df, 2.6);
  key.position.set(2.4, 4.2, 3.2);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.camera.left = -1.6; key.shadow.camera.right = 1.6;
  key.shadow.camera.top = 2.6; key.shadow.camera.bottom = -0.4;
  key.shadow.camera.far = 14;
  key.shadow.bias = -0.0004;
  scene.add(key);
  const rim = new THREE.DirectionalLight(0x7bbbd0, 1.1);
  rim.position.set(-3, 2.2, -2.6);
  scene.add(rim);

  // Glass pedestal: soft disc + accent ring that takes the character colour.
  const disc = new THREE.Mesh(
    new THREE.CircleGeometry(0.92, 48),
    new THREE.MeshStandardMaterial({
      color: 0x16294d, roughness: 0.35, metalness: 0.1,
      transparent: true, opacity: 0.55,
    }),
  );
  disc.rotation.x = -Math.PI / 2;
  disc.position.y = 0.001;
  disc.receiveShadow = true;
  scene.add(disc);
  const ringMaterial = new THREE.MeshStandardMaterial({
    color: 0xe8c766, roughness: 0.3, metalness: 0.35,
    emissive: 0xe8c766, emissiveIntensity: 0.22,
  });
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.92, 0.022, 12, 72), ringMaterial);
  ring.rotation.x = Math.PI / 2;
  ring.position.y = 0.012;
  scene.add(ring);

  const turntable = new THREE.Group();
  scene.add(turntable);

  let player = null;
  let currentId = null;
  let angle = Math.PI; // models face -Z; PI turns them to the camera
  let velocity = 0.35; // gentle idle spin (rad/s), drag adds inertia
  let dragging = false;
  let lastPointerX = 0;
  let startTime = performance.now() / 1000;
  let lastFrame = startTime;

  function setCharacter(characterId, accent) {
    if (accent) {
      ringMaterial.color.set(accent);
      ringMaterial.emissive.set(accent);
    }
    if (characterId === currentId && player) return;
    currentId = characterId;
    if (player) {
      turntable.remove(player.group);
      // Do not dispose geometries/materials: human models share cached
      // geometry with the in-game player, disposing would break it.
      player = null;
    }
    player = createPlayer(scene, characterId);
    scene.remove(player.group); // createPlayer adds to scene; stage owns it
    player.group.position.set(0, 0, 0);
    player.group.rotation.y = 0;
    turntable.add(player.group);
    // A little flourish on switch: spin up, then settle to idle speed.
    velocity = 2.6;
  }

  canvas.style.touchAction = 'pan-y'; // vertical page scroll still works
  canvas.addEventListener('pointerdown', (event) => {
    dragging = true;
    lastPointerX = event.clientX;
    canvas.setPointerCapture?.(event.pointerId);
  });
  canvas.addEventListener('pointermove', (event) => {
    if (!dragging) return;
    const dx = event.clientX - lastPointerX;
    lastPointerX = event.clientX;
    angle += dx * 0.012;
    velocity = dx * 0.55;
  });
  const endDrag = () => { dragging = false; };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);

  function resize() {
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (!width || !height) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (canvas.width !== Math.round(width * dpr)
      || canvas.height !== Math.round(height * dpr)) {
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    }
  }

  let raf = 0;
  function frame() {
    raf = requestAnimationFrame(frame);
    // Pause completely in-game / hidden tab: no GPU or CPU cost.
    if (menuElement.classList.contains('hidden') || document.hidden) {
      lastFrame = performance.now() / 1000;
      return;
    }
    resize();
    const now = performance.now() / 1000;
    const delta = Math.min(0.05, Math.max(0, now - lastFrame));
    lastFrame = now;
    if (!dragging) {
      // Ease spin velocity back to the gentle idle turn.
      velocity += (0.35 - velocity) * Math.min(1, delta * 1.6);
      angle += velocity * delta;
    }
    turntable.rotation.y = angle;
    ring.rotation.z += delta * 0.25;
    player?.updateAnimation(now - startTime, false, false, false);
    renderer.render(scene, camera);
  }
  raf = requestAnimationFrame(frame);

  return {
    setCharacter,
    dispose() {
      cancelAnimationFrame(raf);
      renderer.dispose();
    },
  };
}
