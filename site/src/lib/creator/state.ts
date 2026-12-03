/**
 * The whole character as one serialisable object.
 *
 * Everything the creator shows is a reader of this: the viewer applies it, the
 * UI edits it, and (later) the GLB / recipe exporters read it. Nothing about the
 * character lives in React component props.
 *
 * Shape follows the game merge contract's "recipe JSON": unipolar 0..1 morphs
 * and manifest ids for the worn items.
 */

export type MorphKey =
  | "height"
  | "muscle"
  | "weight"
  | "skin_tone"
  /** 0 = female, 1 = male (MakeHuman `gender_female` / `gender_male` macros). */
  | "gender"
  /** 0 = child, 0.5 = adult, 1 = old (`age_child` / `age_old` macros). */
  | "age";

export type CharacterMorphs = Record<MorphKey, number>;

/** Manifest item ids per slot. `null` means the slot is empty. */
export interface CharacterEquipped {
  hair: string | null;
  underwear: string | null;
  top: string | null;
  bottom: string | null;
  feet: string | null;
}

/**
 * Scale-free face proportions read from a selfie. The viewer conforms the head
 * mesh from these; the exporter and the recipe carry them forward.
 */
export interface FaceMetrics {
  jaw: number;
  cheek: number;
  eyeSpacing: number;
  noseBridge: number;
}

export interface FaceData {
  metrics: FaceMetrics;
  /** Where the face sat in the prepared photo, in pixels (for projection). */
  box: { x: number; y: number; w: number; h: number };
}

export interface CharacterState {
  version: 1;
  /** Base body asset id (matches `public/models/<base>.glb`). */
  base: string;
  morphs: CharacterMorphs;
  equipped: CharacterEquipped;
  /** `null` until a selfie has been measured. */
  face: FaceData | null;
}

export const MORPH_KEYS: MorphKey[] = [
  "height",
  "muscle",
  "weight",
  "skin_tone",
  "gender",
  "age",
];

export const DEFAULT_STATE: CharacterState = {
  version: 1,
  base: "base_body",
  // Reference default: the male macro, adult, mid build.
  morphs: { height: 0.5, muscle: 0.5, weight: 0.5, skin_tone: 0.35, gender: 1, age: 0.5 },
  equipped: {
    // Default outfit: briefs + a short style, so the figure is never nude.
    hair: "short02",
    underwear: "briefs",
    top: null,
    bottom: null,
    feet: null,
  },
  face: null,
};

export function cloneState(state: CharacterState): CharacterState {
  return {
    version: 1,
    base: state.base,
    morphs: { ...state.morphs },
    equipped: { ...state.equipped },
    face: state.face
      ? { metrics: { ...state.face.metrics }, box: { ...state.face.box } }
      : null,
  };
}

export function withFace(state: CharacterState, face: FaceData | null): CharacterState {
  const next = cloneState(state);
  next.face = face ? { metrics: { ...face.metrics }, box: { ...face.box } } : null;
  return next;
}

export function withMorph(state: CharacterState, key: MorphKey, value: number): CharacterState {
  const next = cloneState(state);
  next.morphs[key] = Math.min(1, Math.max(0, value));
  return next;
}

/** Apply a preset's partial morphs in one step (sliders stay editable after). */
export function withMorphs(state: CharacterState, values: Partial<CharacterMorphs>): CharacterState {
  const next = cloneState(state);
  for (const [key, value] of Object.entries(values) as [MorphKey, number][]) {
    if (typeof value !== "number" || Number.isNaN(value)) continue;
    next.morphs[key] = Math.min(1, Math.max(0, value));
  }
  return next;
}

export function withEquipped(
  state: CharacterState,
  slot: keyof CharacterEquipped,
  id: string | null,
): CharacterState {
  const next = cloneState(state);
  next.equipped[slot] = id;
  return next;
}
