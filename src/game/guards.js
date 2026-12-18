import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

// Campus security guards: patrol routes around the landmarks, flashlight
// vision cones, and a ? / ! alert icon. AI lives in Game.js; this file is
// the model + routes.
export const GUARD_ROUTES = [
  // Every leg of every loop was checked against all 181 building footprints
  // (v0.11.1): the v0.9.0 rectangles crossed buildings on 8 of 9 routes, so
  // those guards walked into a wall and stayed there. Loops now run around
  // their landmark on ground that is actually clear.
  { name: 'James University Center', points: [[64, -182], [194, -182], [194, -52], [64, -52]] },
  { name: 'Academic quad', points: [[296, -152], [420, -152], [420, -58], [296, -58]] },
  { name: 'Best and Forman', points: [[248, -252], [380, -252], [380, -152], [248, -152]] },
  { name: 'Zollner Stadium', points: [[52, -42], [150, -42], [150, 42], [52, 42]] },
  // South leg at z=-444, not -452: (406, -452) is inside a parked-car
  // collider in the Furth lot, so that guard spawned trapped and travelled
  // 0 m in 120 s. All route points are now clear of prop colliders too.
  { name: 'Furth Center', points: [[406, -444], [486, -444], [486, -396], [406, -396]] },
  { name: 'Thunder Ice Arena', points: [[132, -408], [214, -408], [218, -288], [132, -290]] },
  { name: 'Hershey and tennis', points: [[-252, -92], [-128, -92], [-128, -38], [-252, -38]] },
  { name: 'ARC and south fields', points: [[-270, 192], [-70, 192], [-70, 232], [-270, 232]] },
  { name: 'Fabiani and MTI', points: [[-470, -88], [-248, -88], [-248, 20], [-470, 20]] },
];

// envMapIntensity damped like the player characters: at the default 1 the
// room IBL washed the dark uniform and pale skin toward white.
const mat = (color, roughness = 0.8, extra = {}) => new THREE.MeshStandardMaterial({
  color, roughness, envMapIntensity: 0.25, ...extra,
});
const rounded = (w, h, d, r = 0.1) => new RoundedBoxGeometry(w, h, d, 3, Math.min(r, h * 0.45, w * 0.45));

function alertIcon(text, color) {
  const canvas = document.createElement('canvas');
  canvas.width = 128; canvas.height = 128;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = 'rgba(10,18,36,0.82)';
  ctx.beginPath(); ctx.arc(64, 64, 52, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = color; ctx.lineWidth = 7; ctx.stroke();
  ctx.fillStyle = color;
  ctx.font = '700 72px -apple-system, Arial, sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(text, 64, 68);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false }));
  sprite.scale.set(1.15, 1.15, 1);
  sprite.position.y = 2.5;
  sprite.visible = false;
  return sprite;
}

// Soft radial glow for the torch lens (shared texture, per-guard material
// so setAlert can tint it). Additive but small and dim: a lens flare cue,
// not a light source.
let glowTexture = null;
function torchGlow() {
  if (!glowTexture) {
    const canvas = document.createElement('canvas');
    canvas.width = 128; canvas.height = 128;
    const ctx = canvas.getContext('2d');
    const gradient = ctx.createRadialGradient(64, 64, 2, 64, 64, 64);
    gradient.addColorStop(0, 'rgba(255,244,214,0.9)');
    gradient.addColorStop(0.35, 'rgba(255,214,107,0.35)');
    gradient.addColorStop(1, 'rgba(255,214,107,0)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 128, 128);
    glowTexture = new THREE.CanvasTexture(canvas);
    glowTexture.colorSpace = THREE.SRGBColorSpace;
  }
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
    map: glowTexture, transparent: true, opacity: 0.32,
    depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  sprite.scale.set(0.55, 0.55, 1);
  // Torch lens position relative to the guard group (audited headlessly:
  // x +0.36, y 1.05, z -0.65, i.e. raised right hand, ahead of the body).
  sprite.position.set(0.36, 1.05, -0.68);
  sprite.renderOrder = 6;
  return sprite;
}

// "SECURITY" back print, readable when a guard patrols away from camera.
function backPrint() {
  const canvas = document.createElement('canvas');
  canvas.width = 256; canvas.height = 64;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, 256, 64);
  ctx.fillStyle = '#e8e3d8';
  ctx.font = '800 40px -apple-system, Arial, sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText('SECURITY', 128, 34);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const plane = new THREE.Mesh(
    new THREE.PlaneGeometry(0.46, 0.115),
    new THREE.MeshBasicMaterial({ map: texture, transparent: true }),
  );
  plane.position.set(0, 1.3, 0.215); // back face (+Z), between the vest bands
  return plane;
}

// Game.js reuses createGuard for mode NPCs, passing the role as the route
// name. Those used to be pixel-identical security guards (hi-vis, cap,
// flashlight raised behind the back, vision cone hidden by Game.js), so
// "hidden students" looked like patrols. Role routes now dress as varied
// students; the nine named patrol routes keep the security uniform.
const STUDENT_ROLES = new Set(['hider', 'runner', 'traitor', 'opponent']);
const SKIN_TONES = ['#a9714b', '#8b5d43', '#c68863', '#6f4a32', '#e0b58f', '#5d3d28'];
const STUDENT_TOPS = ['#003057', '#b3232a', '#2d6a4f', '#e8e3d8', '#5a4a8a', '#c96a1e', '#31556e', '#7a2a4a'];
const STUDENT_BOTTOMS = ['#2c3e50', '#171b22', '#5d6e5a', '#8a7a5c', '#3a3a44', '#24486d'];
const STUDENT_HAIR = ['#1c1713', '#4a3220', '#8a6134', '#b98445', '#2c2c30', '#6e2a3a'];
const STUDENT_PACKS = ['#23272e', '#7a1f1f', '#1f4a5f', '#3f5a36', '#5a3a6e', '#8a5a1e'];

export function createGuard(scene, route, index) {
  const group = new THREE.Group();
  const [startX, startZ] = route.points[index % route.points.length];
  group.position.set(startX, 0, startZ);

  const student = STUDENT_ROLES.has(route.name);
  // Deterministic per-index variety (no Math.random: spawns stay stable).
  // Salted by route/role name too, so the four student roles don't all
  // spawn the identical palette sequence and patrol guards vary in
  // skin/hair by route.
  const roleSalt = [...String(route.name)].reduce((sum, ch) => sum + ch.charCodeAt(0), 0);
  const pick = (list, salt = 0) => list[Math.abs(index * 7 + (salt + roleSalt) * 11) % list.length];
  const uniform = mat(student ? pick(STUDENT_TOPS) : '#23272e', 0.78);
  const uniformDark = mat(student ? pick(STUDENT_BOTTOMS, 1) : '#171b21', 0.82);
  const accent = mat(student ? pick(STUDENT_TOPS, 2) : '#e8c766', 0.5);
  const skin = mat(pick(SKIN_TONES, 3), 0.65);
  const hair = mat(pick(STUDENT_HAIR, 4), 0.85);
  const hiVis = mat('#d9e021', 0.55, { emissive: '#5a6208', emissiveIntensity: 0.35 });
  const reflective = mat('#d7dde2', 0.35, { emissive: '#8a949c', emissiveIntensity: 0.45 });

  const add = (parent, geometry, material, x = 0, y = 0, z = 0) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    parent.add(mesh);
    return mesh;
  };

  const body = new THREE.Group();
  // Guards stand ~1.98 m (imposing next to the 1.8 m player, not 2.19 m
  // as before); students vary 1.86-1.99 m by index.
  body.scale.setScalar(student ? 0.9 + (index % 4) * 0.02 : 0.94);
  group.add(body);

  const torso = add(body, rounded(0.62, 0.78, 0.4, 0.16), uniform, 0, 1.22, 0);
  torso.name = 'Torso';
  if (student) {
    // Chest stripe + backpack: readable as a student from any angle.
    add(body, rounded(0.44, 0.13, 0.03, 0.015), accent, 0, 1.34, -0.205);
    add(body, rounded(0.42, 0.56, 0.22, 0.08), mat(pick(STUDENT_PACKS, 5), 0.85), 0, 1.24, 0.3);
    add(body, rounded(0.34, 0.2, 0.05, 0.02), accent, 0, 1.08, 0.42);
    for (const side of [-1, 1]) {
      add(body, rounded(0.09, 0.5, 0.03, 0.015), mat(pick(STUDENT_PACKS, 5), 0.85), side * 0.19, 1.28, -0.2);
    }
  } else {
    // Hi-vis vest bands with silver reflective edges, badge, nameplate,
    // chest radio with antenna.
    for (const y of [1.08, 1.38]) add(body, rounded(0.64, 0.09, 0.42, 0.04), hiVis, 0, y, 0);
    for (const y of [1.015, 1.445]) add(body, rounded(0.645, 0.035, 0.425, 0.015), reflective, 0, y, 0);
    add(body, rounded(0.13, 0.13, 0.04, 0.03), accent, -0.17, 1.42, -0.21);
    add(body, rounded(0.17, 0.055, 0.025, 0.01), mat('#e8e3d8', 0.5), 0.16, 1.43, -0.21);
    add(body, rounded(0.1, 0.17, 0.07, 0.02), mat('#101216', 0.6), 0.25, 1.28, -0.2);
    const antenna = add(body, new THREE.CylinderGeometry(0.008, 0.008, 0.24, 6),
      mat('#101216', 0.6), 0.28, 1.47, -0.2);
    antenna.rotation.z = -0.12;
    body.add(backPrint());
    // Earpiece in the left ear with a wire down to the collar.
    add(body, new THREE.SphereGeometry(0.035, 8, 8), mat('#101216', 0.6), -0.24, 1.83, 0);
  }
  if (student && index % 4 === 3) {
    // Headphones resting around the neck.
    const band = add(body, new THREE.TorusGeometry(0.19, 0.028, 8, 20), mat('#23272e', 0.6), 0, 1.56, 0);
    band.rotation.x = Math.PI / 2 - 0.25;
    for (const side of [-1, 1]) {
      add(body, rounded(0.07, 0.11, 0.1, 0.02), mat('#23272e', 0.6), side * 0.17, 1.5, -0.08);
    }
  }
  const belt = add(body, rounded(0.58, 0.14, 0.38, 0.05), uniformDark, 0, 0.8, 0);
  belt.name = 'Belt';
  if (!student) add(body, rounded(0.11, 0.08, 0.03, 0.01), accent, 0, 0.8, -0.2); // buckle
  if (!student) {
    for (const side of [-1, 1]) {
      add(body, rounded(0.14, 0.18, 0.09, 0.03), mat('#101216', 0.7), side * 0.21, 0.7, -0.15);
    }
  }

  // Head in its own group so idle scanning / walk bob can turn it.
  const headGroup = new THREE.Group();
  headGroup.position.y = 1.84;
  body.add(headGroup);
  const head = add(headGroup, new THREE.SphereGeometry(0.23, 20, 14), skin, 0, 0, 0);
  head.scale.y = 1.08;
  for (const side of [-1, 1]) {
    add(headGroup, new THREE.SphereGeometry(0.045, 10, 8), skin, side * 0.225, -0.01, 0);
    add(headGroup, new THREE.SphereGeometry(0.027, 8, 8), mat('#141414', 0.4), side * 0.08, 0.03, -0.21);
    const brow = add(headGroup, rounded(0.07, 0.016, 0.02, 0.008), hair, side * 0.08, 0.095, -0.21);
    brow.rotation.z = side * -0.15;
  }
  add(headGroup, new THREE.SphereGeometry(0.032, 10, 8), skin, 0, -0.03, -0.225);
  if (student && index % 4 === 2) {
    // Glasses.
    for (const side of [-1, 1]) {
      add(headGroup, rounded(0.11, 0.09, 0.015, 0.01), mat('#141414', 0.35), side * 0.085, 0.03, -0.215);
    }
    add(headGroup, rounded(0.06, 0.02, 0.015, 0.005), mat('#141414', 0.35), 0, 0.045, -0.215);
  }
  if (!student) {
    // Security cap with brim, badge and button.
    const cap = add(headGroup,
      new THREE.SphereGeometry(0.25, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.52),
      mat('#171b21', 0.8), 0, 0.07, 0);
    cap.scale.y = 0.85;
    const brim = add(headGroup, rounded(0.34, 0.045, 0.26, 0.02), mat('#171b21', 0.8), 0, 0.045, -0.29);
    brim.rotation.x = -0.08;
    add(headGroup, new THREE.SphereGeometry(0.045, 10, 8), accent, 0, 0.11, -0.235);
    add(headGroup, new THREE.SphereGeometry(0.025, 8, 8), mat('#171b21', 0.8), 0, 0.285, 0);
  } else if (index % 3 === 0) {
    const hairCap = add(headGroup, new THREE.SphereGeometry(0.24, 18, 12), hair, 0, 0.07, 0.025);
    hairCap.scale.set(1, 0.78, 1);
  } else if (index % 3 === 1) {
    const beanie = add(headGroup, new THREE.SphereGeometry(0.245, 18, 12), accent, 0, 0.08, 0);
    beanie.scale.set(1, 0.72, 1);
    add(headGroup, new THREE.CylinderGeometry(0.24, 0.245, 0.07, 18, 1, true), accent, 0, 0.045, 0);
  } else {
    const cap = add(headGroup,
      new THREE.SphereGeometry(0.25, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.52), accent, 0, 0.07, 0);
    cap.scale.y = 0.85;
    // Backwards cap.
    const brim = add(headGroup, rounded(0.32, 0.04, 0.24, 0.02), accent, 0, 0.04, 0.29);
    brim.rotation.x = 0.08;
  }

  // Arms with elbows. Positive rotation.x swings a limb forward (-Z).
  const armPivots = [];
  const elbowPivots = [];
  for (const side of [-1, 1]) {
    const pivot = new THREE.Group();
    pivot.position.set(side * 0.38, 1.5, 0);
    add(pivot, new THREE.CapsuleGeometry(0.1, 0.26, 5, 10), uniform, 0, -0.17, 0);
    if (!student) {
      add(pivot, rounded(0.03, 0.13, 0.15, 0.01), accent, side * 0.105, -0.13, 0);
    }
    const elbow = new THREE.Group();
    elbow.position.y = -0.34;
    pivot.add(elbow);
    add(elbow, new THREE.CapsuleGeometry(0.085, 0.22, 5, 10), student ? skin : uniform, 0, -0.15, 0);
    add(elbow, new THREE.SphereGeometry(0.09, 10, 8), skin, 0, -0.33, 0);
    if (side === 1 && !student) {
      // Flashlight in the raised right hand, pointing forward and slightly
      // down. (Before, the arm pivot sign put the torch behind the guard
      // at z +0.40.) The subgroup counter-rotates the shoulder+elbow
      // pitch so the beam stays level with the vision cone.
      pivot.rotation.x = 0.82;
      elbow.rotation.x = 0.25;
      const torchGroup = new THREE.Group();
      torchGroup.position.set(0, -0.34, -0.03);
      torchGroup.rotation.x = -0.12 - 0.82 - 0.25;
      elbow.add(torchGroup);
      const torch = add(torchGroup, new THREE.CylinderGeometry(0.042, 0.052, 0.24, 12),
        mat('#101216', 0.55), 0, 0, 0);
      torch.rotation.x = Math.PI / 2;
      const rim = add(torchGroup, new THREE.CylinderGeometry(0.056, 0.056, 0.035, 12),
        mat('#2c3138', 0.45), 0, 0, -0.11);
      rim.rotation.x = Math.PI / 2;
      const lens = new THREE.Mesh(
        new THREE.CircleGeometry(0.044, 14),
        new THREE.MeshBasicMaterial({ color: '#fff3cf' }),
      );
      lens.position.z = -0.13;
      lens.rotation.y = Math.PI;
      torchGroup.add(lens);
    } else if (side === 1 && student) {
      // Phone or book in hand, by index.
      if (index % 2 === 0) {
        add(elbow, rounded(0.075, 0.14, 0.018, 0.008), mat('#101216', 0.4), 0, -0.36, -0.05);
      } else {
        add(elbow, rounded(0.17, 0.23, 0.045, 0.015), accent, 0, -0.38, -0.04);
      }
    }
    body.add(pivot);
    armPivots.push(pivot);
    elbowPivots.push(elbow);
  }

  // Legs with knees; boots/sneakers counter-pitch to stay flatter.
  const legPivots = [];
  const kneePivots = [];
  const boots = [];
  for (const side of [-1, 1]) {
    const pivot = new THREE.Group();
    pivot.position.set(side * 0.16, 0.8, 0);
    add(pivot, new THREE.CapsuleGeometry(0.12, 0.26, 5, 10), uniformDark, 0, -0.19, 0);
    const knee = new THREE.Group();
    knee.position.y = -0.38;
    pivot.add(knee);
    add(knee, new THREE.CapsuleGeometry(0.095, 0.24, 5, 10), uniformDark, 0, -0.17, 0);
    const boot = add(knee, rounded(0.19, 0.12, 0.36, 0.05),
      mat(student ? pick(['#e8e6dd', '#b3232a', '#31556e', '#2c2c30'], 6) : '#101216', 0.65), 0, -0.36, -0.05);
    if (student) add(knee, rounded(0.2, 0.04, 0.37, 0.015), accent, 0, -0.4, -0.05);
    body.add(pivot);
    legPivots.push(pivot);
    kneePivots.push(knee);
    boots.push(boot);
  }

  // Flashlight / vision cone (guards only). The old geometry was
  // inverted: rotateX(-PI/2) put the 9.5 m-radius base at the guard and
  // the apex 26 m ahead. rotateX(+PI/2) puts the apex at the torch and
  // the wide end ahead. Two nested cones + a ground pool read as a beam;
  // detection itself (32 m, dot > 0.72) lives in Game.js and is wider
  // than the visible flashlight beam, as it should be.
  const coneMats = [];
  let poolMat = null;
  let glow = null;
  if (!student) {
    const makeCone = (radius, length, opacity) => {
      const geo = new THREE.ConeGeometry(radius, length, 28, 1, true);
      geo.rotateX(Math.PI / 2);
      geo.translate(0, 0, -length / 2);
      const material = new THREE.MeshBasicMaterial({
        color: '#ffd66b', transparent: true, opacity,
        depthWrite: false, side: THREE.DoubleSide,
      });
      coneMats.push({ material, opacity });
      const cone = new THREE.Mesh(geo, material);
      // Apex at the torch lens (audited rel. guard: x +0.36, y 1.05,
      // z -0.65), not the chest centre where it used to start, visibly
      // detached from the raised torch. Axis stays parallel to heading.
      cone.position.set(0.34, 1.06, -0.58);
      cone.rotation.x = -0.035; // beam centre meets the ground ~25 m out
      cone.renderOrder = 5;
      // Rim ring at the wide end so the beam edge reads against snow/grass.
      const rimPoints = [];
      for (let i = 0; i <= 40; i += 1) {
        const a = (i / 40) * Math.PI * 2;
        rimPoints.push(new THREE.Vector3(Math.cos(a) * radius, Math.sin(a) * radius, -length));
      }
      const rimMaterial = new THREE.LineBasicMaterial({
        color: '#ffd66b', transparent: true, opacity: opacity * 2.2, depthWrite: false,
      });
      coneMats.push({ material: rimMaterial, opacity: opacity * 2.2 });
      const rim = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(rimPoints), rimMaterial,
      );
      rim.renderOrder = 5;
      cone.add(rim);
      group.add(cone);
      return cone;
    };
    makeCone(10, 26, 0.05);
    makeCone(6.5, 24, 0.11);
    poolMat = new THREE.MeshBasicMaterial({
      color: '#ffd66b', transparent: true, opacity: 0.07, depthWrite: false,
    });
    const poolGeo = new THREE.CircleGeometry(1, 28);
    poolGeo.rotateX(-Math.PI / 2);
    const pool = new THREE.Mesh(poolGeo, poolMat);
    pool.scale.set(5.5, 1, 11);
    pool.position.set(0.34, 0.05, -12);
    pool.renderOrder = 4;
    group.add(pool);
    glow = torchGlow();
    group.add(glow);
  }

  const question = alertIcon('?', '#ffd66b');
  const bang = alertIcon('!', '#ff5a4e');
  group.add(question, bang);
  scene.add(group);

  let phase = index * 1.7;
  let clock = index * 2.3;
  let blend = 0; // 0 idle .. 1 locomotion, smoothed so stops don't snap
  let speedSmooth = 0;
  let alertMul = 1; // cone opacity multiplier from setAlert, applied in animate
  return {
    group,
    route,
    waypoint: (index + 1) % route.points.length,
    state: 'patrol', // patrol | suspicious | chase | search | return
    nav: null, // A* path-following state, managed by Game.js steerActor()
    detection: 0,
    lastSeen: null,
    searchUntil: 0,
    pauseUntil: 0,
    heading: 0,
    setAlert(level) {
      question.visible = level === 'suspicious';
      bang.visible = level === 'chase';
      const color = level === 'chase' ? '#ff5a4e' : level === 'suspicious' ? '#ff9f43' : '#ffd66b';
      alertMul = level === 'chase' ? 1.7 : level === 'suspicious' ? 1.25 : 1;
      for (const { material } of coneMats) material.color.set(color);
      if (poolMat) {
        poolMat.color.set(color);
        poolMat.opacity = level === 'chase' ? 0.12 : 0.07;
      }
      if (glow) glow.material.color.set(color);
    },
    animate(delta, speed) {
      clock += delta;
      // Smooth speed/blend: the old code snapped legs to zero the frame
      // speed dropped under 0.1 and jumped cadence with every speed change.
      speedSmooth += (speed - speedSmooth) * Math.min(1, delta * 5);
      blend += ((speed > 0.1 ? 1 : 0) - blend) * Math.min(1, delta * 6);
      // Cadence + stride matched to ground speed: implied foot speed is
      // ~0.82 m stride x phaseRate/PI at patrol (2.6 m/s) and ~1.02 m at
      // chase (6.0 m/s), vs ~40-50% foot slide with the old 2.2+1.6*speed.
      phase += delta * (1.9 + 2.3 * speedSmooth);
      const amp = (0.42 + Math.min(0.3, speedSmooth * 0.045)) * blend;
      const swing = Math.sin(phase) * amp;
      const kneeBend = 0.55 * blend * (0.6 + speedSmooth * 0.07);
      legPivots[0].rotation.x = swing;
      legPivots[1].rotation.x = -swing;
      kneePivots[0].rotation.x = -kneeBend * (0.5 + 0.5 * Math.cos(phase));
      kneePivots[1].rotation.x = -kneeBend * (0.5 - 0.5 * Math.cos(phase));
      boots[0].rotation.x = -(legPivots[0].rotation.x + kneePivots[0].rotation.x) * 0.55;
      boots[1].rotation.x = -(legPivots[1].rotation.x + kneePivots[1].rotation.x) * 0.55;
      armPivots[0].rotation.x = -swing * 0.75;
      elbowPivots[0].rotation.x = 0.18 + 0.3 * blend + Math.sin(phase) * 0.12 * blend;
      if (student) {
        armPivots[1].rotation.x = swing * 0.75;
        elbowPivots[1].rotation.x = 0.18 + 0.3 * blend - Math.sin(phase) * 0.12 * blend;
      } else {
        // Torch arm stays raised, with a small bob while moving.
        armPivots[1].rotation.x = 0.82 + Math.sin(phase * 2) * 0.03 * blend;
        elbowPivots[1].rotation.x = 0.25;
      }
      // +0.012 base lift: boots dipped 2 cm under the floor at patrol
      // speed (audited cycle minY -0.020); now they skim it.
      body.position.y = 0.012 + Math.abs(Math.sin(phase)) * 0.04 * blend
        + Math.sin(clock * 1.8) * 0.008 * (1 - blend);
      body.position.x = Math.sin(clock * 0.5 + index) * 0.012 * (1 - blend);
      body.rotation.y = Math.sin(phase) * 0.07 * blend;
      body.rotation.z = Math.sin(phase) * 0.025 * blend
        + Math.sin(clock * 0.5 + index) * 0.015 * (1 - blend);
      // Forward lean as speed builds toward chase (negative rotation.x
      // tips the top toward -Z, the facing direction). The cone is a
      // group child, not a body child, so the beam stays level.
      const lean = Math.min(1, Math.max(0, (speedSmooth - 2.4) / 3.6)) * 0.11 * blend;
      body.rotation.x = -lean;
      const breath = 1 + Math.sin(clock * 1.8) * 0.015 * (1 - blend);
      torso.scale.set(breath, 1, breath);
      // Idle head scan (guards watch wider than students) + breathing.
      // At chase speed the scan stops and the head locks forward.
      const scan = (1 - blend) + blend * Math.max(0, 1 - speedSmooth / 4);
      headGroup.rotation.y = Math.sin(clock * (student ? 0.4 : 0.55) + index)
        * (student ? 0.14 : 0.3) * scan
        + Math.sin(phase) * 0.04 * blend;
      headGroup.rotation.x = 0.04 * blend + lean * 0.55
        + Math.sin(clock * 1.8) * 0.02 * (1 - blend);
      // Subtle torch flicker; alert multiplier comes from setAlert.
      if (coneMats.length) {
        const flicker = 0.95 + 0.05 * Math.sin(clock * 11 + index * 2.7);
        for (const { material, opacity } of coneMats) {
          material.opacity = opacity * alertMul * flicker;
        }
        if (glow) glow.material.opacity = 0.32 * flicker * (alertMul > 1 ? 1.25 : 1);
      }
    },
  };
}
