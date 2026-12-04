# Generate a textured GLB from local weights

From the game Skill directory, run the same command with and without `--plan` to inspect the choice and generate a model. Supply a foreground image and a new output filename. The command probes configured Python interpreters and installed checkpoints offline.

```sh
python3 scripts/local_3d_generate.py front.png boss.glb --back back.png --plan
python3 scripts/local_3d_generate.py front.png boss.glb --back back.png
```

The default prefers Hunyuan3D-2mv and native Hunyuan3D-Paint when both runtimes are available on Apple Silicon with at least 32 GiB unified memory. At 32 to under 48 GiB it uses a 192-cell extraction grid, 20k triangle target and 512px atlas. At 48 GiB and above it uses 256, 40k and 1024px. These are workflow budgets. The bundled Paint worker uses MLX.

On other supported machines, or when Hunyuan is unavailable, the command selects installed TripoSR. It uses a 128-cell grid on CPU and for smaller or unknown memory budgets, or 192 cells on a larger GPU. The CUDA probe measures free memory on the device visible to that interpreter. Below 5.5 GiB free it declines that route. `--fast` prefers TripoSR. `--engine hunyuan` or `--engine triposr` requests that engine explicitly and reports a reason if it cannot run.

## Reference views and texture fusion

Use `--back`, `--left` and `--right` for additional shape references. Hunyuan uses the available views for geometry and Paint. TripoSR reconstructs from the front. The plan lists any extra shape references TripoSR will leave unused.

When texture guides have already been aligned to this mesh's normalized height and orthographic cameras, pass them as `--calibrated-front`, `--calibrated-back`, `--calibrated-left` or `--calibrated-right`. This enables texture fusion for the supplied directions. Pass the yaw, ortho scale and center height used for calibration. Inspect the silhouette and landmarks such as the shoulders and crest before projecting. For example, for a rear guide calibrated at yaw 180, ortho scale 1.18 and center height 0.5:

```sh
python3 scripts/local_3d_generate.py front.png boss-fused.glb --back back.png \
  --calibrated-back rear-aligned.png --yaw 180 --ortho-scale 1.18 --center-z 0.5
```

## Local runtime configuration

- **TripoSR** can run directly from its local source checkout and checkpoint. If an existing `local-image-to-glb/scripts/run.sh` is available, the generator can reuse its front-reference texturing. Set `TRIPOSR_RUNNER` to select a compatible external runner. Install the upstream TripoSR Python dependencies alongside trimesh, SciPy, scikit-image and Pillow. The bundled worker uses CPU marching cubes to extract the sampled field. The runtime root contains `.venv/bin/python` (Windows: `.venv/Scripts/python.exe`), the `triposr` source and `weights/triposr/{config.yaml,model.ckpt}`. Set `TRIPOSR_ROOT` or use an existing `runtime-root` setting under `local-3d-asset-forge` or `local-image-to-glb` in the user config directory. The generator also accepts `TRIPOSR_SOURCE`, `TRIPOSR_PYTHON` and `TRIPOSR_WEIGHTS`. Keep the DINO configuration referenced by the TripoSR tokenizer in the local Hugging Face cache for offline inference. The checkpoint is approximately 1.68 GB. [TripoSR source](https://github.com/VAST-AI-Research/TripoSR)
- **Hunyuan** reads `local-3d-asset-forge/hunyuan.json` in `$XDG_CONFIG_HOME` (default `~/.config`). Use absolute paths. Set `shape_python` (PyTorch), `shape_source` (Tencent checkout), `shape_config` and `shape_weights` (2mv YAML and FP16 checkpoint). Set `paint_python` (MLX environment), `paint_root` (Hunyuan3D-Swift's `python/paint`) and `paint_weights` (v2.0 Paint directory containing UNet and VAE weights/configs). Existing configurations may also supply `adaptive_source` for the Abstract3D shape decoder. The two stages use about 8.76 GB of local weights. [2mv weights](https://huggingface.co/tencent/Hunyuan3D-2mv) · [Paint weights](https://huggingface.co/tencent/Hunyuan3D-2/tree/main/hunyuan3d-paint-v2-0) · [MLX implementation](https://github.com/ZimengXiong/Hunyuan3D-Swift/tree/292331f/python/paint)
- **Calibrated fusion** uses the bundled projection worker and Blender (on PATH, set via `BLENDER_BIN`, or in the existing forge Blender configuration). It tests visibility against the mesh before writing the color atlas. The optional legacy TripoSR front-reference workflow can use an installed forge optimizer to combine its materials before projection; set `LOCAL_3D_FORGE_RUNNER` to point to its `forge.sh`. Without that optimizer the bundled TripoSR worker creates one atlas directly.

For higher detail in one region of an existing mesh, see [Rebuild one part of a mesh](game-local-parts.md).
