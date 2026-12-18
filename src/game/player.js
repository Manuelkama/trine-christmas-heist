import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { MIXAMO_MODELS, XBOT_MODEL } from './mixamo-models.js';
import { PLAYER_START } from './config.js';
import { createCharacter, CHARACTER_INFO, normalizeCharacterId } from './characters/index.js';

// Re-exported so menu/main selection code can normalize a stale saved
// selection the same way createPlayer does, if it ever persists one.
export { normalizeCharacterId };
import { emoteEnvelope } from './emotes.js';

// Playable roster: pack characters show instantly (and stay for Storm and
// Skeleton); the six human characters then swap to real rigged human GLB
// models with idle/walk/run animation, per-character tint and accessories.
export const CHARACTERS = CHARACTER_INFO.map((info) => ({
  id: info.id,
  name: info.name,
  tag: info.subtitle,
  tagline: info.tagline,
  accent: info.accent,
}));

// Distinct Mixamo humans per character (James, Adam, Remy, Elizabeth,
// Brian, Michelle), embedded in the file. Accessories keep the roster
// readable: beanie, headband, cap, headphones, horns, gold hoops.
const HUMAN_MODELS = {
  heister: { accessory: 'beanie' },
  baller: { accessory: 'headband' },
  'frat-guy': { accessory: 'cap' },
  'calm-dude': { accessory: 'headphones' },
  'demon-girl': { accessory: 'horns', skinLighten: 0.82 }, // fair skin (user request v0.33.1)
  'the-star': { accessory: 'hoops' },
};
// Saturated per-character colour used only if a diffuse map cannot be
// decoded at all, so a character can never render blank white. Taken from
// each pack character's outfit palette in characters/index.js.
const FALLBACK_COLORS = {
  heister: '#334155',
  baller: '#193c68',
  'frat-guy': '#24486d',
  'calm-dude': '#3f7a72',
  'demon-girl': '#7e2a4a',
  'the-star': '#4a2f73',
};
const ANIMATION_NAMES = ['idle', 'walk', 'run', 'sneak_pose'];
const TARGET_HEIGHT_METERS = 1.8;
// Foot-sliding audit (headless, stance-foot backward velocity vs body):
// the raw X Bot clips imply ~1.4 m/s (walk, 0.967 s cycle) and ~2.8 m/s
// (run, 0.7 s), but the game moves at 4.6 / 7.0 m/s, so at timeScale 1
// the feet slid ~3.2 / ~4.2 m/s (60-70% slide). Matching ground speed
// exactly would need timeScale ~3.3 / ~2.5 (a frantic 6+ steps/s), so
// these are a compromise: stance velocity ~2.6 / ~4.7 m/s, roughly
// halving the slide at a cadence that still reads as walk/run.
// Crouch speed is half walk speed, so crouch-walk is half walk's scale.
const CLIP_TIME_SCALE = { walk: 1.85, run: 1.65, crouchWalk: 0.92 };
// Crossfades: locomotion swaps are snappier than the old flat 0.22 s
// (about half a walk cycle at the scales above); settling into idle or
// the held sneak pose stays soft.
const CLIP_FADE_SECONDS = { idle: 0.25, sneak_pose: 0.28, walk: 0.14, run: 0.14 };

function base64ToBytes(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function parseEmbeddedGlb(base64) {
  return new Promise((resolve, reject) => {
    const loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);
    loader.parse(base64ToBytes(base64).buffer, '', resolve, reject);
  });
}

// --- Diffuse textures, decoded by us ---------------------------------------
// GLTFLoader silently resolves with material.map = null (and colour #ffffff)
// when its embedded-image load fails: it routes bufferView images through a
// blob URL + ImageBitmapLoader and swallows the error. That failure mode is
// exactly a blank white character, and the diffuse JPEGs themselves are
// strongly coloured (audited: 512x512, mean RGB roughly 62-196 per channel,
// ~0% near-white pixels, UVs spanning 0-1 on every mesh). So do not rely on
// that path: pull each material's baseColor image straight out of the GLB
// bytes and decode it from a data URL, keyed by material name.
function imageBytesToTexture(bytes, mimeType) {
  return new Promise((resolve) => {
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) {
      binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    }
    const image = new Image();
    image.onload = () => {
      const texture = new THREE.Texture(image);
      texture.flipY = false; // glTF UV convention, same as GLTFLoader sets
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.wrapS = THREE.RepeatWrapping;
      texture.wrapT = THREE.RepeatWrapping;
      texture.anisotropy = 8;
      texture.needsUpdate = true;
      resolve(texture);
    };
    image.onerror = () => resolve(null);
    image.src = `data:${mimeType};base64,${btoa(binary)}`;
  });
}

async function extractDiffuseTextures(base64) {
  const bytes = base64ToBytes(base64);
  const view = new DataView(bytes.buffer);
  const jsonLength = view.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + jsonLength)));
  const binStart = 20 + jsonLength + 8; // BIN chunk header follows the JSON chunk
  const textures = new Map();
  for (const material of json.materials || []) {
    const texInfo = material.pbrMetallicRoughness?.baseColorTexture;
    if (!texInfo || !material.name || textures.has(material.name)) continue;
    const imageDef = json.images?.[json.textures?.[texInfo.index]?.source];
    if (!imageDef || imageDef.bufferView === undefined) continue;
    const bufferView = json.bufferViews[imageDef.bufferView];
    const start = binStart + (bufferView.byteOffset || 0);
    const texture = await imageBytesToTexture(
      bytes.subarray(start, start + bufferView.byteLength),
      imageDef.mimeType || 'image/jpeg',
    );
    if (texture) textures.set(material.name, texture);
  }
  return textures;
}

const diffuseCache = new Map();
function loadDiffuseTextures(characterId) {
  if (!diffuseCache.has(characterId)) {
    diffuseCache.set(
      characterId,
      extractDiffuseTextures(MIXAMO_MODELS[characterId]).catch(() => new Map()),
    );
  }
  return diffuseCache.get(characterId);
}

// The Mixamo diffuse maps are muted (several outfits are mid-grey), and the
// scene runs ACES tone mapping under a strong sun + hemisphere + room IBL, so
// boost saturation in the shader to keep skin/clothing colour readable. This
// only recolours what the map already contains; it cannot invent colour on a
// missing map, which is what FALLBACK_COLORS covers.
function saturate(material, skinLighten = 0) {
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <map_fragment>',
      `#include <map_fragment>
       {
         vec3 trineC = diffuseColor.rgb;
         float trineLum = dot(trineC, vec3(0.2126, 0.7152, 0.0722));
         diffuseColor.rgb = clamp(mix(vec3(trineLum), trineC, 1.4), 0.0, 1.0);
         // Fair-skin recolour (Demon Girl, v0.33.1): the body
         // atlas mixes skin + outfit in one texture, so detect skin-like
         // pixels by channel ratios (skin: g/r ~0.5, b/r ~0.25 in linear
         // space; pink/red outfit g/r < 0.2, teal g>r, denim b>r) and
         // blend only those toward a pale fair tone, preserving the
         // texture's own shading via luminance scaling.
         float trineSkin = ${skinLighten.toFixed(2)};
         if (trineSkin > 0.0) {
           float gr = trineC.g / max(trineC.r, 0.0001);
           float br = trineC.b / max(trineC.r, 0.0001);
           float mask = smoothstep(0.34, 0.48, gr) * (1.0 - smoothstep(0.78, 0.95, gr))
             * smoothstep(0.12, 0.22, br) * (1.0 - smoothstep(0.55, 0.75, br))
             * step(trineC.g, trineC.r) * step(trineC.b, trineC.g);
           float shade = clamp(sqrt(trineLum / 0.42), 0.42, 1.06);
           vec3 fair = vec3(0.93, 0.73, 0.56) * shade;
           diffuseColor.rgb = mix(diffuseColor.rgb, fair, mask * trineSkin);
         }
       }`,
    );
  };
  material.customProgramCacheKey = () => `trine-character-saturation-${skinLighten}`;
  return material;
}

const mixamoCache = new Map();
let xbotPromise = null;
function loadXbot() {
  if (!xbotPromise) xbotPromise = parseEmbeddedGlb(XBOT_MODEL);
  return xbotPromise;
}
function loadMixamo(characterId) {
  if (!mixamoCache.has(characterId)) {
    mixamoCache.set(characterId, parseEmbeddedGlb(MIXAMO_MODELS[characterId]));
  }
  return mixamoCache.get(characterId);
}
export function preloadHumanModels(characterId) {
  characterId = normalizeCharacterId(characterId);
  if (characterId && HUMAN_MODELS[characterId]) {
    loadMixamo(characterId).catch(() => {});
    loadDiffuseTextures(characterId);
    loadXbot().catch(() => {});
    return;
  }
  // No id: warm the whole roster (called from requestIdleCallback on the menu).
  for (const id of Object.keys(HUMAN_MODELS)) {
    loadMixamo(id).catch(() => {});
    loadDiffuseTextures(id);
  }
  loadXbot().catch(() => {});
}

// --- Animation retargeting -------------------------------------------------
// The X Bot clips cannot be copied onto the Mixamo characters by renaming
// tracks, and SkeletonUtils.retargetClip does not work on these rigs either:
// its `names` map runs target -> source (v0.20.5 passed it backwards, so four
// of six characters got empty clips), its `.bones[...]` tracks only bind when
// the mixer root is a SkinnedMesh (v0.20.5 used the model group, so nothing
// bound at all), and its matrix math assumes unscaled, unrotated armatures
// while these have a 0.01-scaled, X-rotated Armature node, which corrupted
// bone scale/positions. Net effect in v0.20.5: T-pose, hips at ground level.
//
// Instead we bake clips with a world-space delta transfer, which is rig
// agnostic: for every bone, desired world rotation =
//   sourceAnimatedWorld * sourceRestWorld^-1 * targetRestWorld
// converted back to a local quaternion through the parent's desired world
// rotation. Bone lengths/positions stay the target's own; only the hips get a
// position track (target rest position plus the source hips displacement,
// scaled by the height ratio). Both models must be at identity transform
// (rest T-pose, feet at origin) while baking, which is how the GLBs load.

// GLTFLoader sanitizes "mixamorig9:Hips" to "mixamorig9Hips".
function boneSuffix(name) {
  return name.replace(/^mixamorig\d*/, '');
}
function skeletonBones(root) {
  let bones = null;
  root.traverse((object) => {
    if (!bones && object.isSkinnedMesh) bones = object.skeleton.bones;
  });
  return bones || [];
}
function skinnedBox(root) {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3();
  let found = false;
  root.traverse((object) => {
    if (object.isSkinnedMesh) {
      object.computeBoundingBox();
      box.union(object.boundingBox.clone().applyMatrix4(object.matrixWorld));
      found = true;
    }
  });
  return found ? box : null;
}

const clipCache = new Map();
function retargetClips(characterId, target, sourceScene, sourceClips) {
  if (clipCache.has(characterId)) return clipCache.get(characterId);

  target.updateMatrixWorld(true);
  sourceScene.updateMatrixWorld(true);
  const sourceBones = skeletonBones(sourceScene);
  const targetBones = skeletonBones(target);
  const sourceBySuffix = new Map(sourceBones.map((bone) => [boneSuffix(bone.name), bone]));
  const depth = (bone) => {
    let d = 0;
    for (let p = bone.parent; p; p = p.parent) d += 1;
    return d;
  };
  const ordered = [...targetBones]
    .filter((bone) => sourceBySuffix.has(boneSuffix(bone.name)))
    .sort((a, b) => depth(a) - depth(b));

  const sourceRestWorldQ = new Map(
    sourceBones.map((bone) => [bone, bone.getWorldQuaternion(new THREE.Quaternion())]),
  );
  const targetRestWorldQ = new Map(
    targetBones.map((bone) => [bone, bone.getWorldQuaternion(new THREE.Quaternion())]),
  );
  const sourceHips = sourceBySuffix.get('Hips');
  const targetHips = targetBones.find((bone) => boneSuffix(bone.name) === 'Hips');
  const sourceHipsRestPos = sourceHips.getWorldPosition(new THREE.Vector3());
  const targetHipsRestPos = targetHips.getWorldPosition(new THREE.Vector3());
  const heightRatio = skinnedBox(target).getSize(new THREE.Vector3()).y
    / skinnedBox(sourceScene).getSize(new THREE.Vector3()).y;
  const hipsParentInverse = new THREE.Matrix4().copy(targetHips.parent.matrixWorld).invert();

  // Sampling the source clips mutates the shared X Bot scene; snapshot its
  // rest pose and restore it after every clip so later characters (or a
  // second player) bake from a clean T-pose.
  const sourceRestLocal = sourceBones.map((bone) => ({
    bone,
    position: bone.position.clone(),
    quaternion: bone.quaternion.clone(),
    scale: bone.scale.clone(),
  }));
  const restoreSource = () => {
    for (const rest of sourceRestLocal) {
      rest.bone.position.copy(rest.position);
      rest.bone.quaternion.copy(rest.quaternion);
      rest.bone.scale.copy(rest.scale);
    }
    sourceScene.updateMatrixWorld(true);
  };

  const mixer = new THREE.AnimationMixer(sourceScene);
  const clips = {};
  for (const clip of sourceClips) {
    if (!ANIMATION_NAMES.includes(clip.name)) continue;
    // sneak_pose is a 2-key pose clip (0.067 s): looping it would flicker
    // between idle and the pose, so bake only its final frame as a held pose.
    const isPose = clip.duration < 0.2;
    const fps = 30;
    const frames = isPose ? 1 : Math.max(2, Math.round(clip.duration * fps) + 1);
    const times = new Float32Array(frames);
    const quaternionValues = new Map(ordered.map((bone) => [bone, new Float32Array(frames * 4)]));
    const previousQuaternion = new Map();
    const hipsValues = new Float32Array(frames * 3);

    const action = mixer.clipAction(clip);
    action.setLoop(THREE.LoopOnce);
    action.clampWhenFinished = true;
    action.play();
    for (let frame = 0; frame < frames; frame += 1) {
      const time = isPose ? clip.duration : Math.min(clip.duration, frame / fps);
      times[frame] = isPose ? 0 : time;
      mixer.setTime(time);
      sourceScene.updateMatrixWorld(true);

      const desiredWorldQ = new Map();
      for (const bone of ordered) {
        const sourceBone = sourceBySuffix.get(boneSuffix(bone.name));
        const desired = sourceBone.getWorldQuaternion(new THREE.Quaternion())
          .multiply(sourceRestWorldQ.get(sourceBone).clone().invert())
          .multiply(targetRestWorldQ.get(bone));
        desiredWorldQ.set(bone, desired);
        const parentWorldQ = desiredWorldQ.get(bone.parent)
          || bone.parent.getWorldQuaternion(new THREE.Quaternion());
        const local = parentWorldQ.clone().invert().multiply(desired);
        const previous = previousQuaternion.get(bone);
        if (previous && previous.dot(local) < 0) {
          local.set(-local.x, -local.y, -local.z, -local.w);
        }
        previousQuaternion.set(bone, local.clone());
        local.toArray(quaternionValues.get(bone), frame * 4);
      }

      const hipsWorld = targetHipsRestPos.clone().add(
        sourceHips.getWorldPosition(new THREE.Vector3())
          .sub(sourceHipsRestPos)
          .multiplyScalar(heightRatio),
      );
      hipsWorld.applyMatrix4(hipsParentInverse).toArray(hipsValues, frame * 3);
    }
    action.stop();
    mixer.uncacheAction(clip);
    restoreSource();

    const tracks = [
      new THREE.VectorKeyframeTrack(`${targetHips.name}.position`, times, hipsValues),
      ...ordered.map((bone) => new THREE.QuaternionKeyframeTrack(
        `${bone.name}.quaternion`, times, quaternionValues.get(bone),
      )),
    ];
    clips[clip.name] = new THREE.AnimationClip(clip.name, isPose ? 1 : clip.duration, tracks);
  }

  clipCache.set(characterId, clips);
  return clips;
}

function accessoryMesh(kind) {
  const group = new THREE.Group();
  const mat = (color, extra = {}) => new THREE.MeshStandardMaterial({
    color, roughness: 0.55, metalness: 0, envMapIntensity: 0.25, ...extra,
  });
  if (kind === 'horns') {
    for (const side of [-1, 1]) {
      const horn = new THREE.Mesh(new THREE.ConeGeometry(0.045, 0.24, 16),
        mat('#d90429', { emissive: '#7f1d1d', emissiveIntensity: 0.8 }));
      horn.position.set(side * 0.09, 0.26, 0);
      horn.rotation.z = side * -0.42;
      group.add(horn);
      // Dark base ring so the horn reads as growing out of the hair.
      const base = new THREE.Mesh(new THREE.SphereGeometry(0.052, 14, 10), mat('#3b2732'));
      base.scale.set(1, 0.55, 1);
      base.position.set(side * 0.082, 0.155, 0);
      group.add(base);
      // Pointed ear poking out sideways through the hair.
      const ear = new THREE.Mesh(new THREE.ConeGeometry(0.028, 0.11, 10), mat('#e8a58f'));
      ear.position.set(side * 0.135, 0.03, 0);
      ear.rotation.z = side * -1.85;
      group.add(ear);
    }
  } else if (kind === 'cap') {
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.135, 24, 16), mat('#c1121f'));
    cap.scale.set(1, 0.68, 1);
    cap.position.y = 0.14;
    group.add(cap);
    const brim = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.02, 0.15), mat('#c1121f'));
    brim.position.set(0, 0.11, 0.17);
    brim.rotation.x = 0.1;
    group.add(brim);
    // Darker brim underside + crown button (two-tone cap).
    const underside = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.008, 0.14), mat('#5f0f18'));
    underside.position.set(0, 0.098, 0.17);
    underside.rotation.x = 0.1;
    group.add(underside);
    const button = new THREE.Mesh(new THREE.SphereGeometry(0.022, 12, 8), mat('#5f0f18'));
    button.position.y = 0.232;
    group.add(button);
    // Sunglasses under the brim (frat-guy pack character wears them too).
    const shades = mat('#14181f', { roughness: 0.3 });
    for (const side of [-1, 1]) {
      const lens = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.042, 0.015), shades);
      lens.position.set(side * 0.052, 0.035, 0.118);
      group.add(lens);
      const temple = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.012, 0.13), shades);
      temple.position.set(side * 0.098, 0.05, 0.05);
      group.add(temple);
    }
    const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.012, 0.015), shades);
    bridge.position.set(0, 0.045, 0.118);
    group.add(bridge);
  } else if (kind === 'headband') {
    const band = new THREE.Mesh(new THREE.TorusGeometry(0.118, 0.03, 10, 28), mat('#16294d'));
    band.position.y = 0.14;
    band.rotation.x = Math.PI / 2 - 0.15;
    group.add(band);
    // Orange centre stripe, matching the Baller pack palette.
    const stripe = new THREE.Mesh(new THREE.TorusGeometry(0.12, 0.011, 8, 28), mat('#f07a32'));
    stripe.position.y = 0.14;
    stripe.rotation.x = Math.PI / 2 - 0.15;
    group.add(stripe);
  } else if (kind === 'headphones') {
    // Head band over the crown; without it the cups floated at the ears.
    const band = new THREE.Mesh(new THREE.TorusGeometry(0.148, 0.017, 8, 28, Math.PI), mat('#23272e'));
    band.position.y = 0.045;
    group.add(band);
    for (const side of [-1, 1]) {
      const cup = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.14, 0.12), mat('#23272e'));
      cup.position.set(side * 0.135, 0.05, 0);
      group.add(cup);
      const accent = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.038, 0.012, 18),
        mat('#3f7a72', { emissive: '#1d4d47', emissiveIntensity: 0.5 }));
      accent.rotation.z = Math.PI / 2;
      accent.position.set(side * 0.163, 0.05, 0);
      group.add(accent);
    }
    // Mic boom from the right cup toward the mouth.
    const boom = new THREE.Mesh(new THREE.CylinderGeometry(0.007, 0.007, 0.17, 8), mat('#23272e'));
    boom.position.set(0.1, -0.045, 0.075);
    boom.rotation.set(1.15, 0, 0.55);
    group.add(boom);
    const mic = new THREE.Mesh(new THREE.SphereGeometry(0.018, 10, 8), mat('#3f7a72'));
    mic.position.set(0.055, -0.075, 0.125);
    group.add(mic);
  } else if (kind === 'hoops') {
    const gold = mat('#e8c766', { metalness: 0.75, roughness: 0.35 });
    for (const side of [-1, 1]) {
      const hoop = new THREE.Mesh(new THREE.TorusGeometry(0.036, 0.008, 8, 24), gold);
      hoop.position.set(side * 0.122, -0.03, 0);
      hoop.rotation.y = Math.PI / 2;
      group.add(hoop);
    }
    // Gold chain + pendant (the-star pack character's signature).
    const chain = new THREE.Mesh(new THREE.TorusGeometry(0.1, 0.008, 8, 28), gold);
    chain.position.set(0, -0.145, 0.01);
    chain.rotation.x = Math.PI / 2 - 0.35;
    group.add(chain);
    const pendant = new THREE.Mesh(new THREE.SphereGeometry(0.026, 14, 10), gold);
    pendant.scale.set(1, 1, 0.35);
    pendant.position.set(0, -0.225, 0.075);
    group.add(pendant);
  } else if (kind === 'dj') {
    // DJ GLENN: black/gold cap, gold headphones, sunglasses, gold chain.
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.14, 24, 16), mat('#111118'));
    cap.scale.set(1, 0.68, 1); cap.position.y = 0.15; group.add(cap);
    const brim = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.02, 0.16), mat('#e8c766', { metalness: 0.4, roughness: 0.4 }));
    brim.position.set(0, 0.115, 0.175); brim.rotation.x = 0.08; group.add(brim);
    const band = new THREE.Mesh(new THREE.TorusGeometry(0.152, 0.018, 8, 28, Math.PI), mat('#111118'));
    band.position.y = 0.05; group.add(band);
    for (const side of [-1, 1]) {
      const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.055, 18),
        mat('#e8c766', { metalness: 0.65, roughness: 0.3, emissive: '#7a5c14', emissiveIntensity: 0.35 }));
      cup.rotation.z = Math.PI / 2; cup.position.set(side * 0.14, 0.045, 0); group.add(cup);
      const lens = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.045, 0.016), mat('#0a0a12', { roughness: 0.15, metalness: 0.4 }));
      lens.position.set(side * 0.054, 0.035, 0.12); group.add(lens);
    }
    const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.012, 0.016), mat('#e8c766', { metalness: 0.7, roughness: 0.3 }));
    bridge.position.set(0, 0.048, 0.12); group.add(bridge);
    const gold = mat('#e8c766', { metalness: 0.85, roughness: 0.25, emissive: '#7a5c14', emissiveIntensity: 0.4 });
    const chain = new THREE.Mesh(new THREE.TorusGeometry(0.105, 0.011, 8, 28), gold);
    chain.position.set(0, -0.15, 0.012); chain.rotation.x = Math.PI / 2 - 0.35; group.add(chain);
    const pendant = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.034, 0.012, 20), gold);
    pendant.rotation.x = Math.PI / 2 - 0.35; pendant.position.set(0, -0.235, 0.082); group.add(pendant);
  } else if (kind === 'beanie') {
    const beanie = new THREE.Mesh(new THREE.SphereGeometry(0.14, 24, 16), mat('#c1121f'));
    beanie.scale.set(1, 0.68, 1);
    beanie.position.y = 0.15;
    group.add(beanie);
    // Ribbed brim band around the forehead.
    const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.143, 0.146, 0.055, 24, 1, true),
      mat('#8f0f1d'));
    brim.position.y = 0.088;
    group.add(brim);
    const pom = new THREE.Mesh(new THREE.SphereGeometry(0.045, 16, 12), mat('#f2ead8'));
    pom.position.y = 0.27;
    group.add(pom);
    // Dark face mask over nose/mouth/chin (heister balaclava, human form).
    const mask = new THREE.Mesh(new THREE.SphereGeometry(0.108, 20, 14), mat('#171b21'));
    mask.scale.set(0.92, 0.82, 0.95);
    mask.position.set(0, -0.06, 0.028);
    group.add(mask);
  }
  group.traverse((object) => { if (object.isMesh) object.castShadow = true; });
  return group;
}

export function createPlayer(scene, characterId = 'storm', opts = {}) {
  // Stale selection of the removed roster entry falls back to the Heister
  // for the human-model swap below as well as the pack character.
  characterId = normalizeCharacterId(characterId);
  const avatar = createCharacter(characterId);
  // Pack characters (Storm, Skeleton, and the stand-in shown while a human
  // model loads) ship envMapIntensity 1; under the room IBL that blows their
  // pale parts (Storm's white fur, Skeleton's bone) out to flat white and
  // washes the navy/dark outfit pieces. Damp it so their colours read.
  avatar.group.traverse((object) => {
    if (!object.isMesh) return;
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    for (const material of materials) {
      if (material?.isMeshStandardMaterial) material.envMapIntensity = 0.25;
    }
  });
  const group = new THREE.Group();
  group.position.set(opts.position?.x ?? PLAYER_START.x, opts.position?.y ?? 0, opts.position?.z ?? PLAYER_START.z);
  if (opts.rotationY) group.rotation.y = opts.rotationY;
  avatar.group.position.y = -0.044; // pack rig feet float 4.4 cm (see below)
  group.add(avatar.group);
  scene.add(group);

  const human = {
    mixer: null, actions: {}, current: null, currentName: null,
    loaded: false, idleBlend: 0, spine: null, headBone: null,
    model: null, baseY: 0, lift: 0, lean: 0, scanBlend: 0, bones: {}, danceBlend: 0,
  };
  const spec = HUMAN_MODELS[characterId] ? { ...HUMAN_MODELS[characterId], ...opts.spec } : null;
  if (spec) {
    Promise.all([loadMixamo(characterId), loadXbot(), loadDiffuseTextures(characterId)])
      .then(([modelGltf, xbotGltf, diffuseTextures]) => {
        const model = SkeletonUtils.clone(modelGltf.scene);
        // Bake animation while the clone is still in its loaded rest pose
        // (identity transform); scaling/rotating first corrupts retargeting.
        const clips = retargetClips(characterId, model, xbotGltf.scene, xbotGltf.animations);

        const restHeight = Math.max(0.1, skinnedBox(model).getSize(new THREE.Vector3()).y);
        model.scale.setScalar(TARGET_HEIGHT_METERS / restHeight);
        model.rotation.y = Math.PI; // Mixamo models face +Z; the game faces -Z.
        group.add(model);

        let head = null;
        model.traverse((object) => {
          if (object.isBone && boneSuffix(object.name) === 'Head') head = object;
          if (object.isBone && boneSuffix(object.name) === 'Spine1') human.spine = object;
          if (object.isBone) human.bones[boneSuffix(object.name)] = object;
          if (object.isMesh) {
            object.castShadow = true;
            object.frustumCulled = false; // skinned bounds move with the pose
            // Clone materials: SkeletonUtils.clone shares them with the cached
            // model, and setGhost() must not fade every copy of the character.
            const cloneMaterial = (material) => {
              // Rebuild as a plain diffuse material. The FBX conversion left
              // KHR_materials_specular specularColorFactor at [2,2,2] (three
              // parses it as MeshPhysicalMaterial specularColor 2,2,2 with
              // specularIntensity 1, ior 1.45), which washed every character
              // out to white under sun + IBL even though the diffuse
              // textures themselves are coloured.
              // Prefer our own decoded diffuse (see extractDiffuseTextures):
              // GLTFLoader's map is null whenever its blob/ImageBitmap image
              // load fails, which left colour #ffffff and a blank character.
              // If neither map exists, fall back to a saturated outfit
              // colour, never white.
              const map = diffuseTextures.get(material.name) || material.map || null;
              if (map) {
                map.colorSpace = THREE.SRGBColorSpace;
                map.anisotropy = 8;
                map.needsUpdate = true;
              }
              // Roughness by part: hair and shoes catch a little light,
              // cloth/skin stay matte. One flat 0.9 read as clay.
              const partName = (material.name || '').toLowerCase();
              const roughness = partName.includes('hair') ? 0.6
                : partName.includes('shoe') ? 0.5
                : partName.includes('eye') ? 0.35 : 0.85;
              // Fallback colour by part, so even a total texture failure
              // keeps hair/shoes/eyes distinct from the outfit instead of
              // one flat silhouette colour.
              const fallback = partName.includes('hair') ? '#2c2118'
                : partName.includes('shoe') ? '#23272e'
                : partName.includes('eye') ? '#3a2a20'
                : (spec.fallbackColor || FALLBACK_COLORS[characterId]);
              return saturate(new THREE.MeshStandardMaterial({
                map,
                color: map ? (spec.bodyTint || '#ffffff') : fallback,
                roughness,
                metalness: 0,
                envMapIntensity: partName.includes('hair') ? 0.35 : 0.22,
                side: material.side,
              }), partName.includes('hair') ? 0 : (spec.skinLighten || 0));
            };
            object.material = Array.isArray(object.material)
              ? object.material.map(cloneMaterial)
              : cloneMaterial(object.material);
          }
        });

        if (head) {
          // Accessories are modelled in metres, but the head bone's world
          // scale is ~0.01 (centimetre rig under a scaled Armature), so an
          // unscaled accessory would be a few millimetres across. Counter
          // the bone scale and orient +Y up / +Z toward the face (-Z local).
          model.updateMatrixWorld(true);
          const accessory = accessoryMesh(spec.accessory);
          const headWorldScale = head.getWorldScale(new THREE.Vector3()).x;
          accessory.scale.setScalar(1 / Math.max(1e-6, headWorldScale));
          const facing = group.getWorldQuaternion(new THREE.Quaternion())
            .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI));
          accessory.quaternion.copy(
            head.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(facing),
          );
          head.add(accessory);
        }

        human.mixer = new THREE.AnimationMixer(model);
        for (const [name, clip] of Object.entries(clips)) {
          human.actions[name] = human.mixer.clipAction(clip);
        }
        // Ground on the actual skinned idle pose, not the bind-pose geometry
        // box (which put the feet ~1 m under the floor in v0.20.5).
        human.current = human.actions.idle;
        human.currentName = 'idle';
        human.headBone = head;
        human.current?.play();
        human.mixer.update(0.1);
        const grounded = skinnedBox(model);
        // +0.025 lift: grounded on idle alone, the walk/run/crouch poses
        // dipped the feet 1-5.5 cm under the floor (audited per character).
        // Idle now floats 2.5 cm, which reads far better than clipping.
        if (grounded) model.position.y -= grounded.min.y - group.position.y - 0.025;
        human.model = model;
        human.baseY = model.position.y;
        human.loaded = true;
        avatar.group.visible = false;
        opts.onHumanLoaded?.(human.bones, model);
      })
      .catch((error) => { console.warn('Human model failed to load', characterId, error); });
  }

  let lastTime = 0;
  // Pack-character (Storm/Skeleton, and the stand-in while a human loads)
  // grounding: the pack rig idles with its soles ~4.2 cm above the origin
  // (audited cycle minY 0.042 idle / 0.041 walk / 0.048 run), and the
  // squat crouch pose now lands its soles at the same height, so one
  // constant -0.044 offset grounds every state. Crouch-walking still
  // uses walk-cycle + squash (the held pose would glide), with the
  // offset raised to compensate the squash scaling the sole height.
  let packY = -0.044;
  let packScaleY = 1;
  return {
    group,
    legPivots: [],
    armPivots: [],
    updateAnimation(time, moving, sprinting, crouching, dancing = false, emote = null) {
      const delta = Math.min(0.05, Math.max(0, time - lastTime));
      lastTime = time;
      // Game.js only reports sprinting && crouching together during the
      // crouch-slide (sprint is disabled while crouching otherwise), so
      // that combination is the slide: hold the sneak pose through it
      // instead of slow-walking at slide speed.
      const sliding = sprinting && crouching && moving;
      if (human.loaded && human.mixer) {
        // Crouch-walking reuses the walk cycle slowed down; the held sneak
        // pose is for crouching still and for sliding. No group squash:
        // the pose crouches.
        const wantedName = sliding || (crouching && !moving) ? 'sneak_pose'
          : sprinting && moving ? 'run'
          : moving ? 'walk' : 'idle';
        const wanted = human.actions[wantedName];
        if (wanted) {
          wanted.timeScale = wantedName === 'walk'
            ? (crouching ? CLIP_TIME_SCALE.crouchWalk : CLIP_TIME_SCALE.walk)
            : wantedName === 'run' ? CLIP_TIME_SCALE.run : 1;
          if (wanted !== human.current) {
            const fade = CLIP_FADE_SECONDS[wantedName] ?? 0.2;
            wanted.reset();
            // Phase-sync walk<->run so the stride continues instead of
            // restarting at frame 0 mid-step (foot pop through the fade).
            const locomotion = ['walk', 'run'];
            if (human.current && locomotion.includes(wantedName)
              && locomotion.includes(human.currentName)) {
              const from = human.current.getClip().duration;
              const to = wanted.getClip().duration;
              wanted.time = ((human.current.time % from) / from) * to;
            }
            wanted.fadeIn(fade).play();
            human.current?.fadeOut(fade);
            human.current = wanted;
            human.currentName = wantedName;
          }
        }
        // The held sneak pose grounds ~4 cm lower than idle/walk (audited
        // feet at -0.02..-0.06 m), so lift the model smoothly into it.
        const liftTarget = human.currentName === 'sneak_pose' ? 0.02 : 0;
        human.lift += (liftTarget - human.lift) * Math.min(1, delta * 6);
        if (human.model) human.model.position.y = human.baseY + human.lift;
        human.mixer.update(delta);
        // Idle life: the X Bot idle clip is near-frozen (hips/head move
        // ~1 mm over the 2.5 s loop, audited), so layer a small breathing
        // pitch and slow head look on top, faded by idleBlend. Mixamo
        // bone-local X is pitch, Y is twist (verified headlessly).
        const idleTarget = human.currentName === 'idle' ? 1 : 0;
        human.idleBlend += (idleTarget - human.idleBlend)
          * Math.min(1, delta * 4);
        if (human.idleBlend > 0.01) {
          if (human.spine) {
            human.spine.rotation.x += Math.sin(time * 1.7) * 0.02 * human.idleBlend;
          }
          if (human.headBone) {
            human.headBone.rotation.y += Math.sin(time * 0.5) * 0.08 * human.idleBlend;
            human.headBone.rotation.x += Math.sin(time * 1.7 + 0.6) * 0.012 * human.idleBlend;
          }
        }
        // Party dance (v0.31.0): bounce + arm waves + sway layered on
        // the idle clip, blended so starting/stopping is smooth.
        human.danceBlend += ((dancing ? 1 : 0) - human.danceBlend) * Math.min(1, delta * 5);
        if (human.danceBlend > 0.01) {
          const b = human.danceBlend;
          const beat = time * Math.PI * 2 * 2; // ~2 Hz party beat
          if (human.model) human.model.position.y += Math.abs(Math.sin(beat)) * 0.09 * b;
          const armL = human.bones.LeftArm; const armR = human.bones.RightArm;
          const foreL = human.bones.LeftForeArm; const foreR = human.bones.RightForeArm;
          if (armL) armL.rotation.z += (Math.sin(beat) * 0.9 - 0.7) * b;
          if (armR) armR.rotation.z += (-Math.sin(beat) * 0.9 + 0.7) * b;
          if (foreL) foreL.rotation.z += Math.cos(beat) * 0.6 * b;
          if (foreR) foreR.rotation.z += -Math.cos(beat) * 0.6 * b;
          if (human.spine) {
            human.spine.rotation.z += Math.sin(beat * 0.5) * 0.16 * b;
            human.spine.rotation.y += Math.sin(beat * 0.5) * 0.22 * b;
          }
          if (human.headBone) human.headBone.rotation.z += Math.sin(beat * 0.5 + 0.4) * 0.14 * b;
        }
        // Emotes (v0.32.0): procedural pose layered on the clip, same
        // bone axes as the party dance. Envelope blends in/out.
        if (human.model) human.model.rotation.y = Math.PI;
        if (emote) {
          const e = emoteEnvelope(emote.progress);
          const t = emote.elapsed;
          const p = emote.progress;
          const armL = human.bones.LeftArm; const armR = human.bones.RightArm;
          const foreL = human.bones.LeftForeArm; const foreR = human.bones.RightForeArm;
          const beat = t * Math.PI * 4;
          const bounce = (amount, rate = 1) => {
            if (human.model) human.model.position.y += Math.abs(Math.sin(beat * rate)) * amount * e;
          };
          switch (emote.id) {
            case 'dance':
              bounce(0.16);
              if (armL) armL.rotation.z += (Math.sin(beat) * 1.3 - 1.0) * e;
              if (armR) armR.rotation.z += (-Math.sin(beat) * 1.3 + 1.0) * e;
              if (foreL) foreL.rotation.z += Math.cos(beat) * 0.9 * e;
              if (foreR) foreR.rotation.z += -Math.cos(beat) * 0.9 * e;
              if (human.spine) human.spine.rotation.y += Math.sin(beat * 0.5) * 0.35 * e;
              break;
            case 'jump':
              if (human.model) human.model.position.y += Math.abs(Math.sin(p * Math.PI * 3)) * 0.42 * e;
              if (armL) armL.rotation.z += -2.5 * e;
              if (armR) armR.rotation.z += 2.5 * e;
              break;
            case 'wave':
              if (armR) armR.rotation.z += 2.7 * e;
              if (foreR) foreR.rotation.z += (0.5 + Math.sin(t * 11) * 0.65) * e;
              if (human.headBone) human.headBone.rotation.z += 0.16 * e;
              bounce(0.04);
              break;
            case 'spin':
              if (human.model) human.model.rotation.y = Math.PI + p * Math.PI * 2;
              if (armL) armL.rotation.z += -1.5 * e;
              if (armR) armR.rotation.z += 1.5 * e;
              bounce(0.09);
              break;
            case 'dab':
              if (armR) armR.rotation.z += 2.5 * e;
              if (foreR) foreR.rotation.z += 0.4 * e;
              if (armL) armL.rotation.z += -0.7 * e;
              if (foreL) foreL.rotation.z += -1.6 * e;
              if (human.headBone) human.headBone.rotation.x += 0.55 * e;
              if (human.spine) { human.spine.rotation.z += 0.3 * e; human.spine.rotation.x += 0.25 * e; }
              break;
            case 'clap': {
              const clap = Math.sin(t * 13) * 0.3;
              if (armL) armL.rotation.z += (1.0 + clap) * e;
              if (armR) armR.rotation.z += (-1.0 - clap) * e;
              if (foreL) foreL.rotation.z += (0.7 + clap) * e;
              if (foreR) foreR.rotation.z += (-0.7 - clap) * e;
              bounce(0.05);
              break;
            }
            case 'bow': {
              const dip = Math.sin(p * Math.PI);
              if (human.spine) human.spine.rotation.x += dip * 0.85;
              if (human.headBone) human.headBone.rotation.x += dip * 0.35;
              if (armL) armL.rotation.z += -0.45 * dip;
              if (armR) armR.rotation.z += 0.45 * dip;
              break;
            }
            case 'heart':
              if (armL) armL.rotation.z += -2.3 * e;
              if (armR) armR.rotation.z += 2.3 * e;
              if (foreL) foreL.rotation.z += 1.25 * e;
              if (foreR) foreR.rotation.z += -1.25 * e;
              if (human.headBone) human.headBone.rotation.z += Math.sin(t * 5) * 0.14 * e;
              bounce(0.1, 0.5);
              break;
            default: break;
          }
        }
        // Forward lean by state, layered on the clip: sprint drives the
        // chest forward, crouch-walking hunches over the slowed walk
        // cycle (the held sneak pose already crouches, so no lean there).
        // Spine bone-local +X pitches forward (verified headlessly: head
        // moved +Z, the model's facing direction, in rest pose).
        const leanTarget = human.currentName === 'run' ? 0.15
          : human.currentName === 'walk' ? (crouching ? 0.32 : 0.045) : 0;
        human.lean += (leanTarget - human.lean) * Math.min(1, delta * 5);
        if (human.spine && Math.abs(human.lean) > 0.001) {
          human.spine.rotation.x += human.lean;
        }
        if (human.headBone) {
          // Counter-pitch so the gaze stays forward through the lean.
          human.headBone.rotation.x -= human.lean * 0.45;
          // Slow look-around while walking upright (stealth scanning);
          // locked forward at sprint and in crouch.
          const scanTarget = human.currentName === 'walk' && !crouching ? 1 : 0;
          human.scanBlend += (scanTarget - human.scanBlend) * Math.min(1, delta * 3);
          if (human.scanBlend > 0.01) {
            human.headBone.rotation.y += Math.sin(time * 0.65) * 0.07 * human.scanBlend;
          }
        }
        return;
      }
      const crouchWalking = crouching && moving && !sliding;
      // Squash scales sole height 0.041 -> 0.033, so crouch-walk sits
      // 1.2 cm higher than the constant offset to keep soles on the floor.
      const targetY = crouchWalking ? -0.032 : -0.044;
      const targetScaleY = crouchWalking ? 0.8 : 1;
      const blend = 1 - Math.exp(-delta * 12);
      packY += (targetY - packY) * blend;
      packScaleY += (targetScaleY - packScaleY) * blend;
      // Pack emotes: whole-body bounce/spin/tilt/bow (no exposed arm rig).
      let emoteY = 0; let emoteRotY = 0; let emoteRotZ = 0; let emoteRotX = 0;
      if (emote) {
        const e = emoteEnvelope(emote.progress);
        const t = emote.elapsed; const p = emote.progress;
        if (emote.id === 'dance') { emoteY = Math.abs(Math.sin(t * Math.PI * 4)) * 0.18 * e; emoteRotZ = Math.sin(t * Math.PI * 2) * 0.2 * e; emoteRotY = Math.sin(t * Math.PI) * 0.5 * e; }
        else if (emote.id === 'jump') emoteY = Math.abs(Math.sin(p * Math.PI * 3)) * 0.45 * e;
        else if (emote.id === 'wave') { emoteY = Math.abs(Math.sin(t * Math.PI * 3)) * 0.06 * e; emoteRotZ = Math.sin(t * 11) * 0.12 * e; }
        else if (emote.id === 'spin') { emoteRotY = p * Math.PI * 2; emoteY = Math.abs(Math.sin(t * Math.PI * 4)) * 0.1 * e; }
        else if (emote.id === 'dab') { emoteRotZ = 0.38 * e; emoteRotX = 0.3 * e; }
        else if (emote.id === 'clap') emoteY = Math.abs(Math.sin(t * Math.PI * 6)) * 0.08 * e;
        else if (emote.id === 'bow') emoteRotX = Math.sin(p * Math.PI) * 0.75;
        else if (emote.id === 'heart') { emoteY = Math.abs(Math.sin(t * Math.PI * 2)) * 0.12 * e; emoteRotZ = Math.sin(t * 5) * 0.14 * e; }
      }
      avatar.group.position.y = packY + (dancing ? Math.abs(Math.sin(time * Math.PI * 4)) * 0.12 : 0) + emoteY;
      avatar.group.scale.y = packScaleY;
      avatar.group.rotation.z = (dancing ? Math.sin(time * Math.PI * 2) * 0.14 : 0) + emoteRotZ;
      avatar.group.rotation.y = (dancing ? Math.sin(time * Math.PI) * 0.35 : 0) + emoteRotY;
      avatar.group.rotation.x = emoteRotX;
      // Same cadence correction as the human clips: the pack walk/run
      // phases imply ~1.3 / ~2.9 m/s against 4.6 / 7.0 m/s ground speed.
      const deltaScale = crouchWalking ? 1.4
        : !moving || crouching ? 1
        : sprinting ? CLIP_TIME_SCALE.run : CLIP_TIME_SCALE.walk;
      avatar.update(delta * deltaScale, {
        moving: sliding ? false : moving,
        sprinting: sprinting && !crouching,
        crouching: crouching && !crouchWalking,
        jumping: false,
      });
    },
    get humanLoaded() { return human.loaded; },
    get bones() { return human.bones; },
    setVisible(visible) { group.visible = visible; },
    setGhost(ghost) {
      group.traverse((object) => {
        if (object.isMesh) {
          const materials = Array.isArray(object.material) ? object.material : [object.material];
          for (const material of materials) {
            material.transparent = ghost;
            material.opacity = ghost ? 0.45 : 1;
          }
        }
      });
    },
  };
}
