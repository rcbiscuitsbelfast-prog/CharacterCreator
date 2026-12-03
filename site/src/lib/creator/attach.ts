/**
 * Attaching manifest items (clothing, hair) to the base body.
 *
 * Each item GLB carries its own copy of the same 53-joint skeleton, so the only
 * way two meshes deform together is to share one skeleton: remap the item's
 * skin indices into the body skeleton's bone order *by bone name*, then bind it
 * against the body's bind matrix and parent it where the body sits.
 */

import {
  type BufferAttribute,
  type Mesh,
  type Object3D,
  PropertyBinding,
  type SkinnedMesh,
} from "three";

export function skinnedParts(root: Object3D): SkinnedMesh[] {
  const out: SkinnedMesh[] = [];
  root.traverse((o) => {
    const mesh = o as SkinnedMesh;
    if (mesh.isSkinnedMesh) out.push(mesh);
  });
  return out;
}

export function bindToBody(mesh: SkinnedMesh, body: SkinnedMesh): void {
  const bodyBones = new Map<string, number>();
  body.skeleton.bones.forEach((bone, i) => bodyBones.set(PropertyBinding.sanitizeNodeName(bone.name), i));

  const remap = mesh.skeleton.bones.map((bone) => {
    const index = bodyBones.get(PropertyBinding.sanitizeNodeName(bone.name));
    if (index === undefined) throw new Error(`bone "${bone.name}" is missing from the body skeleton`);
    return index;
  });

  const skinIndex = mesh.geometry.getAttribute("skinIndex");
  if (skinIndex) {
    for (let v = 0; v < skinIndex.count; v++) {
      for (let c = 0; c < skinIndex.itemSize; c++) {
        const raw = skinIndex.getComponent(v, c);
        skinIndex.setComponent(v, c, remap[raw] ?? 0);
      }
    }
    skinIndex.needsUpdate = true;
  }

  mesh.bind(body.skeleton, body.bindMatrix);
}

/**
 * Re-parent every skinned mesh of an item onto the body's parent, sharing the
 * body skeleton and its local transform (the items are authored in body space).
 */
export function attachPart(part: Object3D, body: SkinnedMesh): SkinnedMesh[] {
  const meshes = skinnedParts(part);
  const parent = body.parent;
  for (const mesh of meshes) {
    mesh.removeFromParent();
    mesh.position.copy(body.position);
    mesh.quaternion.copy(body.quaternion);
    mesh.scale.copy(body.scale);
    mesh.frustumCulled = false;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    bindToBody(mesh, body);
    parent?.add(mesh);
  }
  return meshes;
}

interface ZoneEntry {
  geometry: Mesh["geometry"];
  zones: BufferAttribute | null;
  original: ArrayLike<number> | null;
}

/**
 * Body-zone masking. The body carries a per-vertex `_CCZONE` bitmask; a garment
 * declares the zones it covers, and the triangles fully inside those zones are
 * dropped from the body index so skin never pokes through the garment.
 */
export class BodyZones {
  private entries: ZoneEntry[] = [];

  constructor(meshes: Mesh[]) {
    for (const mesh of meshes) {
      const geometry = mesh.geometry;
      this.entries.push({
        geometry,
        zones: (geometry.getAttribute("_CCZONE") as BufferAttribute | undefined) ?? null,
        original: geometry.index ? geometry.index.array : null,
      });
    }
  }

  setMask(mask: number): void {
    for (const entry of this.entries) {
      const { geometry, zones, original } = entry;
      if (!zones) continue;

      const position = geometry.getAttribute("position");
      if (!position) continue;

      if (mask === 0) {
        geometry.setIndex(original ? (original as unknown as number[]) : null);
        continue;
      }

      const source: ArrayLike<number> =
        original ?? Uint32Array.from({ length: position.count }, (_, i) => i);

      const keep: number[] = [];
      for (let i = 0; i + 2 < source.length; i += 3) {
        const a = source[i];
        const b = source[i + 1];
        const c = source[i + 2];
        const hidden =
          inZone(zones, a, mask) && inZone(zones, b, mask) && inZone(zones, c, mask);
        if (hidden) continue;
        keep.push(a, b, c);
      }
      geometry.setIndex(keep);
    }
  }
}

function inZone(zones: BufferAttribute, vertex: number, mask: number): boolean {
  return (Math.round(zones.getX(vertex)) & mask) !== 0;
}
