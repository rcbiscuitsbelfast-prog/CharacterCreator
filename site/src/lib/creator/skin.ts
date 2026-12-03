/**
 * Skin tone: a 0..1 slider read as a point on a light-to-deep palette.
 *
 * The skin material's glTF base colour factor already encodes the neutral tone,
 * so the tone is applied as a ratio against the material's own default rather
 * than as an absolute colour. At the default slider position the material is
 * untouched; elsewhere it shifts without crushing the baked texture detail.
 */

import { Color, SRGBColorSpace, type Mesh, type MeshStandardMaterial } from "three";

/** Light to deep, sampled at even slider positions. */
const SKIN_TONES = ["#f4d8c3", "#e9c3a5", "#d6a481", "#b27c58", "#8b5738", "#5c3924"];

export interface SkinTint {
  material: MeshStandardMaterial;
  baseColor: Color;
  defaultTone: Color;
}

export function skinToneAt(t: number): Color {
  const clamped = Math.min(1, Math.max(0, t));
  const scaled = clamped * (SKIN_TONES.length - 1);
  const i = Math.min(SKIN_TONES.length - 2, Math.floor(scaled));
  const f = scaled - i;
  const a = hexToRgb(SKIN_TONES[i]);
  const b = hexToRgb(SKIN_TONES[i + 1]);
  return new Color().setRGB(
    (a[0] + (b[0] - a[0]) * f) / 255,
    (a[1] + (b[1] - a[1]) * f) / 255,
    (a[2] + (b[2] - a[2]) * f) / 255,
    SRGBColorSpace,
  );
}

function hexToRgb(hex: string): [number, number, number] {
  const v = parseInt(hex.slice(1), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

/** Capture the body's own skin material as the reference point for the slider. */
export function prepareSkinTone(meshes: Mesh[]): SkinTint | null {
  for (const mesh of meshes) {
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const material of materials) {
      const mat = material as MeshStandardMaterial;
      if (!mat || mat.name !== "Skin") continue;
      const extras = (mat.userData ?? {}) as { tint?: { default?: string } };
      const defaultTone = new Color().setStyle(extras.tint?.default ?? "#c99a80", SRGBColorSpace);
      return { material: mat, baseColor: mat.color.clone(), defaultTone };
    }
  }
  return null;
}

export function applySkinTone(tint: SkinTint | null, t: number): void {
  if (!tint) return;
  const tone = skinToneAt(t);
  const ratio = [tone.r / tint.defaultTone.r, tone.g / tint.defaultTone.g, tone.b / tint.defaultTone.b];
  tint.material.color.setRGB(
    Math.min(1, tint.baseColor.r * ratio[0]),
    Math.min(1, tint.baseColor.g * ratio[1]),
    Math.min(1, tint.baseColor.b * ratio[2]),
  );
  tint.material.needsUpdate = true;
}
