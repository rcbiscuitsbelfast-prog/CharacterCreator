/**
 * The GTA IV grade: one desaturate / contrast / sepia pass over every diffuse
 * colour, plus the era's flat, low-shine material response.
 *
 * Grading happens at the source and exactly once per image — the shipped
 * albedos when a mesh is installed, and the player's photos when they are first
 * projected. The face and outfit bakes only ever read already-graded pixels, so
 * nothing is graded twice and a re-bake on a slider drag costs no extra grade.
 */

import {
  Color,
  SRGBColorSpace,
  type Material,
  type MeshStandardMaterial,
  type Object3D,
  type Texture,
} from "three";

/** Every material ends up this dull: no wet highlights on a 2008 console. */
export const GRADE_ROUGHNESS = 0.65;
export const GRADE_METALNESS = 0.05;

/**
 * The eye materials are the one exception. A flat 0.65 on the cornea spreads the
 * light out until the catch-light vanishes, and an eye with no highlight reads
 * dead on a character whose whole point is a real face. They keep a glossy
 * response and are only desaturated with everything else.
 */
const EYE_ROUGHNESS: Record<string, number> = {
  cornea: 0.04,
  eye: 0.18,
  iris: 0.22,
};

/** The roughness a material keeps instead of the grade's, if it is an eye part. */
function eyeRoughness(material: Material): number | null {
  const name = (material.name || "").trim().toLowerCase();
  return Object.prototype.hasOwnProperty.call(EYE_ROUGHNESS, name) ? EYE_ROUGHNESS[name] : null;
}

/** Fraction of the original saturation kept. */
const SATURATION = 0.66;
/** Contrast about mid grey. */
const CONTRAST = 1.1;
/** Sepia bias: warm the reds, pull the blues down. */
const WARMTH: readonly [number, number, number] = [1.07, 1.0, 0.88];
/** Shadow lift in bytes: the era's washed-out black floor. */
const LIFT = 5;

/** The grade, on one sRGB colour in 0..255. */
function gradeRGB(r: number, g: number, b: number, out: [number, number, number]): void {
  const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;

  let nr = luma + (r - luma) * SATURATION;
  let ng = luma + (g - luma) * SATURATION;
  let nb = luma + (b - luma) * SATURATION;

  nr = (nr - 128) * CONTRAST + 128;
  ng = (ng - 128) * CONTRAST + 128;
  nb = (nb - 128) * CONTRAST + 128;

  out[0] = nr * WARMTH[0] + LIFT;
  out[1] = ng * WARMTH[1] + LIFT;
  out[2] = nb * WARMTH[2] + LIFT;
}

/** Grade an RGBA byte buffer in place; alpha is left alone. */
export function gradePixels(data: Uint8ClampedArray): void {
  const out: [number, number, number] = [0, 0, 0];
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    gradeRGB(data[i], data[i + 1], data[i + 2], out);
    // Uint8ClampedArray rounds and clamps on assignment.
    data[i] = out[0];
    data[i + 1] = out[1];
    data[i + 2] = out[2];
  }
}

/** Source image -> its graded canvas. Cached, so each image is graded once. */
const gradedImages = new WeakMap<object, HTMLCanvasElement>();

/**
 * A graded copy of any drawable image (canvas, bitmap, `<img>`). The source is
 * never modified, and repeat calls for the same source return the same canvas.
 */
export function gradedImage(
  source: CanvasImageSource & { width: number; height: number },
): HTMLCanvasElement | null {
  const key = source as unknown as object;
  const cached = gradedImages.get(key);
  if (cached) return cached;

  const width = Math.round(source.width);
  const height = Math.round(source.height);
  if (!(width > 0) || !(height > 0)) return null;

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return null;

  try {
    context.drawImage(source, 0, 0);
  } catch {
    // Not drawable (a data texture, a tainted image): leave it as it is.
    return null;
  }

  const image = context.getImageData(0, 0, width, height);
  gradePixels(image.data);
  context.putImageData(image, 0, 0);

  gradedImages.set(key, canvas);
  return canvas;
}

/** Graded copy of a canvas, falling back to the canvas itself. */
export function gradedCanvas(source: HTMLCanvasElement): HTMLCanvasElement {
  return gradedImage(source) ?? source;
}

/** Textures already swapped onto a graded image. */
const gradedTextures = new WeakSet<Texture>();

/** Replace a diffuse texture's image with its graded copy, once. */
export function gradeTexture(texture: Texture | null | undefined): void {
  if (!texture || gradedTextures.has(texture)) return;
  gradedTextures.add(texture);

  const image = texture.image as ({ width?: number; height?: number } & CanvasImageSource) | null;
  if (!image || typeof image.width !== "number" || typeof image.height !== "number") return;

  const canvas = gradedImage(image as CanvasImageSource & { width: number; height: number });
  if (!canvas) return;

  texture.image = canvas;
  texture.needsUpdate = true;
}

/** Grade a material's base colour factor, which is held linear. */
function gradeColor(color: Color): void {
  const srgb = color.clone().convertLinearToSRGB();
  const byte = (v: number) => Math.min(1, Math.max(0, v)) * 255;
  const out: [number, number, number] = [0, 0, 0];
  gradeRGB(byte(srgb.r), byte(srgb.g), byte(srgb.b), out);
  color.setRGB(out[0] / 255, out[1] / 255, out[2] / 255, SRGBColorSpace);
}

/** Materials already graded, so a re-install never grades one twice. */
const gradedMaterials = new WeakSet<Material>();

/** Grade one material: its diffuse, and the era's low-shine response. */
export function gradeMaterial(material: Material): void {
  if (gradedMaterials.has(material)) return;
  gradedMaterials.add(material);

  const standard = material as MeshStandardMaterial;
  if (typeof standard.roughness === "number") {
    standard.roughness = eyeRoughness(material) ?? GRADE_ROUGHNESS;
  }
  if (typeof standard.metalness === "number") standard.metalness = GRADE_METALNESS;

  if (standard.map) gradeTexture(standard.map);
  // The base-colour factor is part of the diffuse too: for these assets it is
  // the dominant tint (garment and hair albedos are near-white detail maps).
  if (standard.color) gradeColor(standard.color);
}

/** Grade every material under an object — body, hair or garment. */
export function gradeObject(root: Object3D): void {
  root.traverse((object) => {
    const mesh = object as Object3D & { material?: Material | Material[] };
    if (!mesh.material) return;
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const material of materials) if (material) gradeMaterial(material);
  });
}
