# Asset sourcing — confirmed findings (lead scoping pass, 2026-12-03)

## Primary source: MakeHuman community asset packs (SAME ecosystem as our base)
- Index: https://static.makehumancommunity.org/assets/assetpacks.html — 67 pack pages
- Licence, per MakeHuman's own licence page (static.makehumancommunity.org/about/license.html):
  "All core assets are shared under Creative Commons, CC0 … no payment, no copyright notices, no
  attribution." (Code is GPL/AGPL — assets are CC0. Same split as our upstream repo.)
- Downloads: direct zips, no login. Pattern: https://files.makehumancommunity.org/asset_packs/<pack>/<pack>_cc0.zip
  (verified: skins01_cc0.zip → HTTP 200, application/zip, 104 MB; files2.makehumancommunity.org mirrors it)
- Pack page example: https://static.makehumancommunity.org/assets/assetpacks/skins01.html

## Pack list mapped to our gaps (from the index)
- Skins 01/02/03 — CC0 skin packs (natural female, natural male, non-natural) → better/more skin tones
- Hair 01/02/03 + system_hair_materials01 → many more hairstyles (+ hair colour materials)
- Bodyparts 04/05/06 → beards, moustaches, nails (upstream shipped NO beard: said community ones were CC-BY)
- Eyebrows 01, Eyelashes 01 → facial detail for old/character faces
- Shirts 01–03, Pants 01–03, Shoes 01–03, Skirts 01–02, Dress 01–03, Suits 01–03, Hats 01–04,
  Glasses 01–02, Gloves 01, Masks 01–02, Underwear 01–04 → full wardrobe for the Outfit tab
- Arms 01, Cheek 01, Ears 01, Hands 01, Nose 01 (2023-08-18 "realistic deformation packs") →
  morph-target detail, likely helps old-face gauntness
- Faceunits 01, Visemes 01/02, Hair editor, Poses 01/02 → expression morphs (future face sliders)
- Equipment 01–03, Animal 01–04 → lower priority
- makehuman_system_assets → the core pack (our base came from this)

## What the deep sweep (designer) must do
1. For each gap pack above: open its pack page, record exact licence text + item count + zip size.
2. Style-fit verdict per pack against our semi-realistic 2008-era look (preview images on pack pages).
3. Flag any pack NOT CC0 (some community packs may be CC-BY) — keep CC0-only for shipping.
4. Deliverable: /home/team/shared/ASSET-SOURCING.md shortlist with per-pack: licence, URL, size,
   gap filled, style verdict, and rough import effort (.mhclo → glb conversion is the engineer's job;
   note which packs need conversion vs ship-ready).
5. Walls: pack pages are static, no sign-in expected. If one appears, skip + note it — do not stop.

## Secondary sources (if MakeHuman packs fall short — check licence per item, CC0 only)
- Quaternius (quaternius.com) — CC0 packs, but stylized low-poly; style mismatch likely, verify
- Blender Studio open-movie assets — check per-project licence (CC0 vs CC-BY varies)
- OpenGameArt.org — filter licence=CC0, quality varies
- Poly Haven (polyhaven.com) — CC0, mostly props/textures; check for skin/wrinkle textures
- Sketchfab — has CC0 filter but needs sign-in to download → skip, list for owner if needed
- AVOID: Mixamo (not redistributable), MB-Lab (AGPL-derived), anything "editorial use only"
