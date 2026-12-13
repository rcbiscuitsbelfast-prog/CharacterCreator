/**
 * Selfie pixels -> the head's diffuse texture.
 *
 * The photo is projected front-on: every triangle of the face (head-weighted,
 * forward-facing) is rasterised into the mesh's own UV space, so it lands in the
 * right place whatever the atlas layout is. The result is feathered into the
 * shipped skin albedo tinted by the current skin-tone slider, and bound as a
 * plain 512x512 `CanvasTexture` on the standard `MeshStandardMaterial` — no
 * custom shader, so it survives a glTF round trip.
 *
 * Two layers, cached separately:
 *  - the projection (photo pixels + a blurred alpha mask), rebuilt only when the
 *    photo or the face shape changes;
 *  - the base skin (albedo x slider tint) plus the projection composited on top,
 *    rebuilt whenever the tone changes. Dragging the tone slider only pays for
 *    the cheap second step.
 */

import {
  CanvasTexture,
  LinearSRGBColorSpace,
  SRGBColorSpace,
  type BufferAttribute,
  type MeshStandardMaterial,
  type SkinnedMesh,
  type Texture,
} from "three";

import { gradedImage } from "./grade";
import type { FaceData } from "./state";

export const FACE_TEXTURE_SIZE = 512;

/** Chin -> hairline as a fraction of the chin -> crown span of the head. */
const HAIRLINE_FRACTION = 0.78;
/** Vertices this far forward of the skull centre are the face. */
const FACE_FRONT_Z = 0.045;
/** Head-bone weight above which a vertex counts as head, not neck. */
const HEAD_WEIGHT_MIN = 0.5;
/** Soft edge, in texture pixels, between the photo and the base skin. */
const FEATHER_PX = 8;
/** How much of the photo wins at full mask. Keeps a little of the base tone. */
const PROJECTION_STRENGTH = 0.94;

/** The prepared selfie canvas, shared by the Face tab and the baker. */
let facePhoto: HTMLCanvasElement | null = null;
let facePhotoVersion = 0;

export function setFacePhoto(canvas: HTMLCanvasElement | null): void {
  facePhoto = canvas;
  facePhotoVersion++;
}

export function hasFacePhoto(): boolean {
  return Boolean(facePhoto);
}

interface Projection {
  canvas: HTMLCanvasElement;
  key: string;
}

export class FaceBaker {
  private mesh: SkinnedMesh;
  private material: MeshStandardMaterial;
  private originalMap: Texture | null;
  private texture: CanvasTexture | null = null;
  private projection: Projection | null = null;
  private appliedKey = "";

  constructor(mesh: SkinnedMesh, material: MeshStandardMaterial) {
    this.mesh = mesh;
    this.material = material;
    this.originalMap = material.map ?? null;
  }

  get baked(): boolean {
    return this.texture !== null;
  }

  /** Re-derive the texture for this face + tone, or drop it when there is none. */
  apply(face: FaceData | null, skinTone: number): void {
    const photo = facePhoto;
    const key = face && photo ? `${projectionKey(face)}|${skinTone.toFixed(3)}` : "none";

    if (key !== this.appliedKey) {
      this.appliedKey = key;
      if (face && photo) {
        try {
          this.bake(face, photo);
        } catch (error) {
          console.warn("face texture bake failed", error);
          this.dropTexture();
        }
      } else {
        this.dropTexture();
      }
    }

    // applySkinTone() runs just before us on every state change, so re-assert
    // the binding: a baked map carries the tone itself, so the colour factor
    // has to be neutral while it is in place.
    const map = this.texture ?? this.originalMap;
    if (this.material.map !== map) {
      this.material.map = map;
      this.material.needsUpdate = true;
    }
    if (this.texture) this.material.color.setRGB(1, 1, 1, LinearSRGBColorSpace);
  }

  dispose(): void {
    this.dropTexture();
    this.projection = null;
  }

  private dropTexture(): void {
    if (this.texture) {
      this.texture.dispose();
      this.texture = null;
    }
    if (this.material.map !== this.originalMap) {
      this.material.map = this.originalMap;
      this.material.needsUpdate = true;
    }
  }

  // ------------------------------------------------------------------- bake

  private bake(face: FaceData, photo: HTMLCanvasElement): void {
    const size = FACE_TEXTURE_SIZE;

    // The shader's own product, map x material.color, done in a canvas: the
    // shipped albedo multiplied by the slider's tint.
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("could not open a 2D canvas");

    context.fillStyle = "#c99a80";
    context.fillRect(0, 0, size, size);
    const albedo = this.originalMap?.image as CanvasImageSource | undefined;
    if (albedo) {
      try {
        context.drawImage(albedo, 0, 0, size, size);
      } catch {
        // A texture that cannot be drawn (compressed, tainted) leaves the fill.
      }
    }

    const tint = this.material.color;
    context.globalCompositeOperation = "multiply";
    context.fillStyle = `rgb(${toByte(tint.r)} ${toByte(tint.g)} ${toByte(tint.b)})`;
    context.fillRect(0, 0, size, size);
    context.globalCompositeOperation = "source-over";

    const projection = this.projectionFor(face, photo, size);
    if (projection) context.drawImage(projection, 0, 0);

    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    // glTF UVs have their origin top-left, so the canvas rows run with v.
    texture.flipY = false;
    texture.needsUpdate = true;

    this.texture?.dispose();
    this.texture = texture;
  }

  /** The photo layer, rebuilt only when the photo or the face shape changes. */
  private projectionFor(
    face: FaceData,
    photo: HTMLCanvasElement,
    size: number,
  ): HTMLCanvasElement | null {
    const key = projectionKey(face);
    if (this.projection?.key === key) return this.projection.canvas;

    const canvas = projectFace(this.mesh, face, photo, size);
    this.projection = canvas ? { canvas, key } : null;
    return canvas;
  }
}

function projectionKey(face: FaceData): string {
  const { x, y, w, h } = face.box;
  const { jaw, cheek, eyeSpacing, noseBridge } = face.metrics;
  return [facePhotoVersion, x, y, w, h, jaw, cheek, eyeSpacing, noseBridge]
    .map((v) => (typeof v === "number" ? v.toFixed(3) : String(v)))
    .join(":");
}

function toByte(linear: number): number {
  const c = Math.min(1, Math.max(0, linear));
  const srgb = c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  return Math.round(srgb * 255);
}

/**
 * Rasterise the face triangles into UV space, sampling the photo front-on.
 * Returns an RGBA canvas whose alpha is the feathered mask.
 */
function projectFace(
  mesh: SkinnedMesh,
  face: FaceData,
  photo: HTMLCanvasElement,
  size: number,
): HTMLCanvasElement | null {
  const geometry = mesh.geometry;
  const position = geometry.getAttribute("position") as BufferAttribute | undefined;
  const uv = geometry.getAttribute("uv") as BufferAttribute | undefined;
  const skinIndex = geometry.getAttribute("skinIndex") as BufferAttribute | undefined;
  const skinWeight = geometry.getAttribute("skinWeight") as BufferAttribute | undefined;
  if (!position || !uv || !skinIndex || !skinWeight) return null;

  const headBone = mesh.skeleton.bones.findIndex((bone) => bone.name === "head");
  if (headBone < 0) return null;

  const count = position.count;
  const headWeight = new Float32Array(count);
  for (let v = 0; v < count; v++) {
    let sum = 0;
    for (let c = 0; c < 4; c++) {
      if (skinIndex.getComponent(v, c) === headBone) sum += skinWeight.getComponent(v, c);
    }
    headWeight[v] = sum;
  }

  // Chin -> crown span of the head, and the face half-width at cheek level, both
  // read from the live (already conformed) positions.
  let chinY = Infinity;
  let crownY = -Infinity;
  for (let v = 0; v < count; v++) {
    if (headWeight[v] <= HEAD_WEIGHT_MIN) continue;
    const y = position.getY(v);
    if (y < chinY) chinY = y;
    if (y > crownY) crownY = y;
  }
  if (!Number.isFinite(chinY) || crownY - chinY < 1e-3) return null;
  const span = crownY - chinY;

  let halfWidth = 0;
  for (let v = 0; v < count; v++) {
    if (headWeight[v] <= HEAD_WEIGHT_MIN) continue;
    if (position.getZ(v) < FACE_FRONT_Z) continue;
    const t = (position.getY(v) - chinY) / span;
    if (t < 0.1 || t > 0.5) continue;
    const ax = Math.abs(position.getX(v));
    if (ax > halfWidth) halfWidth = ax;
  }
  if (halfWidth < 1e-3) return null;

  const { x: boxX, y: boxY, w: boxW, h: boxH } = face.box;
  if (boxW < 1 || boxH < 1) return null;

  const scaleX = boxW / (2 * halfWidth);
  const scaleY = boxH / (span * HAIRLINE_FRACTION);
  const photoCx = boxX + boxW / 2;
  const photoBottom = boxY + boxH;

  // The selfie is graded here, once, before it is sampled: the projection then
  // carries the grade and the composite below is never graded again.
  const graded = gradedImage(photo) ?? photo;
  const photoWidth = graded.width;
  const photoHeight = graded.height;
  const photoContext = graded.getContext("2d", { willReadFrequently: true });
  if (!photoContext) return null;
  const source = photoContext.getImageData(0, 0, photoWidth, photoHeight).data;

  const photoBuf = new Uint8ClampedArray(size * size * 3);
  const mask = new Float32Array(size * size);

  const index = geometry.getIndex();
  const triangles = index ? index.count / 3 : count / 3;

  for (let t = 0; t < triangles; t++) {
    const a = index ? index.getX(t * 3) : t * 3;
    const b = index ? index.getX(t * 3 + 1) : t * 3 + 1;
    const c = index ? index.getX(t * 3 + 2) : t * 3 + 2;

    if (headWeight[a] <= HEAD_WEIGHT_MIN || headWeight[b] <= HEAD_WEIGHT_MIN || headWeight[c] <= HEAD_WEIGHT_MIN) continue;
    if (position.getZ(a) < FACE_FRONT_Z || position.getZ(b) < FACE_FRONT_Z || position.getZ(c) < FACE_FRONT_Z) continue;

    // Triangle corners: in texture space, and where they land in the photo.
    const ax = uv.getX(a) * size;
    const ay = uv.getY(a) * size;
    const bx = uv.getX(b) * size;
    const by = uv.getY(b) * size;
    const cx = uv.getX(c) * size;
    const cy = uv.getY(c) * size;

    const paX = photoCx + position.getX(a) * scaleX;
    const paY = photoBottom - (position.getY(a) - chinY) * scaleY;
    const pbX = photoCx + position.getX(b) * scaleX;
    const pbY = photoBottom - (position.getY(b) - chinY) * scaleY;
    const pcX = photoCx + position.getX(c) * scaleX;
    const pcY = photoBottom - (position.getY(c) - chinY) * scaleY;

    const area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
    if (Math.abs(area) < 1e-6) continue;

    const minX = Math.max(0, Math.floor(Math.min(ax, bx, cx)));
    const maxX = Math.min(size - 1, Math.ceil(Math.max(ax, bx, cx)));
    const minY = Math.max(0, Math.floor(Math.min(ay, by, cy)));
    const maxY = Math.min(size - 1, Math.ceil(Math.max(ay, by, cy)));

    for (let py = minY; py <= maxY; py++) {
      const fy = py + 0.5;
      for (let px = minX; px <= maxX; px++) {
        const fx = px + 0.5;
        const w0 = ((bx - fx) * (cy - fy) - (cx - fx) * (by - fy)) / area;
        if (w0 < -0.002) continue;
        const w1 = ((cx - fx) * (ay - fy) - (ax - fx) * (cy - fy)) / area;
        if (w1 < -0.002) continue;
        const w2 = 1 - w0 - w1;
        if (w2 < -0.002) continue;

        const su = w0 * paX + w1 * pbX + w2 * pcX;
        const sv = w0 * paY + w1 * pbY + w2 * pcY;
        if (su < boxX || su >= boxX + boxW || sv < boxY || sv >= boxY + boxH) continue;

        const sx = Math.min(photoWidth - 1, Math.max(0, Math.round(su)));
        const sy = Math.min(photoHeight - 1, Math.max(0, Math.round(sv)));
        const si = (sy * photoWidth + sx) * 4;
        const di = (py * size + px) * 3;

        photoBuf[di] = source[si];
        photoBuf[di + 1] = source[si + 1];
        photoBuf[di + 2] = source[si + 2];
        mask[py * size + px] = 1;
      }
    }
  }

  const alpha = feather(mask, size, FEATHER_PX);
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d");
  if (!context) return null;

  const image = context.createImageData(size, size);
  const data = image.data;
  for (let i = 0, p = 0; i < size * size; i++, p += 4) {
    const m = alpha[i] * PROJECTION_STRENGTH;
    if (m <= 0.004) continue;
    const j = i * 3;
    data[p] = photoBuf[j];
    data[p + 1] = photoBuf[j + 1];
    data[p + 2] = photoBuf[j + 2];
    data[p + 3] = Math.round(m * 255);
  }
  context.putImageData(image, 0, 0);
  return canvas;
}

/** Box-blur the hard mask into a soft edge, two separable passes each way. */
export function feather(mask: Float32Array, size: number, radius: number): Float32Array {
  const a = new Float32Array(mask);
  const b = new Float32Array(mask.length);
  for (let pass = 0; pass < 2; pass++) {
    blurAxis(a, b, size, radius, true);
    blurAxis(b, a, size, radius, false);
  }
  return a;
}

function blurAxis(
  src: Float32Array,
  dst: Float32Array,
  size: number,
  radius: number,
  horizontal: boolean,
): void {
  const span = radius * 2 + 1;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let sum = 0;
      for (let k = -radius; k <= radius; k++) {
        const sx = horizontal ? Math.min(size - 1, Math.max(0, x + k)) : x;
        const sy = horizontal ? y : Math.min(size - 1, Math.max(0, y + k));
        sum += src[sy * size + sx];
      }
      dst[y * size + x] = sum / span;
    }
  }
}
