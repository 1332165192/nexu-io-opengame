---
name: scene-lookdev
description: Build or improve the lighting, PBR materials and staging of a 3D scene from a brief, reference, local models or an existing Blender file. Use for believable surfaces, daylight or practical lighting, editable Cycles renders and matching an interactive view to the offline shot.
---

# Scene look development

Start with what the viewer should notice at the intended camera distance. Record three decisions in ordinary language: the subject and its scale, the source that can plausibly light it, and the surface response that sells it. A rainy street, a face next to a window and a ceramic product in a studio need different answers.

## Get an image on screen

With Blender 4.5 LTS on the path, run the included offline study. In the OpenGame checkout or application bundle, the complete skill is in `skills/openmotion-game/scene-lookdev/`. You can also copy that folder on its own. Run the command from inside the skill folder and choose a new output directory. If Blender is installed outside PATH, invoke its executable by full path. Commands below use a POSIX shell; on Windows use the same arguments with the installed Blender executable.

```sh
blender --background --factory-startup --python-exit-code 1 \
  --python scripts/stage.py -- \
  --demo --rig studio --ground --alternate --out ./canister-study
```

This makes an editable `scene.blend`, `hero.png` and a second view. Substitute `--source ./model.glb` for `--demo` to use your asset. For an existing set, use `--source ./set.blend --subject "Hero" --rig keep --keep-camera` to retain its lights, framing and output aspect. Add `--alternate-camera "Side view"` to render a second authored camera in the same run. Select a subject object, parent or collection by name. The starter frames evaluated mesh bounds at the current frame. For a moving subject, inspect its extreme poses as well.

An existing scene may also have linked libraries, videos or simulation caches. Keep those dependencies alongside the delivered project and reopen it from its delivery folder.

Use `studio` for broad controlled reflections, `window` for a directional opening with sky fill, and `practical` for a small warm emitter against a cooler environment. Each is an editable starting setup. On an existing set a replacement rig mutes the previous lamp objects in the output copy. Material emission still contributes. The window starter supplies light; place an actual opening and external scenery if the camera will see through it. For open environments, weather, mixed sources or complex architecture, build the lighting in the scene and choose `keep`.

## Build the set around the shot

1. **Block the camera and depth.** Anchor the hero to a receiver, establish one foreground or side cue, and choose what can be seen beyond the subject. Set scale before beveling edges, picking texture repeats or sizing light sources. For a room, model the opening, jamb depth and a plausible background at its own distance. For a street, establish the horizon and pick which windows or fixtures actually emit.
2. **Choose assets at their viewing distance.** A hero needs silhouette, thickness, contact and natural edge radii. Repeated midground surfaces can share a measured texture set. A background can use simple shapes or a plate as long as camera travel supports it. Use authored, generated or appropriately licensed assets; keep the origin, units, UV scale and included texture maps with the scene. If a generation workflow already supplied a GLB, import it directly.
3. **Light a gray version first.** Move and size the emitter until the shadow direction, penumbra and composition read. In direct sun, use a Sun for parallel shadow rays and an opening or blockers to shape the footprint. With practical lights, put the source at the visible fixture. Establish exposure for the hero and check that the brightest important surface still has shape. Then restore the materials.
4. **Separate surfaces by what they reflect.** Inspect one close-up containing two different materials. A metal edge needs something bright to reflect; a dark woven sleeve needs a broad, subdued response. Give glaze, thread, bare alloy, paint and dirt separate responses where the object calls for them. Scale texture detail by the real material and its projected size. [Material setup and assets](references/materials.md)
5. **Compare the same shot, then move.** Lock frame, exposure and display transform while comparing versions. Check contact, brightest detail, dark-side shape and whether edges stay attached while orbiting or zooming. Render a short moving sample before spending a full animation budget. Inspect pixels at delivery size. Keep the useful camera, lights, materials and packed resources in the editable file. [Offline and interactive checks](references/finish.md)

The sample is a portable starting point for an asset on a stage. For a complete environment, build the set and its motivated sources around the supplied brief, then test that same environment from another camera.
