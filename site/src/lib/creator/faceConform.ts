/**
 * Reshaping the base head to match a measured face.
 *
 * The body is one skinned mesh whose head is driven by the `head` bone, so the
 * vertices we may touch are exactly the ones the head bone owns. Two rules keep
 * it safe:
 *
 *  - The rest positions are cached once. Every reshape is recomputed from those,
 *    never from the last reshape, so dragging in a new selfie cannot accumulate.
 *  - A vertex only moves as much as its head-bone weight says it belongs to the
 *    head. The neck seam sits at weight ~0.5, so those vertices stay put and the
 *    head never detaches from the torso.
 *
 * The deformation itself is a set of soft bands down the face: jawline, cheek
 * width, eye spacing (lateral scale) and nose bridge (forward protrusion).
 */

import type { BufferAttribute, SkinnedMesh } from "three";

import { shapeFactors } from "./faceMetrics";
import type { FaceMetrics } from "./state";

interface Entry {
  mesh: SkinnedMesh;
  position: BufferAttribute;
  normal: BufferAttribute | null;
  restPosition: Float32Array;
  restNormal: Float32Array | null;
  /** Per-vertex head-bone weight, 0..1. */
  headWeight: Float32Array;
}

/** Vertical bands of the face, as a fraction of chin (0) to crown (1). */
const BANDS = {
  // The jaw band sits just above the neck seam so the seam lock keeps it welded
  // while the jaw angle itself still moves.
  jaw: { centre: 0.18, sigma: 0.16 },
  cheek: { centre: 0.34, sigma: 0.15 },
  eye: { centre: 0.44, sigma: 0.1 },
  nose: { centre: 0.26, sigma: 0.12 },
} as const;

/** Seam lock: below this head weight a vertex is part of the neck, not the head. */
const LOCK_LO = 0.5;
const LOCK_HI = 0.85;

/** Where the face plane sits in front of the skull, for the nose protrusion. */
const FACE_PLANE_Z = 0.045;

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function gauss(x: number, centre: number, sigma: number): number {
  const d = (x - centre) / sigma;
  return Math.exp(-0.5 * d * d);
}

export class HeadConform {
  private entries: Entry[] = [];
  private chinY = 0;
  private crownY = 1;
  private applied: FaceMetrics | null = null;

  constructor(meshes: SkinnedMesh[], headBoneName = "head") {
    for (const mesh of meshes) {
      const position = mesh.geometry.getAttribute("position") as BufferAttribute | undefined;
      const skinIndex = mesh.geometry.getAttribute("skinIndex");
      const skinWeight = mesh.geometry.getAttribute("skinWeight");
      if (!position || !skinIndex || !skinWeight) continue;

      const headBone = mesh.skeleton.bones.findIndex((bone) => bone.name === headBoneName);
      if (headBone < 0) continue;

      const count = position.count;
      const headWeight = new Float32Array(count);
      let any = false;
      for (let v = 0; v < count; v++) {
        let sum = 0;
        for (let c = 0; c < 4; c++) {
          if (skinIndex.getComponent(v, c) === headBone) sum += skinWeight.getComponent(v, c);
        }
        headWeight[v] = sum;
        if (sum > LOCK_HI) any = true;
      }
      if (!any) continue;

      this.entries.push({
        mesh,
        position,
        normal: (mesh.geometry.getAttribute("normal") as BufferAttribute | undefined) ?? null,
        restPosition: Float32Array.from(position.array as Float32Array),
        restNormal: null,
        headWeight,
      });
      const last = this.entries[this.entries.length - 1];
      if (last.normal) last.restNormal = Float32Array.from(last.normal.array as Float32Array);
    }

    this.measure();
  }

  get ready(): boolean {
    return this.entries.length > 0;
  }

  /** Chin-to-crown span of the head-weighted vertices, in mesh space. */
  private measure(): void {
    let minY = Infinity;
    let maxY = -Infinity;
    for (const entry of this.entries) {
      const rest = entry.restPosition;
      for (let v = 0; v < entry.headWeight.length; v++) {
        if (entry.headWeight[v] <= LOCK_LO) continue;
        const y = rest[v * 3 + 1];
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
    if (!Number.isFinite(minY) || !Number.isFinite(maxY) || maxY - minY < 1e-4) return;
    this.chinY = minY;
    this.crownY = maxY;
  }

  /**
   * Apply measured proportions, or `null` to put the head back exactly as the
   * asset shipped it. Cheap enough to run on every state change: only the ~4k
   * head vertices are touched.
   */
  apply(metrics: FaceMetrics | null): void {
    if (!this.ready) return;
    if (!metrics && !this.applied) return;
    this.applied = metrics;

    const factors = metrics ? shapeFactors(metrics) : null;
    const span = Math.max(this.crownY - this.chinY, 1e-4);

    for (const entry of this.entries) {
      const { position, normal, restPosition, restNormal, headWeight } = entry;
      const pos = position.array as Float32Array;
      const nrm = normal ? (normal.array as Float32Array) : null;

      for (let v = 0; v < headWeight.length; v++) {
        const i = v * 3;
        const restX = restPosition[i];
        const restY = restPosition[i + 1];
        const restZ = restPosition[i + 2];

        const lock = smoothstep(LOCK_LO, LOCK_HI, headWeight[v]);
        if (lock <= 0) {
          pos[i] = restX;
          pos[i + 1] = restY;
          pos[i + 2] = restZ;
          continue;
        }

        if (!factors) {
          pos[i] = restX;
          pos[i + 1] = restY;
          pos[i + 2] = restZ;
          if (nrm && restNormal) {
            nrm[i] = restNormal[i];
            nrm[i + 1] = restNormal[i + 1];
            nrm[i + 2] = restNormal[i + 2];
          }
          continue;
        }

        const t = Math.min(1, Math.max(0, (restY - this.chinY) / span));

        const gJaw = gauss(t, BANDS.jaw.centre, BANDS.jaw.sigma);
        const gCheek = gauss(t, BANDS.cheek.centre, BANDS.cheek.sigma);
        const gEye = gauss(t, BANDS.eye.centre, BANDS.eye.sigma);
        const gNose = gauss(t, BANDS.nose.centre, BANDS.nose.sigma);

        const lateral =
          1 +
          (factors.jaw - 1) * gJaw +
          (factors.cheek - 1) * gCheek +
          (factors.eyeSpacing - 1) * gEye;

        const scaleX = 1 + (lateral - 1) * lock;
        let scaleZ = 1;
        // Nose bridge: only the part of the face that actually sticks out, and
        // only near the midline, so cheeks and ears keep their depth.
        const u = restX / 0.0835; // -1..1 across the skull
        if (Math.abs(u) < 0.55 && restZ > FACE_PLANE_Z) {
          const forward = smoothstep(FACE_PLANE_Z, 0.09, restZ);
          scaleZ = 1 + (factors.noseBridge - 1) * gNose * forward * lock;
        }

        pos[i] = restX * scaleX;
        pos[i + 1] = restY;
        pos[i + 2] = FACE_PLANE_Z + (restZ - FACE_PLANE_Z) * scaleZ;

        if (nrm && restNormal) {
          // Normals follow the inverse of the scale they were stretched by.
          const nx = restNormal[i] / Math.max(scaleX, 0.25);
          const ny = restNormal[i + 1];
          const nz = restNormal[i + 2] / Math.max(scaleZ, 0.25);
          const length = Math.hypot(nx, ny, nz) || 1;
          nrm[i] = nx / length;
          nrm[i + 1] = ny / length;
          nrm[i + 2] = nz / length;
        }
      }

      position.needsUpdate = true;
      if (normal) normal.needsUpdate = true;
      entry.mesh.geometry.computeBoundingSphere();
    }
  }
}
