/**
 * Slider -> morph-target weights.
 *
 * The base body ships 92 MakeHuman morph targets, all written at weight 1 in the
 * glTF. A declarative table of bipolar axes plus the corrective morphs (which
 * reproduce MakeHuman's multi-linear blend) is what turns a few sliders into a
 * sane figure. Written from the data's own conventions; no runtime code reused.
 */

import type { SkinnedMesh } from "three";
import type { CharacterMorphs, MorphKey } from "./state";

export interface MorphAxis {
  key: Exclude<MorphKey, "skin_tone">;
  label: string;
  neg: string;
  pos: string;
  /** Morph names are capped per side (some macros are stronger than others). */
  scale?: { neg?: number; pos?: number };
}

export const MORPH_AXES: MorphAxis[] = [
  { key: "height", label: "Height", neg: "height_short", pos: "height_tall" },
  { key: "muscle", label: "Muscle", neg: "muscle_min", pos: "muscle_max" },
  { key: "weight", label: "Weight", neg: "weight_min", pos: "weight_max" },
];

/** Targets we drive explicitly, on top of the axes. */
const FIXED_WEIGHTS: Record<string, number> = {
  // The staged GLB defaults every target to 1; these stay at rest.
  proportions_ideal: 0,
  proportions_uncommon: 0,
};

/** Reference defaults for the female-only breast macros (gated by gender x age). */
const BREAST_CUP = 0.35;
const BREAST_FIRM = 0.45;

/** `gender` 0..1 (female..male) -> the two MakeHuman sex macros. */
function sexWeights(gender: number): [male: number, female: number] {
  const g = Math.min(1, Math.max(0, gender));
  return [g, 1 - g];
}

/** `age` 0..1 (child .. adult .. old) -> the two MakeHuman age macros. */
function ageWeights(age: number): [child: number, old: number] {
  const a = Math.min(1, Math.max(0, age));
  return [Math.max(0, 1 - a * 2), Math.max(0, a * 2 - 1)];
}

/** Morphs the app never owns: eye life, physics. Left at rest. */
const UNTOUCHED = /^(blink_|look_|dyn_|bdet_)/;

/** A slider value of 0..1 becomes a bipolar influence of -1..1. */
function bipolar(value: number): number {
  return Math.min(1, Math.max(-1, (value - 0.5) * 2));
}

/**
 * Weight for every morph target name the axes and correctives can reach.
 * Only names the mesh actually has are returned, so a leaner GLB still works.
 */
export function computeWeights(morphs: CharacterMorphs, available: Set<string>): Map<string, number> {
  const base = new Map<string, number>();
  for (const [name, value] of Object.entries(FIXED_WEIGHTS)) base.set(name, value);

  const [male, female] = sexWeights(morphs.gender ?? 1);
  const [child, old] = ageWeights(morphs.age ?? 0.5);
  base.set("gender_male", male);
  base.set("gender_female", female);
  base.set("age_child", child);
  base.set("age_old", old);

  // The breast macros are female-and-adult only (the reference's breast gate):
  // they stay 0 on a male or a child, so no corrective fires there.
  const adultness = 1 - child;
  const gate = female * adultness;
  // Always written, so switching back to a male figure clears them again.
  base.set("breast_cup_max", BREAST_CUP * gate);
  base.set("breast_firm_max", BREAST_FIRM * gate);
  base.set("breast_cup_min", 0);
  base.set("breast_firm_min", 0);

  for (const axis of MORPH_AXES) {
    const v = bipolar(morphs[axis.key] ?? 0.5);
    const neg = v < 0 ? -v * (axis.scale?.neg ?? 1) : 0;
    const pos = v > 0 ? v * (axis.scale?.pos ?? 1) : 0;
    base.set(axis.neg, neg);
    base.set(axis.pos, pos);
  }

  // A very heavy figure is also a soft one. `weight_max` alone only thickens the
  // torso and still reads firm; it is the weight_max x muscle_min pairing that
  // gives the genuinely fat silhouette, so the low-muscle macro is blended in as
  // the weight axis climbs past the middle. It only takes the room the player's
  // own muscle setting leaves, so "Muscular" at full weight is a strongman and
  // not a tug of war between the two sliders.
  const heaviness = Math.min(1, Math.max(0, ((morphs.weight ?? 0.5) - 0.55) / 0.45));
  if (heaviness > 0) {
    const room = 1 - (base.get("muscle_max") ?? 0);
    base.set("muscle_min", Math.max(base.get("muscle_min") ?? 0, heaviness * room));
  }

  const out = new Map<string, number>();
  for (const [name, value] of base) {
    if (available.has(name)) out.set(name, Math.min(1, Math.max(0, value)));
  }

  // Correctives are the product of the two influences they combine:
  // `corr_weight_max__muscle_min` = weight(weight_max) * weight(muscle_min).
  for (const name of available) {
    if (!name.startsWith("corr_")) continue;
    const [a, b] = name.slice(5).split("__");
    if (!a || !b) continue;
    const value = (base.get(a) ?? 0) * (base.get(b) ?? 0);
    if (value > 0) out.set(name, Math.min(1, value));
  }

  return out;
}

/** Every morph the app is allowed to write on this mesh. */
export function ownedNames(mesh: SkinnedMesh): Set<string> {
  const dict = mesh.morphTargetDictionary ?? {};
  const names = new Set<string>();
  for (const name of Object.keys(dict)) {
    if (!UNTOUCHED.test(name)) names.add(name);
  }
  return names;
}

/** Zero every app-owned morph. Call once after load: the GLB ships them all at 1. */
export function resetWeights(mesh: SkinnedMesh): void {
  const inf = mesh.morphTargetInfluences;
  if (!inf) return;
  // Everything, not just the app-owned morphs: the GLB's authored weights are
  // wrong for every target (blink, look and physics included).
  inf.fill(0);
}

/** Write computed weights into the mesh; morphs the app does not own are untouched. */
export function applyWeights(mesh: SkinnedMesh, weights: Map<string, number>): void {
  const inf = mesh.morphTargetInfluences;
  const dict = mesh.morphTargetDictionary;
  if (!inf || !dict) return;
  for (const [name, value] of weights) {
    const i = dict[name];
    if (i === undefined) continue;
    inf[i] = value;
  }
}
