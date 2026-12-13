/**
 * One-tap options for the Body & Hair tab, grouped by the axis each one owns.
 *
 * Asset reality (see AUDIT.md §5 and the staged `base_body.glb`): there is a
 * single body mesh with all 92 MakeHuman macro targets on it — no second female
 * or child base. So every option here is a weight on one morph axis of that one
 * mesh: `gender` for sex, `age` for child/adult/old, `weight`, `height`,
 * `muscle`, `skin_tone`. Each group owns exactly one axis, so the chips in a
 * group are mutually exclusive by construction and a chip is lit only while its
 * axis still holds its value.
 *
 * Limits that follow from that, worth knowing when tuning:
 * - "Kid" is the MakeHuman `age_child` macro on an adult-authored mesh, so head
 *   and torso proportions read as a child but hair and clothing do not rescale.
 * - "Old" is `age_old` alone — posture, skin sag and hand shape, but the base
 *   texture has no wrinkles or grey hair, so it reads more "gaunt" than "elderly".
 * - "Woman" is `gender_female` plus the gated breast macros; hips/shoulders follow
 *   the macro, not a separately sculpted female base.
 *
 * Values are unipolar 0..1 like the rest of the state, so an option is just a
 * one-axis morph set applied in one commit — the slider stays live afterwards.
 * Height and muscle stop short of 0/1 because their macros are unscaled
 * (`morphs.ts`), and at full weight they stretch or bloat the figure absurdly.
 */

import type { CharacterMorphs, MorphKey } from "./state";

export interface Preset {
  id: string;
  label: string;
  /** Only the axes this option owns; everything else is left as it was. */
  morphs: Partial<CharacterMorphs>;
  /** Axes the chip's selected state depends on (defaults to all of `morphs`). */
  match?: MorphKey[];
  /** A colour chip instead of a text chip (skin tone). */
  swatch?: string;
}

/** Sex. Binary, so no slider follows it. */
export const GENDER_PRESETS: Preset[] = [
  { id: "man", label: "Man", morphs: { gender: 1 } },
  { id: "woman", label: "Woman", morphs: { gender: 0 } },
];

/** Age. 0.5 is the adult macro at rest; the fine slider is the real control. */
export const AGE_PRESETS: Preset[] = [
  { id: "kid", label: "Kid", morphs: { age: 0.08 } },
  { id: "adult", label: "Adult", morphs: { age: 0.5 } },
  { id: "old", label: "Old", morphs: { age: 0.92 } },
];

/**
 * Build is the weight axis, and it goes further than the old two-chip version:
 * `weight_max` at full weight is MakeHuman's heaviest male macro, so the top of
 * the row is a genuinely fat figure rather than merely "heavy".
 */
export const BUILD_PRESETS: Preset[] = [
  { id: "slim", label: "Slim", morphs: { weight: 0.12 } },
  { id: "average", label: "Average", morphs: { weight: 0.5 } },
  { id: "heavy", label: "Heavy", morphs: { weight: 0.78 } },
  { id: "stout", label: "Stout", morphs: { weight: 0.9 } },
  { id: "massive", label: "Massive", morphs: { weight: 1 } },
];

export const HEIGHT_PRESETS: Preset[] = [
  { id: "short", label: "Short", morphs: { height: 0.28 } },
  { id: "average-height", label: "Average", morphs: { height: 0.5 } },
  { id: "tall", label: "Tall", morphs: { height: 0.72 } },
];

export const MUSCLE_PRESETS: Preset[] = [
  { id: "lean", label: "Lean", morphs: { muscle: 0.2 } },
  { id: "toned", label: "Toned", morphs: { muscle: 0.5 } },
  { id: "muscular", label: "Muscular", morphs: { muscle: 0.85 } },
];

/** Skin tone swatches; the slider beside them is the fine control. */
export const SKIN_PRESETS: Preset[] = [
  { id: "skin-1", label: "Fair", morphs: { skin_tone: 0.08 }, swatch: "#f6dcc8" },
  { id: "skin-2", label: "Light", morphs: { skin_tone: 0.25 }, swatch: "#e9c3a5" },
  { id: "skin-3", label: "Tan", morphs: { skin_tone: 0.35 }, swatch: "#d6a481" },
  { id: "skin-4", label: "Olive", morphs: { skin_tone: 0.6 }, swatch: "#b27c58" },
  { id: "skin-5", label: "Brown", morphs: { skin_tone: 0.78 }, swatch: "#8b5738" },
  { id: "skin-6", label: "Deep", morphs: { skin_tone: 0.95 }, swatch: "#5c3924" },
];

/** The gradient the skin slider track is painted with. */
export const SKIN_TRACK =
  "linear-gradient(to right, #f6dcc8, #e9c3a5, #d6a481, #b27c58, #8b5738, #5c3924)";

/**
 * A chip reads as selected while the axes it is identified by still match, so
 * nudging a slider afterwards clears the highlight instead of lying about it.
 */
export function isPresetActive(preset: Preset, morphs: CharacterMorphs): boolean {
  const keys = preset.match ?? (Object.keys(preset.morphs) as MorphKey[]);
  return keys.every((key) => Math.abs((morphs[key] ?? 0) - (preset.morphs[key] ?? 0)) < 0.02);
}
