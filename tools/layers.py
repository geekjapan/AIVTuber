import json
from pathlib import Path
import subprocess
import sys

from PIL import Image

if len(sys.argv) != 3:
    raise SystemExit("npm run layers -- <image or optimized directory> <new output directory>")

source = Path(sys.argv[1]).resolve(strict=True)
output = Path(sys.argv[2]).resolve()
if source.is_file():
    root = Path(__file__).resolve().parents[1] / "upstream/see-through"
    script = (root / "inference/scripts/inference_psd.py").resolve(strict=True)
    output.mkdir(parents=True)
    subprocess.run([sys.executable, "-B", script, "--srcp", source, "--save_dir", output,
                    "--tblr_split"], check=True, cwd=root)
    source = output / source.stem / "optimized"
else:
    if output.exists():
        raise SystemExit("Choose a new output directory")

info = json.loads((source / "info.json").read_text(encoding="utf-8"))
height, width = info["frame_size"]
parts = info["parts"]
roles = {"face": "face", "mouth": "mouth", "nose": "nose", "hairf": "hair_front", "hairb": "hair_back"}
for side in ("l", "r"):
    for name, role in [("eyewhite-", "eye"), ("irides-", "iris"), ("eyelash-", "lash"), ("eyebrow-", "brow")]:
        if name + side in parts:
            roles[name + side] = role + "_" + side.upper()
    if "eyewhite-" + side not in parts:
        roles["eye" + side] = "eye_" + side.upper()
    if "eyebrow-" + side not in parts:
        roles["brow" + side] = "brow_" + side.upper()

layers = {tag: role for tag, role in roles.items() if tag in parts}
missing = {"face", "mouth", "eye_L", "eye_R"} - set(layers.values())
if missing:
    raise SystemExit("Missing separate layers: " + ", ".join(sorted(missing)))
body = [tag for tag in ("neck", "neckwear", "topwear", "handwear", "bottomwear") if tag in parts]
if not 0 < max(width, height) <= 4096 or min(width, height) <= 0 or width * height * (len(layers) + bool(body)) > 96_000_000:
    raise SystemExit("Invalid or oversized canvas for Iki")

target = output / "layers"
target.mkdir(parents=True)


def export(role, tags):
    canvas = Image.new("RGBA", (width, height))
    for tag in tags:
        x, y, right, bottom = parts[tag]["xyxy"]
        with Image.open(source / (tag + ".png")) as image:
            if not (0 <= x < right <= width and 0 <= y < bottom <= height) or image.size != (right-x, bottom-y):
                raise ValueError(f"Invalid bounds for {tag}")
            canvas.alpha_composite(image.convert("RGBA"), (x, y))
    canvas.save(target / (role + ".png"))


for tag, role in layers.items():
    export(role, [tag])
if body:
    export("body", sorted(body, key=lambda t: parts[t]["depth_median"], reverse=True))
print(target)
