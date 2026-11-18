from src.youtube_proxy import public_download_error


def test_url_with_key_is_replaced_by_placeholder():
    out = public_download_error("failed for url: https://www.googleapis.com/youtube/v3/videos?id=x&key=SECRET123")
    assert "[url]" in out
    assert "SECRET123" not in out


def test_proxy_userinfo_is_masked():
    out = public_download_error("proxy http://user:pass@proxy.example:8000 refused")
    assert "pass" not in out


def test_output_is_truncated_to_500_chars():
    assert len(public_download_error("x" * 600)) == 500


def test_exception_input_returns_its_message():
    assert public_download_error(ValueError("boom")) == "boom"
