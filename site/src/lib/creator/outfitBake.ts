/**
 * Clothing photo -> the garment's diffuse texture.
 *
 * The photo is projected front-on: every triangle of the garment is rasterised
 * into the mesh's own UV space, so it lands in the right place whatever the
 * atlas layout is. Triangles facing away from the camera sample the photo
 * mirrored about the garment's centre line, so the print wraps round the body
 * and meets itself at the silhouette edges instead of showing a bare back.
 *
 * The result is feathered over the garment's shipped albedo tinted by the
 * material's base colour, and bound as a plain `CanvasTexture` on the standard
 * `MeshStandardMaterial` — no custom shader, so it survives the glTF export.
 *
 * Alignment is three numbers the player drags: X, Y and scale, in the same
 * normalised units the UI shows (0..1 across the garment, scale around 1).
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

import { feather } from "./faceBake";
import { gradedImage } from "./grade";

export const OUTFIT_TEXTURE_SIZE = 512;

/** Soft edge, in texture pixels, between the photo and the garment albedo. */
const FEATHER_PX = 6;
/** How much of the photo wins at full mask. */
const PROJECTION_STRENGTH = 0.96;

export interface OutfitAlign {
  /** Photo offset across the garment, -0.5..0.5. */
  x: number;
  /** Photo offset up/down the garment, -0.5..0.5 (positive moves it up). */
  y: number;
  /** Photo size relative to a cover fit, 0.5..2. */
  scale: number;
}

export const DEFAULT_ALIGN: OutfitAlign = { x: 0, y: 0, scale: 1 };

/** Identity of a photo canvas, so the same pixels are never re-read per drag. */
let photoSeq = 0;
const photoIds = new WeakMap<HTMLCanvasElement, number>();

function photoId(photo: HTMLCanvasElement): number {
  let id = photoIds.get(photo);
  if (id === undefined) {
    id = ++photoSeq;
    photoIds.set(photo, id);
  }
  return id;
}

export class OutfitBaker {
  private mesh: SkinnedMesh;
  private material: MeshStandardMaterial;
  private originalMap: Texture | null;
  private texture: CanvasTexture | null = null;
  private projection: { canvas: HTMLCanvasElement; key: string } | null = null;
  private appliedKey = "";

  constructor(mesh: SkinnedMesh, material: MeshStandardMaterial) {
    this.mesh = mesh;
    this.material = material;
    this.originalMap = material.map ?? null;
  }

  /** Project this photo onto the garment, or drop back to the shipped albedo. */
  apply(photo: HTMLCanvasElement | null, align: OutfitAlign): void {
    const key = photo
      ? `${photoId(photo)}|${align.x.toFixed(3)}|${align.y.toFixed(3)}|${align.scale.toFixed(3)}`
      : "none";

    if (key !== this.appliedKey) {
      this.appliedKey = key;
      if (photo) {
        try {
          this.bake(photo, align);
        } catch (error) {
          console.warn("clothing photo projection failed", error);
          this.dropTexture();
        }
      } else {
        this.dropTexture();
      }
    }

    const map = this.texture ?? this.originalMap;
    if (this.material.map !== map) {
      this.material.map = map;
      this.material.needsUpdate = true;
    }
    // The baked canvas already carries the base colour, so the factor goes
    // neutral while it is in place.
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

  private bake(photo: HTMLCanvasElement, align: OutfitAlign): void {
    const size = OUTFIT_TEXTURE_SIZE;

    // The shader's own product, map x material.color, done in a canvas.
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("could not open a 2D canvas");

    const base = toHex(this.material.color);
    context.fillStyle = base;
    context.fillRect(0, 0, size, size);
    const albedo = this.originalMap?.image as CanvasImageSource | undefined;
    if (albedo) {
      try {
        context.drawImage(albedo, 0, 0, size, size);
      } catch {
        // A texture that cannot be drawn (compressed, tainted) leaves the fill.
      }
    }

    const projection = this.projectionFor(photo, align, size);
    if (projection) context.drawImage(projection, 0, 0);

    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    // glTF UVs have their origin top-left, so the canvas rows run with v.
    texture.flipY = false;
    texture.needsUpdate = true;

    this.texture?.dispose();
    this.texture = texture;
  }

  private projectionFor(
    photo: HTMLCanvasElement,
    align: OutfitAlign,
    size: number,
  ): HTMLCanvasElement | null {
    const key = `${photoId(photo)}|${align.x.toFixed(3)}|${align.y.toFixed(3)}|${align.scale.toFixed(3)}`;
    if (this.projection?.key === key) return this.projection.canvas;

    const canvas = projectGarment(this.mesh, photo, align, size);
    this.projection = canvas ? { canvas, key } : null;
    return canvas;
  }
}

function toHex(color: { r: number; g: number; b: number }): string {
  const byte = (linear: number) => {
    const c = Math.min(1, Math.max(0, linear));
    const srgb = c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
    return Math.round(srgb * 255);
  };
  return `rgb(${byte(color.r)} ${byte(color.g)} ${byte(color.b)})`;
}

/**
 * Rasterise the garment's triangles into UV space, sampling the photo front-on.
 * Returns an RGBA canvas whose alpha is the feathered mask, or null when the
 * mesh has nothing to project onto.
 */
function projectGarment(
  mesh: SkinnedMesh,
  photo: HTMLCanvasElement,
  align: OutfitAlign,
  size: number,
): HTMLCanvasElement | null {
  const geometry = mesh.geometry;
  const position = geometry.getAttribute("position") as BufferAttribute | undefined;
  const uv = geometry.getAttribute("uv") as BufferAttribute | undefined;
  if (!position || !uv) return null;

  const count = position.count;
  if (count < 3) return null;

  // The garment's own bounding box, in the body space the items are authored
  // in, is the frame the photo is fitted to.
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let v = 0; v < count; v++) {
    const x = position.getX(v);
    const y = position.getY(v);
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const width = maxX - minX;
  const height = maxY - minY;
  if (!(width > 1e-4) || !(height > 1e-4)) return null;

  const centerX = (minX + maxX) / 2;
  const centerY = (minY + maxY) / 2;

  // The outfit photo is graded here, once, before it is sampled: the projection
  // carries the grade, so a re-bake on a slider drag never grades twice.
  const graded = gradedImage(photo) ?? photo;
  const photoWidth = graded.width;
  const photoHeight = graded.height;
  if (photoWidth < 2 || photoHeight < 2) return null;

  // Cover fit: the garment's box is mapped onto a rect of the photo with the
  // garment's aspect that covers the whole picture, then scaled by the slider.
  const garmentAspect = width / height;
  const rectWidth = Math.max(photoWidth, photoHeight * garmentAspect);
  const uSpan = (rectWidth / photoWidth) * Math.max(0.05, align.scale);
  const vSpan = (rectWidth / garmentAspect / photoHeight) * Math.max(0.05, align.scale);

  const photoContext = graded.getContext("2d", { willReadFrequently: true });
  if (!photoContext) return null;
  const source = photoContext.getImageData(0, 0, photoWidth, photoHeight).data;

  const photoBuf = new Uint8ClampedArray(size * size * 3);
  const mask = new Float32Array(size * size);

  const index = geometry.getIndex();
  const triangles = index ? index.count / 3 : count / 3;

  // Sample coordinates, per vertex, for both sides of the garment: the photo
  // as shot on the front, mirrored across the centre line on the back.
  const sampleX = (x: number, mirrored: boolean): number => {
    const t = (x - centerX) / width;
    const u = 0.5 + align.x + (mirrored ? -t : t) * uSpan;
    return u * photoWidth;
  };
  const sampleY = (y: number): number => {
    const v = 0.5 + align.y - ((y - centerY) / height) * vSpan;
    return v * photoHeight;
  };

  const normal = geometry.getAttribute("normal") as BufferAttribute | undefined;

  for (let t = 0; t < triangles; t++) {
    const a = index ? index.getX(t * 3) : t * 3;
    const b = index ? index.getX(t * 3 + 1) : t * 3 + 1;
    const c = index ? index.getX(t * 3 + 2) : t * 3 + 2;

    // Facing away from the camera means the mirrored copy of the photo.
    let facing = 1;
    if (normal) {
      facing =
        normal.getZ(a) + normal.getZ(b) + normal.getZ(c) < 0 ? -1 : 1;
    } else {
      const area =
        (position.getX(b) - position.getX(a)) * (position.getY(c) - position.getY(a)) -
        (position.getX(c) - position.getX(a)) * (position.getY(b) - position.getY(a));
      facing = area < 0 ? -1 : 1;
    }
    const mirrored = facing < 0;

    // Triangle corners: in texture space, and where they land in the photo.
    const ax = uv.getX(a) * size;
    const ay = uv.getY(a) * size;
    const bx = uv.getX(b) * size;
    const by = uv.getY(b) * size;
    const cx = uv.getX(c) * size;
    const cy = uv.getY(c) * size;

    const paX = sampleX(position.getX(a), mirrored);
    const paY = sampleY(position.getY(a));
    const pbX = sampleX(position.getX(b), mirrored);
    const pbY = sampleY(position.getY(b));
    const pcX = sampleX(position.getX(c), mirrored);
    const pcY = sampleY(position.getY(c));

    const area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
    if (Math.abs(area) < 1e-6) continue;

    const minPx = Math.max(0, Math.floor(Math.min(ax, bx, cx)));
    const maxPx = Math.min(size - 1, Math.ceil(Math.max(ax, bx, cx)));
    const minPy = Math.max(0, Math.floor(Math.min(ay, by, cy)));
    const maxPy = Math.min(size - 1, Math.ceil(Math.max(ay, by, cy)));

    for (let py = minPy; py <= maxPy; py++) {
      const fy = py + 0.5;
      for (let px = minPx; px <= maxPx; px++) {
        const fx = px + 0.5;
        const w0 = ((bx - fx) * (cy - fy) - (cx - fx) * (by - fy)) / area;
        if (w0 < -0.002) continue;
        const w1 = ((cx - fx) * (ay - fy) - (ax - fx) * (cy - fy)) / area;
        if (w1 < -0.002) continue;
        const w2 = 1 - w0 - w1;
        if (w2 < -0.002) continue;

        const su = w0 * paX + w1 * pbX + w2 * pcX;
        const sv = w0 * paY + w1 * pbY + w2 * pcY;
        // Off the photo: leave the garment's own colour showing.
        if (su < 0 || su >= photoWidth || sv < 0 || sv >= photoHeight) continue;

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
  let painted = 0;
  for (let i = 0, p = 0; i < size * size; i++, p += 4) {
    const m = alpha[i] * PROJECTION_STRENGTH;
    if (m <= 0.004) continue;
    painted++;
    const j = i * 3;
    data[p] = photoBuf[j];
    data[p + 1] = photoBuf[j + 1];
    data[p + 2] = photoBuf[j + 2];
    data[p + 3] = Math.round(m * 255);
  }
  if (painted === 0) return null;

  context.putImageData(image, 0, 0);
  return canvas;
}
