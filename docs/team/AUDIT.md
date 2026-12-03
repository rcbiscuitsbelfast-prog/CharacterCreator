# Audit — CharacterCreator reference (`/home/team/shared/CharacterCreator/web/`)

Reference is a GPL-3.0 upstream MakeHuman-based character viewer. Plain ES modules, no bundler
(`index.html` + `<script type="module" src="./main.js">`), three.js r170 from an import map. It is the
behaviour to preserve, not code to copy wholesale — the GPL licence means we re-implement rather than
lift files verbatim into our site.

Files read: `main.js` (821 lines, app wiring/UI), `character.js` (330, slider→morph model + skeleton),
`clothing.js` (280, garment load/bind/zones), `materials.js` (331, shader upgrades).

## 1. Scene setup

- `WebGLRenderer({ antialias: true, preserveDrawingBuffer: params.has('shot') })`, pixel ratio
  `min(devicePixelRatio, 2)`, `toneMapping = THREE.NeutralToneMapping` (keeps picked skin/hair tints close
  to the colour inputs), `shadowMap.enabled = true`, `PCFSoftShadowMap`.
- `scene.background = 0x2a2d34` (dark blue-grey). Environment from `PMREMGenerator.fromScene(new RoomEnvironment(), 0.04)`
  at `environmentIntensity 0.55` — generated IBL, no asset download. This is what makes skin/eyes/hair read.
- Camera: `PerspectiveCamera(35, aspect, 0.05, 50)` at `(0, 1.1, 4)`, `OrbitControls` target `(0, 0.9, 0)`
  (roughly mid-torso of a ~1.8 m figure). Camera presets `setView(name)` (front/side/back/torso/legs/face/…)
  are computed from the live `head` bone world position, so they survive morphs.
- Lights: `HemisphereLight(0xffffff, 0x444455, 0.9)`, key `DirectionalLight(0xfff4e8, 2.2)` at `(2, 3.2, 3)`
  with a tight shadow camera (`left -1.2 … top 2.6`, 1024 map, `bias -0.0004`, `normalBias 0.02`),
  rim `DirectionalLight(0xdde6ff, 0.8)` at `(-2.5, 2.5, -2.5)`, `GridHelper(4, 16)` and a
  `ShadowMaterial({ opacity: 0.28 })` ground plane at `y = 0.001`.
- Body GLB: `base_body.glb` (staged copy: scene → node `Body`, meshes `base`, `Eyebrows`, `Eyelashes`,
  `Eyes` (3 primitives), `Teeth`, `Tongue`; **92 morph targets on every part**, one skin `Armature` with 53
  joints; materials `Skin`, `Eyebrow`, `Eyelash`, `Eye`, `Iris`, `Cornea`, `Teeth`, `Tongue`).
  `body` is the SkinnedMesh named `Body` (fallback: first SkinnedMesh). Every skinned mesh in the file is a
  "part" and gets the same treatment: `frustumCulled = false`, cast/receive shadow.
- Optional sidecars, all fetched with graceful fallback: `base_body.joints.json` (per-morph bone-head offsets,
  see §2), `hair.json`, `clothing.json`, `body_colliders.json`. Our staged `public/models` has `hair.json`
  and `clothing.json` but **no joints sidecar**, so `applySkeleton` cannot be used yet — skeleton stays in bind pose.
- Load order matters and is worth copying: body → material upgrades → morph validation → joints sidecar →
  `update()` (first `applySkeleton` **at rest**, it snapshots the rest pose) → eye/breast rigs → animator →
  hair → cloth → clothing → URL restore → `window.__ready`.

## 2. How morph targets are driven (`character.js`)

- A single flat `values` object (also holds tints and toggles) is the app state. `SLIDERS` is a declarative
  table: each slider has `neg`/`pos` morph-target names (MakeHuman macros `height_short`/`height_tall`,
  face details `face_jaw_width_decr`/`_incr`, …), optional `scale` cap per side, `group` (`body`/`face`/`breast`)
  and a `default`. `gender` is `binary: true`: +1 male / −1 female switch, not a slider.
- `sliderInfluences(values)` turns the bipolar value into weights: `v < 0 → out[neg] = -v * scale.neg`,
  `v > 0 → out[pos] = v * scale.pos`, the inactive side explicitly 0, and everything clamped to −1..1.
  Breast sliders are multiplied by `breastGate(values)` = female weight × adult weight (0 for male/child).
- **Corrective morphs**: `corr_<A>__<B>` = influence(A) × influence(B) for the axis pairs that interact
  (gender×age, weight×muscle, gender×muscle, gender×weight, breast pairs). This reproduces MakeHuman's
  multi-linear blend; without it combined extremes look wrong.
- `applySliders(mesh, values)` writes the weights straight into `mesh.morphTargetInfluences` by looking names up
  in `mesh.morphTargetDictionary`. It touches **only** slider-owned morphs, leaving `blink`/`look`/`dyn_*`
  morphs alone (eye life, breast physics). Unknown names warn once; `corr_|breast_|bdet_|dyn_` are optional so
  older GLBs still work. `validateMorphs(mesh)` reports missing slider targets.
- Every part carries the same 92 targets, so `update()` loops `for (const m of parts) applySliders(m, values)`
  — eyes/brows/lashes/hair follow a wider jaw or bigger ears automatically.
- `applySkeleton(body, joints, values)` then moves the **bones** with the same weights (sidecar offsets summed
  per bone, converted parent-local, bind matrices rebased) so animations pivot around the morphed joints. Order
  in `update()`: morphs → skeleton → animator re-measure → tints → skin uniforms → hair collider recalibration.
- Tints: materials carry glTF extras `{ tint: { gain, default } }` → `material.userData.tint`. Textures are
  normalised to a neutral mean, so `color = tint * gain` keeps texture detail while the average colour equals
  the picked value. `materialRole(name)` maps `Skin|Hair*|Eyebrow|Eyelash|Iris` → `skin|hair|brows|lashes|eyes`.
- `materials.js` swaps glTF materials for `MeshPhysicalMaterial` copies patched with `onBeforeCompile`:
  skin SSS wrap + transmission + pores + areola tone-down (`ccSkin1`), hair root→tip gradient from the
  `_CCHAIR` attribute + optional shoulder capsule collision (`ccHair1…`), cornea catchlight (`ccCornea1`).
  Each sets `customProgramCacheKey`. Upgrades are wrapped in try/catch and keep the plain material on failure.

## 3. How clothing and hair `.glb` bind to the skeleton

- One small GLB per garment (`clothing_<id>.glb`, catalog in `clothing.json`) and per hairstyle
  (`hair_<id>.glb`, manifest `hair.json`), loaded on demand and cached in a `Map`.
- Both use the **same binding path** (`main.js` hair load / `clothing.js` `load()`):
  1. `characterMeshes(glb.scene)` — every `isSkinnedMesh` with morph dictionaries.
  2. `m.removeFromParent()`; copy the body's **local** `position/quaternion/scale`, then `body.parent.add(m)`
     (the garment was authored in the same space as the body in the source .blend).
  3. `bindToSkeleton(m, body.skeleton, body.bindMatrix)` — GLTFLoader gives each skinned mesh its own
     `Skeleton` copy, so the mesh's `skinIndex` values are remapped by **bone name** (with three's
     `sanitizeNodeName` fallback) into the body skeleton's bone order, then `mesh.bind(bodySkeleton, bindMatrix)`.
     One shared skeleton is what makes every part follow sliders, `applySkeleton` and animation together.
     Missing bone names abort the load with a clear error.
  4. `frustumCulled = false`, cast/receive shadow, material upgrades, `visible = false` until worn/shown.
- Garment-specific extras: `userData.ccClothing/ccLayer/ccLayerCollide`; per-material `ccMask` texture index is
  resolved through `gltf.parser.getDependency('texture', idx)` and a `onBeforeCompile` `ccClothMask` patch mixes
  the texel toward `texel * ccSecondary`; back faces use the `tint.lining` fraction; `side = DoubleSide`.
- Coverage: body geometry carries a per-vertex `_CCZONE` bitmask; `applyZones()` rebuilds the body index so
  triangles fully inside hidden zones are dropped (`filterIndex(bodyIndex, attr, hiddenZoneMask(...))`), and
  garments under a higher layer drop the triangles they cover. Garment rules (slots, conflicts, layer) live in
  `clothing_rules.js`; `clothing.json` also gives per-item `hidesBodyZones`, colours, sex and `coveredBy` counts.
- Hair additionally gets `createHairCollider(mesh)`: rest-pose capsule radii calibrated against the hair
  vertices (and the worn garments' back), updated each frame from bone world matrices in mesh-local space.
- Hair switching is just `visible = (id === current)` over the cached meshes; garments re-show + re-tint on
  outfit change. Both call `update()` afterwards so the new meshes get the current morph weights.

## 4. What to reuse, what to change for Gritface

Reuse (re-implemented in our own code):
- The scene/lighting recipe (NeutralToneMapping, RoomEnvironment PMREM, hemisphere + key with a tight shadow
  frustum + rim, dark background) — it already looks like a game character previewer.
- The `SLIDERS` table idea and `sliderInfluences`/`applySliders` pair: declarative, cheap, and it already
  ignores blink/look morphs. Our Body & Hair tab should drive exactly these morph names on the staged
  `base_body.glb` (92 targets are present).
- `bindToSkeleton` by bone name + `body.parent.add()` + copy local transform: the only sane way to attach
  clothing/hair that share the body skeleton. Needed for the Outfit tab.
- `materialRole` + `applyTint` (tint × gain) for skin tone and hair colour, and the `_CCZONE` idea for hiding
  skin under garments.
- Camera framing computed from the live `head` bone (face tab needs it anyway).

Change / do not copy:
- Build system: reference is raw ESM + import map. Ours is TanStack Start + Vite, so the viewer lives in a
  React component with a `useEffect` that owns the renderer/scene and disposes on unmount (StrictMode double
  mount safe), and the GLB path is `/models/base_body.glb` from `public/`.
- UI: the reference builds DOM UI imperatively (`document.createElement` + `<details>` sections, Danish labels).
  Ours is the mobile-first React drawer with large touch targets; keep the state model (`values` object) and
  drive React from it instead of the DOM.
- Reference files are GPL-3.0-or-later: write our own implementations of these mechanisms rather than
  vendoring the files.
- Skip for the MVP: animation clips/animator, breast physics, cloth simulation, eye life, export/share, and the
  full skin/hair shader upgrades. Skin/hair upgrades are the visual polish we want *after* the wizard works.
- `base_body.joints.json` is not staged, so skeleton-follows-morphs is off the table until that sidecar is added;
  morphs still deform the mesh correctly without it.

## 5. Gotcha found in the staged GLB

`public/models/base_body.glb` writes **every one of its 92 morph targets at weight 1** in the glTF
(`meshes[].weights`), so a plain `GLTFLoader` render stacks all MakeHuman macros (male+female, min+max
weight, every corrective, both blink sides, …) into a mangled figure. The reference never sees this because
its first `update()` calls `applySliders` with `defaultValues()`, which overwrites every slider-owned weight.
Our shell therefore zeroes `morphTargetInfluences` on every skinned mesh after load and sets `gender_male = 1`
— the reference default (male macro, everything else 0, so all correctives stay 0). Do the same in the
Body & Hair controller, or the model will look broken again.
