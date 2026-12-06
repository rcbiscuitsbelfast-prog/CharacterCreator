/**
 * The character -> one rigged `.glb`.
 *
 * Takes the live scene root and returns bytes; nothing here touches the DOM, so
 * the same writer can run inside the game later. Binary glTF with only visible
 * objects, which is how unequipped hair and clothing stay out of the file.
 *
 * The base body ships 92 MakeHuman morph targets on every mesh. Written out as
 * glTF that is ~28 MB of float deltas — far too much to hand a phone. So the
 * current slider values are baked into the exported positions and normals and
 * the targets are dropped: the file carries the figure exactly as it looks on
 * screen, at a few megabytes. The live scene is restored straight afterwards.
 */

import * as THREE from "three";
import { GLTFExporter } from "three/examples/jsm/exporters/GLTFExporter.js";

export const EXPORT_FILE_NAME = "gta_character.glb";

/** Textures are capped so a phone does not try to pack 4K maps into the GLB. */
const MAX_TEXTURE_SIZE = 1024;

/** Below this an influence is numerical noise, not shape. */
const WEIGHT_EPSILON = 1e-4;

interface Restore {
  mesh: THREE.SkinnedMesh;
  geometry: THREE.BufferGeometry;
  morphAttributes: THREE.BufferGeometry["morphAttributes"];
  influences: number[] | undefined;
  dictionary: Record<string, number> | undefined;
  positions: Float32Array;
  normals: Float32Array | null;
}

export async function exportCharacter(root: THREE.Object3D): Promise<ArrayBuffer> {
  const restores = bakeMorphs(root);

  try {
    const exporter = new GLTFExporter();
    const result = await exporter.parseAsync(root, {
      binary: true,
      onlyVisible: true,
      maxTextureSize: MAX_TEXTURE_SIZE,
      includeCustomExtensions: false,
    });

    if (!(result instanceof ArrayBuffer)) throw new Error("exporter did not return binary glTF");
    return result;
  } finally {
    for (const restore of restores) restoreMorphs(restore);
  }
}

/** Fold every mesh's current morph influences into its vertex positions. */
function bakeMorphs(root: THREE.Object3D): Restore[] {
  const restores: Restore[] = [];

  root.traverse((object) => {
    const mesh = object as THREE.SkinnedMesh;
    if (!mesh.isSkinnedMesh) return;

    const geometry = mesh.geometry;
    const targets = geometry.morphAttributes?.position;
    if (!targets?.length) return;

    const position = geometry.getAttribute("position") as THREE.BufferAttribute | undefined;
    if (!position) return;

    const influences = mesh.morphTargetInfluences ?? [];
    const restore: Restore = {
      mesh,
      geometry,
      morphAttributes: geometry.morphAttributes,
      influences: mesh.morphTargetInfluences,
      dictionary: mesh.morphTargetDictionary,
      positions: Float32Array.from(position.array as Float32Array),
      normals: null,
    };

    const normal = geometry.getAttribute("normal") as THREE.BufferAttribute | undefined;
    const normalTargets = geometry.morphAttributes?.normal;
    if (normal && normalTargets?.length) {
      restore.normals = Float32Array.from(normal.array as Float32Array);
    }

    const pos = position.array as Float32Array;
    const nrm = normal?.array as Float32Array | undefined;

    for (let t = 0; t < targets.length; t++) {
      const weight = influences[t] ?? 0;
      if (Math.abs(weight) < WEIGHT_EPSILON) continue;

      const delta = targets[t].array as Float32Array;
      for (let i = 0; i < pos.length; i++) pos[i] += delta[i] * weight;

      const normalDelta = normalTargets?.[t]?.array as Float32Array | undefined;
      if (nrm && normalDelta) {
        for (let i = 0; i < nrm.length; i++) nrm[i] += normalDelta[i] * weight;
      }
    }

    position.needsUpdate = true;
    if (normal) normal.needsUpdate = true;
    geometry.morphAttributes = {};
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    mesh.morphTargetInfluences = [];
    mesh.morphTargetDictionary = {};

    restores.push(restore);
  });

  return restores;
}

function restoreMorphs(restore: Restore): void {
  const { geometry } = restore;
  const position = geometry.getAttribute("position") as THREE.BufferAttribute | undefined;
  const normal = geometry.getAttribute("normal") as THREE.BufferAttribute | undefined;

  if (position) {
    (position.array as Float32Array).set(restore.positions);
    position.needsUpdate = true;
  }
  if (normal && restore.normals) {
    (normal.array as Float32Array).set(restore.normals);
    normal.needsUpdate = true;
  }

  geometry.morphAttributes = restore.morphAttributes;
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();

  restore.mesh.morphTargetInfluences = restore.influences;
  restore.mesh.morphTargetDictionary = restore.dictionary;
}
