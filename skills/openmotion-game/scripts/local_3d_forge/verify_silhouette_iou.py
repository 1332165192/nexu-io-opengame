"""
Silhouette IoU Gatekeeper for Pixel-Locked Multi-View Painting:
Compares a painted back/side view PNG against the calibrated guide mask/clay PNG.
- Prints exact IoU, mismatch pixels, foreground coverage, and passes/fails against --min-iou (default 0.98).
- Optional --snap-out <out.png> cleans stray near-white halo pixels outside the exact silhouette mask
  while preserving 100% of interior painted pixels!
"""
import argparse
import sys
from pathlib import Path

import numpy as np
from PIL import Image


def load_rgb(path: Path, target_size=None):
    img = Image.open(path).convert('RGB')
    if target_size and img.size != target_size:
        img = img.resize(target_size, Image.Resampling.LANCZOS)
    return img, np.asarray(img, dtype=np.uint8)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('painted_png', help='Painted view PNG (pure white background)')
    parser.add_argument('guide_png', help='Guide mask or clay PNG from render_ortho_guides.py')
    parser.add_argument('--threshold', type=int, default=245, help='RGB threshold below which a pixel counts as foreground')
    parser.add_argument('--min-iou', type=float, default=0.98)
    parser.add_argument('--snap-out', default='', help='Optional output PNG path with outside-mask halo snapped to #FFFFFF')
    args = parser.parse_args()

    guide_img, guide_arr = load_rgb(Path(args.guide_png))
    paint_img, paint_arr = load_rgb(Path(args.painted_png), target_size=guide_img.size)

    g_fg = np.any(guide_arr < args.threshold, axis=2)
    p_fg = np.any(paint_arr < args.threshold, axis=2)

    inter = int(np.logical_and(g_fg, p_fg).sum())
    union = int(np.logical_or(g_fg, p_fg).sum())
    iou = inter / max(1, union)
    outside = int(np.logical_and(p_fg, ~g_fg).sum())
    missing = int(np.logical_and(g_fg, ~p_fg).sum())

    print(
        f"SILHOUETTE_CHECK painted={Path(args.painted_png).name} guide={Path(args.guide_png).name} "
        f"IoU={iou:.4f} inter={inter} union={union} outside_px={outside} missing_px={missing}"
    )

    if args.snap_out:
        out_arr = paint_arr.copy()
        out_arr[~g_fg] = 255
        out_path = Path(args.snap_out)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        Image.fromarray(out_arr).save(out_path)
        print(f"SNAPPED clean mask -> {out_path}")

    if iou < args.min_iou:
        print(f"FAIL: IoU {iou:.4f} < required {args.min_iou:.4f}. Re-align or re-paint view before fusion.", file=sys.stderr)
        sys.exit(2)


if __name__ == '__main__':
    main()
