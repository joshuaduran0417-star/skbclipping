import struct

import cv2
import numpy as np
import pytest

from src.editor_watermark import (
    MAX_WATERMARK_BYTES,
    PNG_SIGNATURE,
    sanitize_watermark,
)


def _png():
    encoded, contents = cv2.imencode(
        ".png", np.full((12, 20, 4), (20, 80, 200, 128), dtype=np.uint8)
    )
    assert encoded
    return contents.tobytes()


def test_sanitized_logo_remains_a_transparent_png():
    sanitized = sanitize_watermark(_png())
    image = cv2.imdecode(np.frombuffer(sanitized, dtype=np.uint8), cv2.IMREAD_UNCHANGED)
    assert sanitized.startswith(PNG_SIGNATURE)
    assert image.shape == (12, 20, 4)
    assert np.all(image[:, :, 3] == 128)


@pytest.mark.parametrize(
    "contents",
    [
        b"not an image",
        b"x" * (MAX_WATERMARK_BYTES + 1),
        PNG_SIGNATURE
        + b"\x00\x00\x00\x0dIHDR"
        + struct.pack(">II", 5000, 1)
        + b"\x08\x06\x00\x00\x00\x00\x00\x00\x00",
    ],
)
def test_watermark_rejects_invalid_oversized_and_extreme_images(contents):
    with pytest.raises(ValueError):
        sanitize_watermark(contents)
