import json
from pathlib import Path
import subprocess
import sys
import tempfile

from PIL import Image

with tempfile.TemporaryDirectory() as directory:
    root = Path(directory)
    src = root / "optimized"
    src.mkdir()
    boxes = {
        "face": (15, 15, 145, 150), "eyewhite-l": (92, 60, 128, 77),
        "eyewhite-r": (32, 60, 68, 77), "mouth": (67, 110, 93, 115),
    }
    parts = {name: {"xyxy": box} for name, box in boxes.items()}
    for tag, (x, y, right, bottom) in boxes.items():
        Image.new("RGBA", (right-x, bottom-y), "white").save(src / (tag + ".png"))
    info = {"frame_size": [180, 160], "parts": parts}
    (src / "info.json").write_text(json.dumps(info))
    command = [sys.executable, "-B", "tools/layers.py", src, root / "out"]
    subprocess.run(command, check=True)
    with Image.open(root / "out/layers/eye_L.png") as eye:
        assert eye.size == (160, 180)
        assert eye.getbbox() == boxes["eyewhite-l"]
    assert subprocess.run(command, capture_output=True).returncode != 0
    del parts["mouth"]
    (src / "info.json").write_text(json.dumps(info))
    command[-1] = root / "incomplete"
    assert "mouth" in subprocess.run(command, capture_output=True, text=True).stderr
