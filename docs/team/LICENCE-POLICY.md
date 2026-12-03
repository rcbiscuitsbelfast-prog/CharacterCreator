# Gritface — licence policy (team rule)

Owner direction (2026-11-26): where a licence restricts us, build our own version, using the
licensed version as a guide.

## What the upstream repo's own notes say

Source: `CharacterCreator/LICENSE-NOTES.md` and `output/asset_licenses.json` (kblood/CharacterCreator).

| Part | Licence | What it means for us |
|---|---|---|
| `output/*.glb` — base body, morph targets, `game_engine` rig and weights | **CC0 1.0** | Free for closed and commercial use, no attribution. Our character assets are **not** restricted. |
| Face/breast/macro morph targets, eyes, teeth, tongue, hair, clothing | **CC0 1.0** | Same — safe to ship. |
| `web/*.js` (the browser runtime), `blender/*.py` (the build scripts) | **GPL-3.0-or-later** | Copyleft. Copying this code into our app makes our app a combined work under GPL-3. |

## The rule for this team

1. **Assets: use them.** The `.glb` files and morph targets are CC0. No rewrite needed, no
   attribution required. Keep `public/models/` as it is.
2. **Runtime code: ours, written from scratch.** Never copy, paste, port line-by-line, or vendor
   `CharacterCreator/web/*.js` or `blender/*.py` into `/home/team/shared/site`. Do not `npm install`
   or otherwise bundle the upstream repo.
3. **Read it for facts only.** Bone names, morph-target names, the `clothing.json` / `hair.json`
   manifest schema and the rig conventions are facts about the data, not protected expression —
   learn them, then write our own implementation in React + three.
4. **Our stack is clean.** three.js (MIT), three-projected-material (MIT) and
   `@mediapipe/tasks-vision` (Apache-2.0) impose no copyleft on our app.
5. **Design work is original.** All UI, iconography, guides and the visual identity are the
   designer's own work.

## Known limit

Reading GPL code and re-deriving it closely can still produce a derivative work. The safe practice
is the one above: understand the data formats, own the architecture. This is a working engineering
policy, not legal advice; if the business takes outside investment or ships commercially at scale,
get a lawyer's read before signing anything.
