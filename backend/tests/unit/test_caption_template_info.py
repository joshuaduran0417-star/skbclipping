from src.caption_templates import get_template_info


def test_caption_template_info_includes_visual_look_settings():
    templates = {template["id"]: template for template in get_template_info()}
    assert set(templates) == {"default", "hormozi", "mrbeast", "minimal", "tiktok", "neon", "podcast"}
    assert all(template["max_words_per_line"] > 0 for template in templates.values())

    hormozi = templates["hormozi"]
    assert hormozi["highlight_color"] == "#00FF66"
    assert hormozi["word_box"] is True
    assert hormozi["word_box_color"] == "#00BF49"
    assert hormozi["uppercase"] is True
    assert hormozi["max_words_per_line"] == 3
    assert hormozi["position_y"] == 0.74

    minimal = templates["minimal"]
    assert minimal["background"] is True
    assert minimal["background_color"] == "#00000080"
    assert minimal["word_box"] is False
