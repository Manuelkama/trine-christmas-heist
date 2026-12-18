import * as THREE from 'three';

/**
 * TRINE: THE CHRISTMAS HEIST — playable character roster
 * Procedural, articulated Three.js characters; no external models or textures.
 * All characters use the same nominal 1.95-unit height, face local -Z,
 * expose { group, update(dt, movement), setState(state), dispose() } and
 * keep gameplay collision/movement outside the visual model.
 */

const HEIGHT = 1.95;
const STATES = new Set(['idle', 'walk', 'run', 'jump', 'crouch']);
const CHARACTER_IDS = ['heister', 'storm', 'baller', 'frat-guy', 'demon-girl', 'calm-dude', 'the-star', 'skeleton'];

/**
 * Migration fallback for a stale saved/remote selection of the removed
 * roster entry: resolve it to the Heister instead of failing to load.
 * Every other id passes through unchanged (unknown ids still throw in
 * createCharacter, so typos are not silently masked).
 */
export function normalizeCharacterId(id) {
  return id === 'blondie' ? 'heister' : id;
}

export const CHARACTER_INFO = [
  { id: 'heister', name: 'The Heister', subtitle: 'Original', tagline: 'Quiet moves. Big plans.', accent: '#8d939b' },
  { id: 'storm', name: 'Storm', subtitle: 'Trine mascot', tagline: 'Roar. Go Thunder!', accent: '#003057' },
  { id: 'baller', name: 'The Baller', subtitle: 'Basketball player', tagline: 'Own the court.', accent: '#e66d26' },
  { id: 'frat-guy', name: 'Frat Guy', subtitle: 'Party legend', tagline: 'Always knows the host.', accent: '#d8a64d' },
  { id: 'demon-girl', name: 'Demon Girl', subtitle: 'Frat party demon', tagline: 'A little chaos never hurt.', accent: '#d34d68' },
  { id: 'calm-dude', name: 'Calm Dude', subtitle: 'Unbothered', tagline: 'No rush. No worries.', accent: '#65a9a0' },
  { id: 'the-star', name: 'The Star', subtitle: 'Campus icon', tagline: 'Main-character energy.', accent: '#d9b65c' },
  { id: 'skeleton', name: 'Skeleton', subtitle: 'Spooky season', tagline: 'Dead serious about fun.', accent: '#c8cbd0' },
];

function material(color, roughness = 0.82, metalness = 0) {
  // envMapIntensity damped from the default 1: under the room IBL the pale
  // parts (Storm fur, Skeleton bone, white sneakers) blew out to flat white
  // and the saturated outfit colours washed toward grey.
  return new THREE.MeshStandardMaterial({ color, roughness, metalness, envMapIntensity: 0.35 });
}
function makeMaterials(palette) {
  const out = {};
  for (const [key, value] of Object.entries(palette)) {
    out[key] = value?.isMaterial ? value : material(value.color ?? value, value.roughness ?? 0.82, value.metalness ?? 0);
  }
  return out;
}
function addMesh(parent, geometry, mat, name, position = [0, 0, 0], scale = [1, 1, 1]) {
  const obj = new THREE.Mesh(geometry, mat);
  obj.name = name;
  obj.position.set(...position);
  obj.scale.set(...scale);
  obj.castShadow = true;
  obj.receiveShadow = true;
  parent.add(obj);
  return obj;
}
function box(parent, size, mat, name, position, rotation = [0, 0, 0]) {
  const obj = addMesh(parent, new THREE.BoxGeometry(...size), mat, name, position);
  obj.rotation.set(...rotation);
  return obj;
}
function sphere(parent, radius, mat, name, position, scale = [1, 1, 1], segments = 16) {
  return addMesh(parent, new THREE.SphereGeometry(radius, segments, Math.max(8, Math.floor(segments * 0.7))), mat, name, position, scale);
}
function capsule(parent, radius, length, mat, name, position = [0, 0, 0], scale = [1, 1, 1]) {
  return addMesh(parent, new THREE.CapsuleGeometry(radius, Math.max(0.01, length), 4, 8), mat, name, position, scale);
}
function cylinder(parent, rTop, rBottom, height, mat, name, position, rotation = [0, 0, 0], radial = 12) {
  const obj = addMesh(parent, new THREE.CylinderGeometry(rTop, rBottom, height, radial), mat, name, position);
  obj.rotation.set(...rotation);
  return obj;
}
function tube(parent, points, radius, mat, name, segments = 16) {
  const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)));
  return addMesh(parent, new THREE.TubeGeometry(curve, segments, radius, 6, false), mat, name);
}
function textPlane(parent, text, color, background, name, position, size = [0.25, 0.16]) {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 256; canvas.height = 128;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, 256, 128);
  if (background) { ctx.fillStyle = background; ctx.fillRect(0, 0, 256, 128); }
  ctx.fillStyle = color;
  ctx.font = '900 76px Arial, sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(String(text), 128, 66, 236);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const m = new THREE.MeshBasicMaterial({ map: tex, transparent: true, side: THREE.DoubleSide });
  const plane = addMesh(parent, new THREE.PlaneGeometry(...size), m, name, position);
  plane.rotation.y = Math.PI; // Text faces the character's local -Z front.
  plane.userData.canvasTexture = tex;
  return plane;
}
function addStar(parent, mat, name, position, radius = 0.075) {
  const shape = new THREE.Shape();
  for (let i = 0; i < 10; i++) {
    const a = Math.PI / 2 + i * Math.PI / 5;
    const r = i % 2 === 0 ? radius : radius * 0.43;
    const x = Math.cos(a) * r, y = Math.sin(a) * r;
    if (!i) shape.moveTo(x, y); else shape.lineTo(x, y);
  }
  shape.closePath();
  const geom = new THREE.ShapeGeometry(shape);
  const star = addMesh(parent, geom, mat, name, position);
  star.rotation.y = Math.PI;
  return star;
}
function limb(parent, upperLength, lowerLength, width, mat, name, options = {}) {
  const pivot = new THREE.Group(); pivot.name = `${name}Pivot`; parent.add(pivot);
  const upper = capsule(pivot, width * 0.5, upperLength - width, mat, `${name}Upper`, [0, -upperLength / 2, 0], options.upperScale ?? [1, 1, 1]);
  const joint = new THREE.Group(); joint.name = `${name}Joint`; joint.position.y = -upperLength; pivot.add(joint);
  const lower = capsule(joint, width * 0.43, lowerLength - width * 0.82, mat, `${name}Lower`, [0, -lowerLength / 2, 0], options.lowerScale ?? [1, 1, 1]);
  const hand = sphere(joint, options.handRadius ?? 0.075, options.handMaterial ?? mat, `${name}Hand`, [0, -lowerLength + 0.015, 0], options.handScale ?? [1, 1, 1]);
  return { pivot, joint, upper, lower, hand, upperLength, lowerLength };
}
function clearGeneratedMeshes(group) {
  group.traverse((object) => { if (object.isMesh && object.geometry) object.geometry.dispose(); });
  group.clear();
}
function addFace(head, mats, style = {}) {
  const eye = style.eye ?? mats.eye ?? mats.dark;
  const pupil = mats.pupil ?? mats.dark;
  for (const x of [-0.052, 0.052]) {
    sphere(head, 0.018, mats.white ?? eye, 'EyeWhite', [x, 0.035, -0.125], [1.15, 0.86, 0.55], 12);
    sphere(head, 0.0105, pupil, 'Pupil', [x, 0.034, -0.141], [1, 1, 0.5], 12);
    box(head, [0.046, 0.012, 0.014], mats.dark ?? eye, 'Eyebrow', [x, 0.075, -0.121], [0, 0, x < 0 ? 0.16 : -0.16]);
  }
  sphere(head, 0.018, mats.skin ?? mats.fur ?? mats.white, 'Nose', [0, -0.012, -0.137], [0.75, 0.7, 0.55], 10);
  tube(head, [[-0.025, -0.055, -0.132], [0, -0.063, -0.142], [0.025, -0.055, -0.132]], 0.0045, mats.dark ?? eye, 'MouthSmile', 8);
}
function addHoodie(torso, mats, name = 'Hoodie') {
  sphere(torso, 0.22, mats.dark, `${name}Hood`, [0, 0.44, 0.09], [1.07, 0.96, 0.72]);
  box(torso, [0.38, 0.22, 0.035], mats.dark, `${name}Pocket`, [0, 0.02, -0.232]);
  for (const x of [-0.052, 0.052]) cylinder(torso, 0.004, 0.004, 0.16, mats.trim, `${name}Drawstring`, [x, 0.16, -0.247], [0.05, 0, x * 0.4], 6);
}
function addShoes(leg, mats, side, style = 'sneaker') {
  const foot = new THREE.Group(); foot.name = `${side}Foot`; foot.position.set(0, -0.395, -0.045); leg.joint.add(foot);
  if (style === 'boot') {
    box(foot, [0.19, 0.19, 0.31], mats.shoe, `${side}BootUpper`, [0, 0.025, -0.018]);
    box(foot, [0.2, 0.05, 0.34], mats.sole, `${side}BootSole`, [0, -0.07, -0.025]);
    box(foot, [0.14, 0.025, 0.12], mats.trim, `${side}BootTongue`, [0, 0.125, -0.095]);
  } else {
    box(foot, [0.19, 0.105, 0.33], mats.shoe, `${side}SneakerUpper`, [0, 0.02, -0.035]);
    box(foot, [0.198, 0.042, 0.35], mats.sole, `${side}SneakerSole`, [0, -0.04, -0.035]);
    box(foot, [0.11, 0.018, 0.13], mats.trim, `${side}SneakerLaces`, [0, 0.078, -0.09]);
    box(foot, [0.195, 0.025, 0.05], mats.trim, `${side}ToeAccent`, [0, 0.015, -0.19]);
  }
}

function createBaseRig(id, mats, options = {}) {
  const root = new THREE.Group(); root.name = `${id}-character`;
  const rig = new THREE.Group(); rig.name = 'CharacterRig'; root.add(rig);
  const hips = new THREE.Group(); hips.name = 'Hips'; hips.position.y = 0.94; rig.add(hips);
  const torso = new THREE.Group(); torso.name = 'Torso'; torso.position.y = 1.12; rig.add(torso);
  const torsoMat = mats.top;
  capsule(torso, 0.27, 0.3, torsoMat, 'TorsoBody', [0, 0.18, 0], options.torsoScale ?? [1.18, 1.12, 0.88]);
  sphere(hips, 0.22, mats.bottom, 'Pelvis', [0, -0.015, 0], [1.1, 0.64, 0.75]);

  const legs = {
    left: limb(hips, 0.44, 0.38, 0.25, mats.bottom, 'LeftLeg', { handMaterial: mats.skin }),
    right: limb(hips, 0.44, 0.38, 0.25, mats.bottom, 'RightLeg', { handMaterial: mats.skin }),
  };
  legs.left.pivot.position.x = -0.14; legs.right.pivot.position.x = 0.14;
  addShoes(legs.left, mats, 'Left', options.shoes);
  addShoes(legs.right, mats, 'Right', options.shoes);

  const arms = {
    left: limb(torso, 0.36, 0.31, 0.21, mats.top, 'LeftArm', { handMaterial: mats.skin }),
    right: limb(torso, 0.36, 0.31, 0.21, mats.top, 'RightArm', { handMaterial: mats.skin }),
  };
  arms.left.pivot.position.set(-0.35, 0.35, 0); arms.right.pivot.position.set(0.35, 0.35, 0);
  arms.left.pivot.rotation.z = 0.2; arms.right.pivot.rotation.z = -0.2;
  const neck = cylinder(rig, 0.075, 0.09, 0.13, mats.skin ?? mats.fur ?? mats.bone, 'Neck', [0, 1.53, 0]);
  const head = new THREE.Group(); head.name = 'Head'; head.position.set(0, 1.7, 0); rig.add(head);
  sphere(head, 0.16, mats.skin ?? mats.fur ?? mats.bone, 'HeadShape', [0, 0, 0], options.headScale ?? [0.94, 1.12, 0.94], 24);
  addFace(head, mats);
  return { root, rig, hips, torso, head, neck, legs, arms };
}

function buildHeister() {
  const mats = makeMaterials({ skin: 0x75452f, top: 0x11151b, bottom: 0x252a32, dark: 0x080b0f, trim: 0x7c858f, shoe: 0xe7eaec, sole: 0x20242a, eye: 0xe4e8e9, white: 0xe4e8e9, pupil: 0x101317 });
  const b = createBaseRig('heister', mats);
  addHoodie(b.torso, mats);
  // Face-covering balaclava with readable eye window.
  sphere(b.head, 0.15, mats.dark, 'BlackBalaclava', [0, -0.035, -0.018], [0.98, 0.82, 0.96]);
  box(b.head, [0.19, 0.052, 0.025], mats.skin, 'EyeWindow', [0, 0.05, -0.139]);
  for (const x of [-0.052, 0.052]) {
    sphere(b.head, 0.017, mats.white, 'MaskedEye', [x, 0.05, -0.151], [1.2, 0.72, 0.5]);
    sphere(b.head, 0.008, mats.pupil, 'MaskedPupil', [x, 0.05, -0.16], [1, 1, 0.4]);
  }
  box(b.torso, [0.37, 0.20, 0.035], mats.dark, 'KangarooPocket', [0, 0.025, -0.224]);
  for (const x of [-0.14, 0.14]) {
    box(b.legs[x < 0 ? 'left' : 'right'].pivot, [0.14, 0.17, 0.035], mats.dark, 'CargoPocket', [0, -0.24, -0.105]);
  }
  const strap = box(b.torso, [0.055, 0.62, 0.04], mats.dark, 'CrossBodyStrap', [0.18, 0.19, -0.226], [0, 0, -0.43]);
  box(b.torso, [0.14, 0.14, 0.075], mats.bottom, 'UtilityPouch', [-0.21, -0.06, -0.23]);
  return { ...b, mats, height: HEIGHT };
}

function buildStorm() {
  // Storm is Trine University's white tiger mascot; navy + white + taupe uniform.
  const mats = makeMaterials({ fur: 0xf2f1eb, skin: 0xf2f1eb, top: 0x003057, bottom: 0x003057, dark: 0x20252c, trim: 0xc5b783, shoe: 0xffffff, sole: 0x14283a, eye: 0x17202a, white: 0xffffff, pupil: 0x111820, muzzle: 0xffffff, stripe: 0x252a30, tongue: 0xa84852 });
  const b = createBaseRig('storm', mats, { headScale: [1.35, 1.15, 1.15], torsoScale: [1.18, 1.18, 0.9] });
  // Tiger mascot head, ears, cheek ruffs, muzzle and stripes.
  clearGeneratedMeshes(b.head);
  sphere(b.head, 0.21, mats.fur, 'TigerHead', [0, 0.02, 0], [1.25, 1.05, 0.95], 28);
  for (const x of [-0.145, 0.145]) {
    sphere(b.head, 0.072, mats.fur, 'TigerEar', [x, 0.145, 0.002], [0.78, 1.05, 0.58]);
    sphere(b.head, 0.037, mats.tongue, 'EarInner', [x, 0.15, -0.035], [0.7, 0.82, 0.4]);
    sphere(b.head, 0.083, mats.fur, 'CheekRuff', [x * 1.08, -0.055, -0.035], [0.7, 0.9, 0.85]);
    tube(b.head, [[x * 0.72, 0.115, -0.12], [x * 0.82, 0.07, -0.15], [x * 0.9, 0.015, -0.14]], 0.012, mats.stripe, 'ForeheadStripe', 8);
    tube(b.head, [[x * 1.02, -0.005, -0.095], [x * 0.9, -0.055, -0.13], [x * 0.84, -0.11, -0.11]], 0.013, mats.stripe, 'CheekStripe', 8);
    sphere(b.head, 0.022, mats.white, 'TigerEye', [x * 0.55, 0.045, -0.15], [1.15, 0.9, 0.6]);
    sphere(b.head, 0.012, mats.eye, 'TigerPupil', [x * 0.55, 0.045, -0.164], [1, 1, 0.55]);
  }
  sphere(b.head, 0.11, mats.muzzle, 'Muzzle', [0, -0.075, -0.13], [1.18, 0.67, 0.7]);
  sphere(b.head, 0.027, mats.dark, 'TigerNose', [0, -0.025, -0.192], [1.1, 0.8, 0.6]);
  tube(b.head, [[0, -0.05, -0.19], [0, -0.095, -0.196], [-0.035, -0.11, -0.182]], 0.006, mats.dark, 'TigerMouthLeft', 8);
  tube(b.head, [[0, -0.095, -0.196], [0.035, -0.11, -0.182]], 0.006, mats.dark, 'TigerMouthRight', 8);
  // Athletic jersey, arm bands, jersey lettering and shorts.
  box(b.torso, [0.43, 0.56, 0.045], mats.top, 'StormJerseyFront', [0, 0.17, -0.215]);
  box(b.torso, [0.46, 0.035, 0.025], mats.trim, 'JerseyHem', [0, -0.105, -0.241]);
  box(b.torso, [0.11, 0.09, 0.025], mats.trim, 'JerseyCollar', [0, 0.435, -0.221]);
  textPlane(b.torso, 'TRINE', '#ffffff', null, 'JerseyTRINE', [0, 0.25, -0.247], [0.30, 0.105]);
  textPlane(b.torso, '00', '#c5b783', null, 'JerseyNumber', [0, 0.095, -0.249], [0.19, 0.10]);
  for (const arm of [b.arms.left, b.arms.right]) cylinder(arm.pivot, 0.092, 0.092, 0.04, mats.trim, 'JerseyArmStripe', [0, -0.08, 0]);
  // White furry legs remain visible below the navy athletic shorts.
  for (const leg of [b.legs.left, b.legs.right]) {
    leg.upper.material = mats.fur;
    leg.lower.material = mats.fur;
  }
  box(b.legs.left.pivot, [0.27, 0.34, 0.28], mats.top, 'LeftShortsPanel', [0, -0.13, 0]);
  box(b.legs.right.pivot, [0.27, 0.34, 0.28], mats.top, 'RightShortsPanel', [0, -0.13, 0]);
  // Tiger forearm bands and mascot paws.
  for (const arm of [b.arms.left, b.arms.right]) {
    arm.lower.material = mats.fur;
    arm.hand.material = mats.fur;
    arm.hand.scale.set(1.5, 1.3, 1.5);
    tube(arm.pivot, [[-0.055, -0.23, -0.045], [0, -0.25, -0.05], [0.055, -0.23, -0.045]], 0.008, mats.stripe, 'PawStripe', 8);
  }
  // Striped tail curving up behind (Storm had none; from behind the mascot
  // read as a person in a navy kit). Grouped at the hip so the animation
  // can wag it; points are relative to the group origin.
  const tail = new THREE.Group(); tail.name = 'TigerTail'; tail.position.set(0, 0.98, 0.16); b.rig.add(tail);
  tube(tail, [[0, 0, 0], [0.04, -0.14, 0.24], [0.13, -0.08, 0.44], [0.16, 0.14, 0.52]], 0.042, mats.fur, 'TailTube', 16);
  for (const [x, y, z] of [[0.03, -0.11, 0.19], [0.09, -0.10, 0.36], [0.15, 0.04, 0.50]]) {
    sphere(tail, 0.046, mats.stripe, 'TailStripe', [x, y, z], [1, 0.55, 1]);
  }
  sphere(tail, 0.05, mats.stripe, 'TailTip', [0.16, 0.17, 0.52]);
  return { ...b, mats, height: HEIGHT, props: { tail } };
}

function buildBaller() {
  const mats = makeMaterials({ skin: 0x75452f, top: 0x193c68, bottom: 0x171b22, dark: 0x0c1728, trim: 0xf07a32, shoe: 0xf4f4f2, sole: 0x20242a, eye: 0x161b22, white: 0xffffff, pupil: 0x111111 });
  const b = createBaseRig('baller', mats, { torsoScale: [1.13, 1.12, 0.85] });
  // Sleeveless basketball jersey, contrasting piping and number.
  box(b.torso, [0.43, 0.54, 0.045], mats.top, 'BasketballJersey', [0, 0.16, -0.219]);
  box(b.torso, [0.05, 0.55, 0.025], mats.trim, 'JerseySideStripeL', [-0.205, 0.16, -0.239]);
  box(b.torso, [0.05, 0.55, 0.025], mats.trim, 'JerseySideStripeR', [0.205, 0.16, -0.239]);
  textPlane(b.torso, '23', '#ffffff', null, 'JerseyNumber', [0, 0.16, -0.25], [0.24, 0.20]);
  box(b.torso, [0.33, 0.045, 0.025], mats.trim, 'JerseyHem', [0, -0.11, -0.24]);
  for (const arm of [b.arms.left, b.arms.right]) {
    capsule(arm.pivot, 0.085, 0.17, mats.skin, 'BareUpperArm', [0, -0.10, 0]);
    box(arm.pivot, [0.19, 0.035, 0.19], mats.trim, 'WristBand', [0, -0.33, 0]);
  }
  // Headband and sweatband detail.
  box(b.head, [0.275, 0.045, 0.255], mats.trim, 'Headband', [0, 0.105, -0.005]);
  const ball = new THREE.Group(); ball.name = 'BasketballProp'; ball.position.set(0.30, 0.70, -0.10); b.rig.add(ball);
  sphere(ball, 0.14, mats.trim, 'Basketball', [0, 0, 0], [1, 1, 1], 20);
  const seam = material(0x2b211b, 0.95);
  tube(ball, [[-0.14, 0, 0], [-0.08, 0.08, -0.08], [0, 0.10, -0.1], [0.08, 0.08, -0.08], [0.14, 0, 0]], 0.006, seam, 'BallSeamA', 14);
  tube(ball, [[0, -0.14, 0], [0.04, -0.07, -0.12], [0.04, 0.07, -0.12], [0, 0.14, 0]], 0.006, seam, 'BallSeamB', 12);
  return { ...b, mats, height: HEIGHT, props: { ball } };
}

function buildFratGuy() {
  const mats = makeMaterials({ skin: 0xe0b58f, top: 0x24486d, bottom: 0xb7a27f, dark: 0x17263a, trim: 0xd6bd83, shoe: 0xf4f1e8, sole: 0x34343a, eye: 0x252b32, white: 0xffffff, pupil: 0x111111, hair: 0xb98445 });
  const b = createBaseRig('frat-guy', mats);
  // Varsity jacket with cream sleeves and striped ribbing.
  box(b.torso, [0.44, 0.58, 0.06], mats.top, 'VarsityJacket', [0, 0.17, -0.205]);
  box(b.torso, [0.025, 0.57, 0.025], mats.trim, 'VarsityButtonPlacket', [0, 0.17, -0.245]);
  for (const arm of [b.arms.left, b.arms.right]) {
    capsule(arm.pivot, 0.084, 0.22, material(0xe8e5dc), 'CreamVarsitySleeve', [0, -0.07, 0], [1, 1.15, 1]);
    box(arm.pivot, [0.18, 0.04, 0.18], mats.trim, 'VarsityCuffStripe', [0, -0.32, 0]);
  }
  box(b.torso, [0.18, 0.045, 0.02], mats.trim, 'VarsityChestPatch', [-0.13, 0.30, -0.245]);
  addStar(b.torso, mats.trim, 'FratCrest', [-0.13, 0.30, -0.26], 0.055);
  // Swept blond hair and sunglasses.
  sphere(b.head, 0.148, mats.hair, 'BlondHair', [0, 0.073, 0.025], [1.02, 0.58, 0.92]);
  for (const x of [-0.054, 0.054]) {
    box(b.head, [0.09, 0.045, 0.018], mats.dark, 'SunglassesLens', [x, 0.035, -0.143]);
    sphere(b.head, 0.012, mats.trim, 'SunglassesGlint', [x - 0.018, 0.045, -0.155], [1, 0.7, 0.4]);
  }
  box(b.head, [0.025, 0.018, 0.018], mats.dark, 'SunglassesBridge', [0, 0.035, -0.15]);
  // Red party cup, treated as a harmless prop.
  const cup = new THREE.Group(); cup.name = 'PartyCup'; cup.position.set(0.28, 0.74, -0.08); b.rig.add(cup);
  cylinder(cup, 0.052, 0.037, 0.15, material(0xb92738, 0.55), 'RedCup', [0, 0, 0]);
  cylinder(cup, 0.054, 0.054, 0.012, material(0xf3e9e2), 'CupRim', [0, 0.08, 0]);
  return { ...b, mats, height: HEIGHT, props: { cup } };
}

function buildDemonGirl() {
  const mats = makeMaterials({ skin: 0xf0c2ae, top: 0x271a32, bottom: 0x221d2d, dark: 0x100e19, trim: 0xc64e69, shoe: 0x17131d, sole: 0x0c0a10, eye: 0xd9a3b1, white: 0xf8e9ed, pupil: 0x7a142c, hair: 0x211b2f, horn: 0x3b2732, wing: 0x5a2039 });
  const b = createBaseRig('demon-girl', mats, { torsoScale: [1.02, 1.08, 0.82], headScale: [0.9, 1.08, 0.92], shoes: 'boot' });
  // Feminine silhouette via tailored waist/hip pieces, still fully covered.
  sphere(b.torso, 0.22, mats.top, 'TailoredJacketWaist', [0, -0.12, 0], [1.07, 0.58, 0.8]);
  box(b.torso, [0.42, 0.48, 0.045], mats.top, 'DemonJacketFront', [0, 0.15, -0.218]);
  box(b.torso, [0.06, 0.48, 0.025], mats.trim, 'JacketZipper', [0, 0.15, -0.246]);
  // Long hair framing the face.
  sphere(b.head, 0.16, mats.hair, 'LongHairCap', [0, 0.07, 0.035], [1.06, 0.8, 1.0]);
  capsule(b.head, 0.048, 0.34, mats.hair, 'HairLockLeft', [-0.13, -0.12, 0.015], [1, 1.1, 0.8]);
  capsule(b.head, 0.048, 0.34, mats.hair, 'HairLockRight', [0.13, -0.12, 0.015], [1, 1.1, 0.8]);
  // Two curved horns.
  tube(b.head, [[-0.10, 0.12, 0.015], [-0.15, 0.22, 0.02], [-0.17, 0.31, 0.005], [-0.13, 0.38, -0.005]], 0.032, mats.horn, 'LeftHorn', 12);
  tube(b.head, [[0.10, 0.12, 0.015], [0.15, 0.22, 0.02], [0.17, 0.31, 0.005], [0.13, 0.38, -0.005]], 0.032, mats.horn, 'RightHorn', 12);
  // Small stylized bat wings.
  for (const side of [-1, 1]) {
    const wingShape = new THREE.Shape();
    wingShape.moveTo(0, 0); wingShape.lineTo(side * 0.20, 0.17); wingShape.lineTo(side * 0.36, 0.05); wingShape.lineTo(side * 0.31, -0.13); wingShape.lineTo(side * 0.16, -0.06); wingShape.lineTo(0, -0.17); wingShape.closePath();
    const wing = addMesh(b.torso, new THREE.ShapeGeometry(wingShape), mats.wing, 'DemonWing', [side * 0.29, 0.22, 0.10]);
    wing.material.side = THREE.DoubleSide;
    tube(b.torso, [[side * 0.29, 0.22, 0.09], [side * 0.43, 0.31, 0.09], [side * 0.60, 0.27, 0.09]], 0.012, mats.trim, 'WingVein', 8);
  }
  // Curved tail with a small spade tip.
  tube(b.rig, [[0, 0.82, 0.15], [0.20, 0.76, 0.25], [0.30, 0.88, 0.33], [0.28, 1.00, 0.35]], 0.025, mats.skin, 'DemonTail', 20);
  const spade = new THREE.Shape();
  spade.moveTo(0, 0.07); spade.lineTo(0.06, 0); spade.lineTo(0, -0.09); spade.lineTo(-0.06, 0); spade.closePath();
  const tailSpade = addMesh(b.rig, new THREE.ShapeGeometry(spade), mats.horn, 'TailSpade', [0.28, 1.03, 0.35]);
  tailSpade.material.side = THREE.DoubleSide;
  return { ...b, mats, height: HEIGHT };
}

function buildCalmDude() {
  const mats = makeMaterials({ skin: 0x9b704f, top: 0x6e9c98, bottom: 0x46565d, dark: 0x24353a, trim: 0xd8c8a7, shoe: 0xe8e6dd, sole: 0x42484a, eye: 0x2a302f, white: 0xffffff, pupil: 0x111111, hair: 0x252321 });
  const b = createBaseRig('calm-dude', mats);
  addHoodie(b.torso, mats, 'CalmHoodie');
  // Relaxed face, short curls, over-ear headphones and crossbody satchel.
  sphere(b.head, 0.15, mats.hair, 'ShortHair', [0, 0.08, 0.02], [1.0, 0.62, 0.95]);
  for (const x of [-0.052, 0.052]) box(b.head, [0.04, 0.008, 0.012], mats.dark, 'RelaxedClosedEye', [x, 0.032, -0.13]);
  const band = new THREE.TorusGeometry(0.17, 0.018, 8, 18, Math.PI);
  const headphoneBand = addMesh(b.head, band, mats.dark, 'HeadphoneBand', [0, 0.02, 0.02]);
  headphoneBand.rotation.x = Math.PI / 2;
  for (const x of [-0.16, 0.16]) cylinder(b.head, 0.045, 0.045, 0.04, mats.dark, 'HeadphoneCup', [x, 0, 0], [Math.PI / 2, 0, 0]);
  const bag = new THREE.Group(); bag.name = 'CrossbodyBag'; bag.position.set(0.20, 0.84, -0.19); b.rig.add(bag);
  box(bag, [0.23, 0.22, 0.10], mats.bottom, 'Satchel', [0, 0, 0]);
  box(bag, [0.18, 0.04, 0.02], mats.trim, 'SatchelFlap', [0, 0.055, -0.06]);
  tube(b.torso, [[-0.24, 0.43, -0.20], [-0.12, 0.10, -0.25], [0.12, -0.1, -0.25], [0.28, -0.22, -0.2]], 0.018, mats.dark, 'SatchelStrap', 16);
  return { ...b, mats, height: HEIGHT };
}

function buildStar() {
  const mats = makeMaterials({ skin: 0x9a6245, top: 0x36244c, bottom: 0x171a26, dark: 0x171321, trim: 0xe2bf60, shoe: 0xf1e8d3, sole: 0x34283c, eye: 0x211b22, white: 0xffffff, pupil: 0x111111, hair: 0x19151c, gold: 0xf1cf75 });
  const b = createBaseRig('the-star', mats);
  box(b.torso, [0.47, 0.58, 0.05], mats.top, 'StarBomber', [0, 0.16, -0.21]);
  box(b.torso, [0.028, 0.58, 0.022], mats.gold, 'BomberZip', [0, 0.16, -0.242]);
  box(b.torso, [0.49, 0.045, 0.03], mats.trim, 'BomberWaistRib', [0, -0.13, -0.22]);
  for (const arm of [b.arms.left, b.arms.right]) {
    box(arm.pivot, [0.19, 0.05, 0.19], mats.trim, 'BomberCuff', [0, -0.32, 0]);
  }
  // Distinctive star patch, layered chain, styled hair and tinted shades.
  addStar(b.torso, mats.gold, 'GoldChestStar', [-0.14, 0.29, -0.246], 0.075);
  tube(b.torso, [[-0.13, 0.40, -0.24], [-0.08, 0.23, -0.28], [0.02, 0.12, -0.28], [0.12, 0.22, -0.25]], 0.009, mats.gold, 'GoldChain', 18);
  sphere(b.head, 0.15, mats.hair, 'StarHair', [0, 0.08, 0.02], [1.03, 0.65, 0.95]);
  for (const x of [-0.055, 0.055]) box(b.head, [0.095, 0.045, 0.018], mats.dark, 'StarSunglasses', [x, 0.04, -0.14]);
  addStar(b.head, mats.gold, 'HairStarClip', [0.12, 0.12, -0.055], 0.045);
  // A light-catching, non-emissive shoulder pin keeps the silhouette readable.
  sphere(b.torso, 0.035, mats.gold, 'ShoulderPin', [0.205, 0.35, -0.15], [1, 1, 0.25]);
  return { ...b, mats, height: HEIGHT };
}

function buildSkeleton() {
  const mats = makeMaterials({ skin: 0xf0eee5, top: 0x272b34, bottom: 0x171b22, dark: 0x080a0d, trim: 0x8b909a, shoe: 0x333945, sole: 0x090b0e, eye: 0x050608, white: 0xffffff, pupil: 0x050608, bone: 0xe9e6d9 });
  const b = createBaseRig('skeleton', mats);
  // Replace the soft face with a sculpted stylized skull.
  clearGeneratedMeshes(b.head);
  sphere(b.head, 0.145, mats.bone, 'Skull', [0, 0, 0], [0.98, 1.10, 0.88], 20);
  for (const x of [-0.052, 0.052]) sphere(b.head, 0.035, mats.dark, 'EyeSocket', [x, 0.025, -0.123], [1, 1.05, 0.55]);
  // Faint glowing pupils so the skull face reads at night distance.
  const pupilMat = new THREE.MeshStandardMaterial({
    color: 0x1d4d47, emissive: 0x2dd4bf, emissiveIntensity: 0.9, roughness: 0.4, envMapIntensity: 0.2,
  });
  for (const x of [-0.052, 0.052]) sphere(b.head, 0.011, pupilMat, 'GlowingPupil', [x, 0.025, -0.148]);
  sphere(b.head, 0.02, mats.dark, 'NoseCavity', [0, -0.035, -0.137], [0.75, 1.1, 0.5]);
  box(b.head, [0.14, 0.06, 0.025], mats.bone, 'Jaw', [0, -0.095, -0.10]);
  for (let i = -2; i <= 2; i++) box(b.head, [0.018, 0.045, 0.018], mats.dark, 'TeethGap', [i * 0.026, -0.095, -0.117]);
  // Replace limb surfaces with exposed bone segments and joint caps.
  for (const side of ['left', 'right']) {
    const leg = b.legs[side];
    leg.upper.material = mats.bone; leg.lower.material = mats.bone; leg.hand.material = mats.bone;
    sphere(leg.pivot, 0.065, mats.bone, 'Kneecap', [0, -0.45, -0.015], [1, 0.9, 0.8]);
    const arm = b.arms[side];
    arm.upper.material = mats.bone; arm.lower.material = mats.bone; arm.hand.material = mats.bone;
    sphere(arm.pivot, 0.05, mats.bone, 'ElbowJoint', [0, -0.37, 0], [1, 1, 0.9]);
  }
  // Rib cage over a dark torso and a tattered short jacket.
  capsule(b.torso, 0.18, 0.31, mats.dark, 'ShadowTorso', [0, 0.16, 0], [1.1, 1.1, 0.78]);
  for (let y = 0.02; y <= 0.34; y += 0.075) {
    tube(b.torso, [[-0.19, y, -0.13], [-0.12, y - 0.018, -0.205], [0, y - 0.025, -0.22], [0.12, y - 0.018, -0.205], [0.19, y, -0.13]], 0.014, mats.bone, 'RibBone', 16);
  }
  box(b.torso, [0.025, 0.42, 0.03], mats.bone, 'Sternum', [0, 0.17, -0.205]);
  // Distressed dark jacket panels.
  box(b.torso, [0.12, 0.42, 0.035], mats.top, 'TornJacketLeft', [-0.19, 0.17, -0.19], [0, 0, 0.08]);
  box(b.torso, [0.12, 0.42, 0.035], mats.top, 'TornJacketRight', [0.19, 0.17, -0.19], [0, 0, -0.08]);
  return { ...b, mats, height: HEIGHT };
}

const BUILDERS = {
  heister: buildHeister,
  storm: buildStorm,
  baller: buildBaller,
  'frat-guy': buildFratGuy,
  'demon-girl': buildDemonGirl,
  'calm-dude': buildCalmDude,
  'the-star': buildStar,
  skeleton: buildSkeleton,
};

function attachAnimation(character, id) {
  const { root, rig, hips, torso, head, neck, legs, arms } = character;
  let state = 'idle';
  let phase = 0;
  let clock = 0;
  // Pose blend weights, smoothed every frame. The old code set joint
  // rotations straight from the state, so idle->walk jumped the leg pivot
  // 0.31 rad and walk->crouch 0.64 rad in a single frame (audited).
  let moveBlend = 0;
  let runBlend = 0;
  let crouchBlend = 0;
  let jumpBlend = 0;
  const baseTorsoY = torso.position.y;
  const baseHeadY = head.position.y;
  const baseRigY = rig.position.y;
  const feet = {
    left: legs.left.joint.children.find((o) => o.name === 'LeftFoot'),
    right: legs.right.joint.children.find((o) => o.name === 'RightFoot'),
  };
  const wings = torso.children.filter((o) => o.name === 'DemonWing');
  // Hand-held props (basketball, party cup) used to sit at a fixed rig
  // position while the arm swung through them: prop-to-hand distance
  // wandered 0.25-0.50 m over a walk cycle (audited). Track the hand,
  // keeping the prop upright and at its authored offset from the hand.
  const heldProps = [];
  for (const key of ['ball', 'cup']) {
    const prop = character.props?.[key];
    if (!prop) continue;
    root.updateMatrixWorld(true);
    const handLocal = rig.worldToLocal(arms.right.hand.getWorldPosition(new THREE.Vector3()));
    heldProps.push({ prop, offset: prop.position.clone().sub(handLocal) });
  }
  const tail = character.props?.tail ?? null;
  const setState = (next) => {
    if (!STATES.has(next)) throw new Error(`Unknown character state "${next}". Valid states: ${[...STATES].join(', ')}`);
    state = next;
  };
  const update = (deltaSeconds = 0, movement = {}) => {
    const dt = Math.min(Math.max(Number(deltaSeconds) || 0, 0), 0.05);
    if (movement.state) setState(movement.state);
    else if (movement.crouching) setState('crouch');
    else if (movement.jumping) setState('jump');
    else if (movement.sprinting) setState('run');
    else if (movement.moving) setState('walk');
    else setState('idle');
    clock += dt;

    const ease = (current, target, rate) => current + (target - current) * (1 - Math.exp(-dt * rate));
    moveBlend = ease(moveBlend, state === 'walk' || state === 'run' ? 1 : 0, 10);
    runBlend = ease(runBlend, state === 'run' ? 1 : 0, 7);
    crouchBlend = ease(crouchBlend, state === 'crouch' ? 1 : 0, 6.5);
    jumpBlend = ease(jumpBlend, state === 'jump' ? 1 : 0, 12);
    const move = moveBlend * (1 - crouchBlend) * (1 - jumpBlend);
    const idle = Math.max(0, 1 - moveBlend - crouchBlend - jumpBlend);
    phase += dt * (8 + 5 * runBlend) * Math.min(1, moveBlend + 0.001);
    const swing = Math.sin(phase);
    const amp = (0.43 + 0.25 * runBlend) * move;

    // Legs. Positive pivot rotation.x swings the limb forward (-Z).
    // Knee flexion is negative (shin folds back, heel up) and peaks as the
    // leg swings through; the old positive sign kicked the shin forward
    // through the stance leg. Crouch is a real squat (thigh forward, shin
    // folded back, hips dropped) whose soles land at the idle height, so
    // grounding needs no crouch lift (audited minY in the audit script).
    const kneeAmp = (0.55 + 0.45 * runBlend) * move;
    legs.left.pivot.rotation.x = swing * amp + 1.12 * crouchBlend - 0.25 * jumpBlend;
    legs.right.pivot.rotation.x = -swing * amp + 1.12 * crouchBlend - 0.25 * jumpBlend;
    legs.left.joint.rotation.x = -kneeAmp * (0.5 + 0.5 * Math.cos(phase)) - 1.58 * crouchBlend - 0.55 * jumpBlend;
    legs.right.joint.rotation.x = -kneeAmp * (0.5 - 0.5 * Math.cos(phase)) - 1.58 * crouchBlend - 0.55 * jumpBlend;
    // Feet counter-pitch toward flat instead of staying welded to the shin.
    for (const side of ['left', 'right']) {
      if (feet[side]) feet[side].rotation.x = -(legs[side].pivot.rotation.x + legs[side].joint.rotation.x) * 0.8;
    }

    // Arms counter-swing, elbows bent (positive = forearm forward; the old
    // -0.12 hyperextended). Run pumps with a deep elbow; crouch reaches
    // forward low; jump throws both arms overhead.
    const armAmp = amp * (0.65 + 0.25 * runBlend);
    const elbowBase = 0.14 * idle + (0.3 + 0.6 * runBlend) * move + 0.35 * crouchBlend;
    arms.left.pivot.rotation.x = -swing * armAmp + 0.035 * idle + 0.45 * crouchBlend + 2.35 * jumpBlend;
    arms.right.pivot.rotation.x = swing * armAmp + 0.035 * idle + 0.45 * crouchBlend + 2.35 * jumpBlend;
    arms.left.joint.rotation.x = elbowBase + Math.max(0, -swing) * 0.18 * move;
    arms.right.joint.rotation.x = elbowBase + Math.max(0, swing) * 0.18 * move;
    // Arms tuck toward the body at speed (build pose splays them 0.2 rad).
    const splay = 0.2 - 0.05 * move - 0.07 * runBlend * move;
    arms.left.pivot.rotation.z = splay + Math.sin(clock * 1.7) * 0.012 * idle;
    arms.right.pivot.rotation.z = -splay - Math.sin(clock * 1.7) * 0.012 * idle;

    // Whole-body bob: hips dip at double support (swing extremes, where
    // both legs are angled and the feet would otherwise float ~7 cm) and
    // rise as the stance leg passes vertical. Torso twists against hips.
    rig.position.y = baseRigY - 0.26 * crouchBlend
      - move * (0.04 + 0.025 * runBlend) * swing * swing
      + move * 0.012 * (1 - swing * swing);
    rig.rotation.set(0, 0, Math.sin(clock * 0.45 + 0.4) * 0.01 * idle);
    hips.position.x = Math.sin(clock * 0.45) * 0.012 * idle;
    hips.position.z = 0.05 * crouchBlend;
    hips.rotation.y = -swing * 0.06 * move;
    torso.position.y = baseTorsoY - 0.03 * crouchBlend + Math.sin(clock * 1.7) * 0.007 * idle;
    // Forward lean grows with speed (negative rotation.x tips the top
    // toward -Z, the facing direction); crouch leans furthest.
    torso.rotation.x = -(0.04 + 0.13 * runBlend) * move - 0.35 * crouchBlend - 0.08 * jumpBlend;
    torso.rotation.y = swing * 0.09 * move;
    torso.rotation.z = swing * (0.018 + 0.017 * runBlend) * move;
    const breath = 1 + Math.sin(clock * 1.7) * 0.018 * idle;
    torso.scale.set(breath, 1, breath);

    // Head: idle look-around with held glances (shaped sine dwells at the
    // extremes), stabilised against torso twist while moving, counter-
    // pitched in crouch so the face stays toward the direction of travel.
    const glance = Math.sin(clock * 0.45);
    head.position.y = baseHeadY + Math.sin(clock * 1.7 + 0.5) * 0.004 * idle;
    head.position.z = -0.1 * crouchBlend;
    neck.position.z = -0.05 * crouchBlend;
    head.rotation.y = Math.sign(glance) * Math.abs(glance) ** 2.2 * 0.17 * idle - swing * 0.05 * move;
    head.rotation.x = Math.sin(clock * 1.7 + 0.6) * 0.015 * idle + 0.22 * crouchBlend + 0.1 * jumpBlend;
    head.rotation.z = id === 'skeleton' ? Math.sin(clock * 0.6) * 0.07 * idle : 0;

    // Demon wings flap (harder at speed); Storm's tail wags.
    for (const wing of wings) {
      const side = Math.sign(wing.position.x) || 1;
      const flap = 0.12 + Math.sin(clock * 2.2) * 0.08 * idle
        + Math.sin(phase * 1.0) * (0.18 + 0.3 * runBlend) * move + 0.25 * jumpBlend;
      wing.rotation.y = -side * flap;
    }
    if (tail) {
      tail.rotation.y = Math.sin(clock * (2 + 3 * move)) * (0.14 + 0.12 * move);
      tail.rotation.x = -0.1 * runBlend * move + Math.sin(clock * 3.1) * 0.04 * idle;
    }

    if (heldProps.length) {
      root.updateMatrixWorld(true);
      const handLocal = rig.worldToLocal(arms.right.hand.getWorldPosition(new THREE.Vector3()));
      for (const { prop, offset } of heldProps) prop.position.copy(handLocal).add(offset);
    }
  };
  return { setState, update, getState: () => state };
}

/** Create any character by stable id. */
export function createCharacter(id = 'heister', options = {}) {
  id = normalizeCharacterId(id);
  const builder = BUILDERS[id];
  if (!builder) throw new Error(`Unknown character "${id}". Choose one of: ${CHARACTER_IDS.join(', ')}`);
  const built = builder();
  const root = built.root;
  root.name = `${id}-character`;
  root.scale.setScalar(options.scale ?? 1);
  const animation = attachAnimation(built, id);
  const info = CHARACTER_INFO.find((item) => item.id === id);
  const dispose = () => {
    const geometries = new Set();
    const materials = new Set();
    const textures = new Set();
    root.traverse((obj) => {
      if (!obj.isMesh) return;
      if (obj.geometry) geometries.add(obj.geometry);
      const list = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of list) {
        if (!mat) continue;
        materials.add(mat);
        if (mat.map) textures.add(mat.map);
      }
      if (obj.userData.canvasTexture) textures.add(obj.userData.canvasTexture);
    });
    for (const tex of textures) tex.dispose();
    for (const geo of geometries) geo.dispose();
    for (const mat of materials) mat.dispose();
  };
  return {
    id,
    name: info.name,
    group: root,
    height: built.height ?? HEIGHT,
    setState: animation.setState,
    update: animation.update,
    getState: animation.getState,
    dispose,
  };
}

/** Backwards-friendly named factory for the original character. */
export function createHeisterCharacter(options = {}) {
  return createCharacter('heister', options);
}

export const createStormCharacter = (options = {}) => createCharacter('storm', options);
export const createBallerCharacter = (options = {}) => createCharacter('baller', options);
export const createFratGuyCharacter = (options = {}) => createCharacter('frat-guy', options);
export const createDemonGirlCharacter = (options = {}) => createCharacter('demon-girl', options);
export const createCalmDudeCharacter = (options = {}) => createCharacter('calm-dude', options);
export const createStarCharacter = (options = {}) => createCharacter('the-star', options);
export const createSkeletonCharacter = (options = {}) => createCharacter('skeleton', options);

export function getCharacterInfo(id) {
  return CHARACTER_INFO.find((item) => item.id === normalizeCharacterId(id)) ?? null;
}

export function getCharacterIds() {
  return [...CHARACTER_IDS];
}

export default createCharacter;
