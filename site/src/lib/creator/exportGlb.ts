/**
 * The character -> one rigged `.glb`.
 *
 * Takes the live scene root and returns bytes; nothing here touches the DOM, so
 * the same writer can run inside the game later. Binary glTF with only visible
 * objects, which is how unequipped hair and clothing stay out of the file.
 */

import type { Object3D } from "three";
import { GLTFExporter } from "three/examples/jsm/exporters/GLTFExporter.js";

export const EXPORT_FILE_NAME = "gta_character.glb";

/** Textures are capped so a phone does not try to pack 4K maps into the GLB. */
const MAX_TEXTURE_SIZE = 1024;

export async function exportCharacter(root: Object3D): Promise<ArrayBuffer> {
  const exporter = new GLTFExporter();
  const result = await exporter.parseAsync(root, {
    binary: true,
    onlyVisible: true,
    maxTextureSize: MAX_TEXTURE_SIZE,
    includeCustomExtensions: false,
  });

  if (!(result instanceof ArrayBuffer)) throw new Error("exporter did not return binary glTF");
  return result;
}
