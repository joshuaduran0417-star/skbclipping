"""Validation and FFmpeg composition helpers for editor watermark logos."""

import struct

import cv2
import numpy as np

MAX_WATERMARK_BYTES = 3 * 1024 * 1024
MAX_WATERMARK_DIMENSION = 4096
MAX_WATERMARK_PIXELS = 16_000_000
PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"


def sanitize_watermark(contents: bytes) -> bytes:
    if len(contents) > MAX_WATERMARK_BYTES:
        raise ValueError("The logo must be 3 MB or smaller")
    if (
        len(contents) < 33
        or not contents.startswith(PNG_SIGNATURE)
        or contents[12:16] != b"IHDR"
    ):
        raise ValueError("Upload a valid PNG image")
    width, height = struct.unpack(">II", contents[16:24])
    if (
        width <= 0
        or height <= 0
        or width > MAX_WATERMARK_DIMENSION
        or height > MAX_WATERMARK_DIMENSION
        or width * height > MAX_WATERMARK_PIXELS
    ):
        raise ValueError("The logo dimensions are too large")
    image = cv2.imdecode(np.frombuffer(contents, dtype=np.uint8), cv2.IMREAD_UNCHANGED)
    if image is None or image.ndim not in {2, 3}:
        raise ValueError("Upload a valid PNG image")
    if image.ndim == 3 and image.shape[2] not in {3, 4}:
        raise ValueError("Upload a valid PNG image")
    encoded, sanitized = cv2.imencode(".png", image)
    if not encoded:
        raise ValueError("The PNG image could not be processed")
    result = sanitized.tobytes()
    if len(result) > MAX_WATERMARK_BYTES:
        raise ValueError("The processed logo must be 3 MB or smaller")
    return result
