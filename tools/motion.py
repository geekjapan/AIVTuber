import json
import sys

sys.path.insert(0, "upstream/live2d-add-motion-sample-web-ui/tools")
from gen_motions import curve, motion

frames = json.load(sys.stdin)
parameters = {
    "AngleX": "yaw", "AngleY": "pitch", "AngleZ": "roll",
    "EyeLOpen": "left", "EyeROpen": "right", "MouthOpenY": "mouth",
    "MouthForm": "smile", "BrowLY": "brow", "BrowRY": "brow", "Breath": "breath",
}
curves = [
    curve("Param" + name, [(i / 30, frame[key]) for i, frame in enumerate(frames)], smooth=True)
    for name, key in parameters.items()
]
json.dump(motion((len(frames) - 1) / 30, curves), sys.stdout, allow_nan=False)
