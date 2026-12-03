/**
 * One-tap starting points for the Body & Hair tab.
 *
 * Asset reality (see AUDIT.md §5 and the staged `base_body.glb`): there is a
 * single body mesh with all 92 MakeHuman macro targets on it — no second female
 * or child base. So every preset here is a combination of morph weights on that
 * one mesh: `gender_*` for sex, `age_*` for child/old proportions, `height_*`,
 * `muscle_*`, `weight_*` for build. The breast macros are driven by gender x age
 * in `morphs.ts`, not by these presets.
 *
 * Limits that follow from that, worth knowing when tuning:
 * - "Kid" is the MakeHuman `age_child` macro on an adult-authored mesh, so head
 *   and torso proportions read as a child but hair and clothing do not rescale.
 * - "Old man" is `age_old` alone — posture, skin sag and hand shape, but the base
 *   texture has no wrinkles or grey hair, so it reads more "gaunt" than "elderly".
 * - "Woman" is `gender_female` plus the gated breast macros; hips/shoulders follow
 *   the macro, not a separately sculpted female base.
 *
 * Values are unipolar 0..1 like the rest of the state, so a preset is just a
 * partial morph set applied in one commit — the sliders stay live afterwards.
 */

import type { CharacterMorphs, MorphKey } from "./state";

export interface Preset {
  id: string;
  label: string;
  /** Only the axes this preset owns; everything else is left as it was. */
  morphs: Partial<CharacterMorphs>;
  /** Axes the chip's selected state depends on (defaults to all of `morphs`). */
  match?: MorphKey[];
}

/** Who the figure starts as: sex, age, rough build and tone. */
export const START_PRESETS: Preset[] = [
  {
    id: "man",
    label: "Man",
    match: ["gender", "age"],
    morphs: { gender: 1, age: 0.5, height: 0.55, muscle: 0.55, weight: 0.5, skin_tone: 0.35 },
  },
  {
    id: "woman",
    label: "Woman",
    match: ["gender", "age"],
    morphs: { gender: 0, age: 0.5, height: 0.42, muscle: 0.35, weight: 0.45, skin_tone: 0.35 },
  },
  {
    id: "old-man",
    label: "Old man",
    match: ["gender", "age"],
    morphs: { gender: 1, age: 0.92, height: 0.4, muscle: 0.3, weight: 0.45, skin_tone: 0.28 },
  },
  {
    id: "kid",
    label: "Kid",
    match: ["gender", "age"],
    morphs: { gender: 1, age: 0.08, height: 0.3, muscle: 0.4, weight: 0.4, skin_tone: 0.4 },
  },
];

/** Build-only shortcuts; they keep whoever the figure already is. */
export const BUILD_PRESETS: Preset[] = [
  { id: "slim", label: "Slim", morphs: { muscle: 0.35, weight: 0.12 } },
  { id: "heavy", label: "Heavy", morphs: { muscle: 0.5, weight: 0.9 } },
  { id: "tall", label: "Tall", morphs: { height: 0.92 } },
  { id: "short", label: "Short", morphs: { height: 0.08 } },
  { id: "muscular", label: "Muscular", morphs: { muscle: 0.9, weight: 0.55 } },
];

/**
 * A preset reads as selected while the axes it is identified by still match.
 * "Start from" chips only compare sex and age, so picking a build afterwards
 * keeps "Kid" lit (it is still the same kid, just a heavier one) while the
 * build chips track the build axes they set.
 */
export function isPresetActive(preset: Preset, morphs: CharacterMorphs): boolean {
  const keys = preset.match ?? (Object.keys(preset.morphs) as MorphKey[]);
  return keys.every((key) => Math.abs((morphs[key] ?? 0) - (preset.morphs[key] ?? 0)) < 0.02);
}
