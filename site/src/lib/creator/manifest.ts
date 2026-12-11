/**
 * Asset manifests (`public/models/clothing.json`, `hair.json`).
 *
 * The manifests are the data contract: ids, files, slots and the body zones a
 * garment hides. Files that are not staged are dropped, so the UI only ever
 * offers something the viewer can actually load.
 */

const MODEL_ROOT = "/models";

export interface ClothingItem {
  id: string;
  file: string;
  slot: string;
  mesh?: string;
  label?: Record<string, string>;
  layer?: number;
  hidesBodyZones?: string[];
  sex?: string;
  /** True when a photo of the real garment can be projected onto it. */
  projectable?: boolean;
}

export interface ClothingManifest {
  version?: number;
  slots: string[];
  slotLabels?: Record<string, Record<string, string>>;
  bodyZones: Record<string, number>;
  /** Slots whose items take a clothing photo (top, bottom, shoes). */
  projectableSlots?: string[];
  items: ClothingItem[];
  defaultUnderwear?: Record<string, string[]>;
}

export interface HairStyle {
  id: string;
  file: string;
  mesh?: string;
  label?: Record<string, string>;
}

export interface HairManifest {
  defaultColor?: string;
  styles: HairStyle[];
}

export interface Manifests {
  clothing: ClothingManifest;
  hair: HairManifest;
  /** Hair styles whose .glb is actually staged. */
  hairStyles: HairStyle[];
  /** Clothing items whose .glb is actually staged. */
  clothingItems: ClothingItem[];
}

export function labelOf(entry: { id: string; label?: Record<string, string> }): string {
  return entry.label?.en ?? entry.label?.da ?? entry.id;
}

async function fetchJson<T>(path: string): Promise<T> {
  const res = await fetch(path);
  if (!res.ok) throw new Error(`${path} -> ${res.status}`);
  return (await res.json()) as T;
}

/** A file counts as staged when it exists and is not the app's HTML fallback. */
async function isStaged(file: string): Promise<boolean> {
  try {
    const res = await fetch(`${MODEL_ROOT}/${file}`, { method: "HEAD", cache: "force-cache" });
    if (!res.ok) return false;
    const type = res.headers.get("content-type") ?? "";
    return !type.includes("text/html");
  } catch {
    return false;
  }
}

export async function loadManifests(): Promise<Manifests> {
  const [clothing, hair] = await Promise.all([
    fetchJson<ClothingManifest>(`${MODEL_ROOT}/clothing.json`),
    fetchJson<HairManifest>(`${MODEL_ROOT}/hair.json`),
  ]);

  const [hairFlags, itemFlags] = await Promise.all([
    Promise.all(hair.styles.map((s) => isStaged(s.file))),
    Promise.all(clothing.items.map((i) => isStaged(i.file))),
  ]);

  return {
    clothing,
    hair,
    hairStyles: hair.styles.filter((_, i) => hairFlags[i]),
    clothingItems: clothing.items.filter((_, i) => itemFlags[i]),
  };
}

export function findHair(manifests: Manifests, id: string | null): HairStyle | undefined {
  if (!id) return undefined;
  return manifests.hairStyles.find((s) => s.id === id);
}

export function findClothing(manifests: Manifests, id: string | null): ClothingItem | undefined {
  if (!id) return undefined;
  return manifests.clothingItems.find((i) => i.id === id);
}
