# Export tab spec — the MVP's last piece

## Face texture bake (if selfie→texture projection is not already in place)
Project the captured selfie's pixels front-on onto the head's face UV region of a 512×512 canvas,
feather the edges into the currently selected base skin tone, and cache the result as the head's
diffuse `CanvasTexture` on a standard `MeshStandardMaterial`. If a new photo or a skin-tone change
lands, re-bake from the cached projection source.

## Export tab UI
- "Download gta_character.glb" button, disabled with a progress state while baking.
- Inline success ("Downloaded — import into Unity / Unreal / Godot") or a plain failure message.
- Keep the drawer layout consistent with the other tabs; no new images needed.

## Export content (GLTFExporter, binary)
One `.glb` containing: the body at current morph values (height/muscle/weight/skin tone/gender/age),
the conformed head (face ratios applied), the equipped hair and clothing (briefs + default hair minimum),
the game_engine skeleton with its weights, bound as one rigged character.

## Verification
Load the exported `.glb` back into three.js (parse in the viewer or a throwaway scene) and confirm
the mesh count, bone count and one skinned root match what the scene had. List exactly what you
verified in the report. Dispose bake textures/canvases afterwards — mobile hygiene.
Publish and sanity-check the flow at 390x844 before reporting.
