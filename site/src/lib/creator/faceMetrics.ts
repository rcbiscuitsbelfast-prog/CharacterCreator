/**
 * Photo -> face proportions.
 *
 * MediaPipe gives 478 landmarks in normalised image space. This module turns the
 * handful that describe bone structure into four scale-free ratios, so the same
 * numbers work whether the selfie was shot at arm's length or from a webcam.
 *
 * Ratios are measured against other landmarks on the same face (face width /
 * face height), never against absolute pixels, so no calibration is needed.
 */

import type { FaceMetrics } from "./state";

/** Just the part of a landmark we use; MediaPipe's own type is richer. */
export interface Landmark {
  x: number;
  y: number;
  z?: number;
}

/** Canonical-index face mesh points (the 478-point topology). */
export const LANDMARKS = {
  foreheadTop: 10,
  chinBottom: 152,
  faceRight: 234,
  faceLeft: 454,
  cheekRight: 116,
  cheekLeft: 345,
  jawRight: 172,
  jawLeft: 397,
  eyeOuterRight: 33,
  eyeOuterLeft: 263,
  eyeInnerRight: 133,
  eyeInnerLeft: 362,
  noseBridgeTop: 168,
  noseBase: 2,
} as const;

export interface FaceMeasurement extends FaceMetrics {
  /** Pixel box of the detected face in the prepared photo. */
  box: { x: number; y: number; w: number; h: number };
}

/**
 * Typical adult ratios, measured on frontal faces of the same landmark model.
 * We keep most of the deviation from these: the base mesh is a stock adult, and
 * the point is that the head reads as *you* when you look at it.
 */
export const BASELINE: FaceMetrics = {
  jaw: 0.8,
  cheek: 0.91,
  eyeSpacing: 0.61,
  noseBridge: 0.27,
};

/** How much of a measured deviation the mesh takes on. */
export const RETAIN = 0.85;

/** Guard rails so a bad detection can never wreck the head. */
export const FACTOR_LIMITS: [number, number] = [0.78, 1.3];

export function shapeFactors(metrics: FaceMetrics): FaceMetrics {
  const out = {} as FaceMetrics;
  for (const key of Object.keys(BASELINE) as (keyof FaceMetrics)[]) {
    const measured = Number.isFinite(metrics[key]) ? metrics[key] : BASELINE[key];
    const ratio = measured / BASELINE[key];
    const raw = 1 + (ratio - 1) * RETAIN;
    out[key] = Math.min(FACTOR_LIMITS[1], Math.max(FACTOR_LIMITS[0], raw));
  }
  return out;
}

/** Measure the four proportions from one face-mesh result. */
export function measureFace(
  landmarks: Landmark[],
  size: { width: number; height: number },
): FaceMeasurement | null {
  const point = (index: number) => {
    const p = landmarks[index];
    if (!p) return null;
    return { x: p.x * size.width, y: p.y * size.height };
  };

  const needed = Object.values(LANDMARKS).map(point);
  if (needed.some((p) => !p)) return null;
  const [forehead, chin, faceR, faceL, cheekR, cheekL, jawR, jawL, eyeR, eyeL, _eyeIR, _eyeIL, bridgeTop, noseBase] =
    needed as { x: number; y: number }[];

  const dist = (a: { x: number; y: number }, b: { x: number; y: number }) =>
    Math.hypot(a.x - b.x, a.y - b.y);

  const width = dist(faceR, faceL);
  const height = dist(forehead, chin);
  if (width < 1 || height < 1) return null;

  const metrics: FaceMetrics = {
    jaw: dist(jawR, jawL) / width,
    cheek: dist(cheekR, cheekL) / width,
    eyeSpacing: dist(eyeR, eyeL) / width,
    noseBridge: dist(bridgeTop, noseBase) / height,
  };

  // Pixel bounds of the whole face mesh, for the projection step later.
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of landmarks) {
    const x = p.x * size.width;
    const y = p.y * size.height;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }

  return {
    ...metrics,
    box: { x: minX, y: minY, w: maxX - minX, h: maxY - minY },
  };
}
