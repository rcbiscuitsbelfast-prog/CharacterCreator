/**
 * Selfie in, landmarks out.
 *
 * Everything runs on this machine: the wasm runtime and the FaceLandmarker
 * model are served from `public/mediapipe/`, never a CDN, so the photo never
 * leaves the phone.
 */

import type { FaceLandmarker, FaceLandmarkerResult } from "@mediapipe/tasks-vision";

import { measureFace, type FaceMeasurement } from "./faceMetrics";

export const MAX_PHOTO_EDGE = 1024;

const WASM_PATH = "/mediapipe/wasm";
const MODEL_PATH = "/mediapipe/models/face_landmarker.task";

export interface PreparedPhoto {
  /** Downscaled source handed to the landmarker. */
  canvas: HTMLCanvasElement;
  /** JPEG data URL of the same pixels, for the on-screen preview. */
  dataUrl: string;
  width: number;
  height: number;
}

let landmarkerPromise: Promise<FaceLandmarker> | null = null;

/**
 * Decode the file, then redraw it into an offscreen canvas capped at
 * MAX_PHOTO_EDGE on its long side. A 12MP phone photo becomes ~1MP, which keeps
 * both the landmarker and the preview light on a mid-range phone.
 */
export async function preparePhoto(file: File): Promise<PreparedPhoto> {
  const bitmap = await decode(file);
  const scale = Math.min(1, MAX_PHOTO_EDGE / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;

  const context = canvas.getContext("2d");
  if (!context) throw new Error("could not open a 2D canvas");
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  context.drawImage(bitmap, 0, 0, width, height);

  const dataUrl = canvas.toDataURL("image/jpeg", 0.82);
  if ("close" in bitmap) bitmap.close();
  return { canvas, dataUrl, width, height };
}

async function decode(file: File): Promise<ImageBitmap | HTMLImageElement> {
  if (typeof createImageBitmap === "function") {
    try {
      return await createImageBitmap(file, { imageOrientation: "from-image" });
    } catch {
      // Some browsers refuse HEIC/odd JPEGs through createImageBitmap; the
      // <img> path below decodes anything the browser can display.
    }
  }

  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.decoding = "async";
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error("that file is not an image this browser can read"));
      image.src = url;
    });
    return image;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Load (once) and cache the landmarker. GPU first, CPU when that is refused. */
export function loadLandmarker(): Promise<FaceLandmarker> {
  if (!landmarkerPromise) {
    landmarkerPromise = (async () => {
      const { FilesetResolver, FaceLandmarker } = await import("@mediapipe/tasks-vision");
      const vision = await FilesetResolver.forVisionTasks(WASM_PATH);

      const create = (delegate: "GPU" | "CPU") =>
        FaceLandmarker.createFromOptions(vision, {
          baseOptions: { modelAssetPath: MODEL_PATH, delegate },
          runningMode: "IMAGE",
          numFaces: 1,
          outputFaceBlendshapes: false,
          outputFacialTransformationMatrixes: false,
        });

      try {
        return await create("GPU");
      } catch (error) {
        console.warn("face landmarker GPU delegate unavailable, using CPU", error);
        return await create("CPU");
      }
    })().catch((error) => {
      landmarkerPromise = null;
      throw error;
    });
  }
  return landmarkerPromise;
}

export async function detectLandmarks(canvas: HTMLCanvasElement): Promise<FaceLandmarkerResult> {
  const landmarker = await loadLandmarker();
  return landmarker.detect(canvas);
}

/** Full pass: landmarks -> proportions. `null` means no usable face. */
export async function readFace(photo: PreparedPhoto): Promise<FaceMeasurement | null> {
  const result = await detectLandmarks(photo.canvas);
  const landmarks = result.faceLandmarks?.[0];
  if (!landmarks || landmarks.length < 400) return null;
  return measureFace(landmarks, { width: photo.width, height: photo.height });
}
