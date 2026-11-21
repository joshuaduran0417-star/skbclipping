"""Gaming layout geometry against the fixtures shared with the frontend (spec 024)."""

import copy
import json
from pathlib import Path

import pytest
from pydantic import ValidationError

from src.gaming.layout import GamingLayoutConfig, GamingLayoutError, compute_layout

FIXTURES_DIR = Path(__file__).resolve().parents[3] / "shared" / "fixtures" / "gaming-layout"
FIXTURE_PATHS = sorted(FIXTURES_DIR.glob("*.json"))


def _load(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def _assert_even_inside(rect: dict, bounds_w: int, bounds_h: int) -> None:
    for value in rect.values():
        assert isinstance(value, int) and not isinstance(value, bool)
        assert value % 2 == 0
    assert rect["x"] >= 0 and rect["y"] >= 0
    assert rect["x"] + rect["width"] <= bounds_w
    assert rect["y"] + rect["height"] <= bounds_h


def test_there_are_twelve_fixtures():
    # The original ten plus the two odd-offset cases added in round 2.
    assert len(FIXTURE_PATHS) == 12


@pytest.mark.parametrize("path", FIXTURE_PATHS, ids=lambda p: p.stem)
def test_fixture_matches_expected_layout(path):
    fixture = _load(path)
    assert fixture["name"] == path.stem
    config = GamingLayoutConfig.model_validate(fixture["config"])
    result = compute_layout(fixture["source"]["width"], fixture["source"]["height"], config)
    assert result == fixture["expect"]


@pytest.mark.parametrize("path", FIXTURE_PATHS, ids=lambda p: p.stem)
def test_every_rectangle_is_even_and_inside_its_bounds(path):
    fixture = _load(path)
    config = GamingLayoutConfig.model_validate(fixture["config"])
    source = fixture["source"]
    result = compute_layout(source["width"], source["height"], config)

    assert result["caption_y"] % 2 == 0
    canvas = result["canvas"]
    for region in (result["camera"], result["gameplay"]):
        _assert_even_inside(region["area"], canvas["width"], canvas["height"])
        _assert_even_inside(region["image"], canvas["width"], canvas["height"])
        _assert_even_inside(region["crop"], source["width"], source["height"])
        area, image = region["area"], region["image"]
        assert image["x"] >= area["x"] and image["y"] >= area["y"]
        assert image["x"] + image["width"] <= area["x"] + area["width"]
        assert image["y"] + image["height"] <= area["y"] + area["height"]
    assert result["camera"]["image"] == result["camera"]["area"]
    if not result["overlap"] and config.gameplay_mode == "center":
        assert result["gameplay"]["image"] == result["gameplay"]["area"]


def test_overlap_overrides_center_and_black():
    fixture = _load(FIXTURES_DIR / "overlap-forces-contain-blur.json")
    config = GamingLayoutConfig.model_validate(fixture["config"])
    assert config.gameplay_mode == "center" and config.fill == "black"
    result = compute_layout(1920, 1080, config)
    assert result["overlap"] is True
    assert result["fill"] == "blur"
    assert result["gameplay"]["image"] != result["gameplay"]["area"]


def test_schema_version_defaults_to_one():
    config = _load(FIXTURES_DIR / "default-split-webcam-corner.json")["config"]
    del config["schema_version"]
    assert GamingLayoutConfig.model_validate(config).schema_version == 1


def _valid_config() -> dict:
    return copy.deepcopy(_load(FIXTURES_DIR / "default-split-webcam-corner.json")["config"])


@pytest.mark.parametrize(
    "mutation",
    [
        {"schema_version": 2},
        {"layout": "pip"},
        {"camera_zoom": 1.6},
        {"camera_rect": {"x": 0.8, "y": 0, "width": 0.3, "height": 0.2}},
        {"hud_margin": 0.3},
        {"captions_y": 1.5},
        {"camera_share": 0.5},
    ],
    ids=[
        "schema_version_2",
        "extra_field",
        "camera_zoom_1_6",
        "rect_x_plus_width_over_1",
        "hud_margin_0_3",
        "captions_y_1_5",
        "camera_share_0_5",
    ],
)
def test_invalid_configs_are_rejected(mutation):
    config = _valid_config()
    config.update(mutation)
    with pytest.raises(ValidationError):
        GamingLayoutConfig.model_validate(config)


def test_gameplay_image_offsets_are_even_when_the_leftover_is_not_a_multiple_of_four():
    for name, expected_y in (
        ("odd-offset-half-width-gameplay", 822),
        ("odd-offset-720p-share-20", 544),
    ):
        fixture = _load(FIXTURES_DIR / f"{name}.json")
        config = GamingLayoutConfig.model_validate(fixture["config"])
        source = fixture["source"]
        image = compute_layout(source["width"], source["height"], config)["gameplay"]["image"]
        assert image["y"] == expected_y
        assert image["x"] % 2 == 0 and image["y"] % 2 == 0


def _with(**changes) -> GamingLayoutConfig:
    config = _valid_config()
    config.update(changes)
    return GamingLayoutConfig.model_validate(config)


TOO_SMALL = "gaming layout: window smaller than 2px"


def test_one_pixel_source_raises():
    with pytest.raises(GamingLayoutError, match=TOO_SMALL):
        compute_layout(1, 1, _with())


def test_tiny_gameplay_rect_is_valid_but_raises_at_compute_time():
    config = _with(gameplay_rect={"x": 0, "y": 0.3, "width": 0.0005, "height": 0.7})
    with pytest.raises(GamingLayoutError, match=TOO_SMALL):
        compute_layout(1920, 1080, config)


def test_tiny_camera_rect_raises():
    config = _with(camera_rect={"x": 0.6, "y": 0.05, "width": 0.0005, "height": 0.25})
    with pytest.raises(GamingLayoutError, match=TOO_SMALL):
        compute_layout(1920, 1080, config)


def test_layout_error_is_a_value_error():
    assert issubclass(GamingLayoutError, ValueError)


def test_hud_margin_fixture_does_not_raise():
    fixture = _load(FIXTURES_DIR / "hud-margin.json")
    config = GamingLayoutConfig.model_validate(fixture["config"])
    compute_layout(fixture["source"]["width"], fixture["source"]["height"], config)


def test_rect_edge_within_epsilon_is_accepted():
    config = _with(camera_rect={"x": 0.6, "y": 0.05, "width": 0.4 + 5e-10, "height": 0.25})
    assert config.camera_rect.width == 0.4 + 5e-10


def test_rect_edge_beyond_epsilon_is_rejected():
    with pytest.raises(ValidationError):
        _with(camera_rect={"x": 0.6, "y": 0.05, "width": 0.4 + 2e-9, "height": 0.25})


def test_touching_edges_in_float_are_not_an_overlap():
    # 0.1 + 0.2 == 0.30000000000000004 in float: the rects only touch.
    config = _with(
        camera_rect={"x": 0.6, "y": 0.1, "width": 0.35, "height": 0.2},
        gameplay_rect={"x": 0, "y": 0.3, "width": 1, "height": 0.7},
        gameplay_mode="center",
        fill="black",
    )
    result = compute_layout(1920, 1080, config)
    assert result["overlap"] is False
    assert result["fill"] == "black"
