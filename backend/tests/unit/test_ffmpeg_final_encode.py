from src.media.common import FINAL_VIDEO_CRF, FINAL_VIDEO_PRESET
from src.media.ffmpeg import build_final_video_encode_args


def test_final_clip_encode_uses_faster_preset_without_changing_quality_target():
    args = build_final_video_encode_args()

    assert FINAL_VIDEO_PRESET == "veryfast"
    assert args[args.index("-preset") + 1] == "veryfast"
    assert args[args.index("-crf") + 1] == str(FINAL_VIDEO_CRF)
