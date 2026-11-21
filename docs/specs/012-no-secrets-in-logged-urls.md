# 012 — Sin secretos en URLs que llegan al log

Fecha: 18/11/2026 · Slice: A-2c · Estado: APROBADO (18/11/2026)

## Objetivo

La YouTube Data API key y el token del webhook de Discord no aparecen en ningún registro de log, ni cuando la API externa responde con error ni en la cadena de excepciones (`__cause__`) que se propaga hacia arriba.

## Contexto mínimo

Backend Python (`backend/`, venv en `backend/.venv`). `backend/src/youtube_proxy.py:268` `public_download_error(exc: BaseException | str) -> str` ya existe: aplica `redact_secrets`, sustituye toda `https?://\S+` por `[url]` y corta a 500 caracteres; ya está importado en `backend/src/youtube_utils.py:37`. No modificarlo. `backend/src/observability.py:200` ya fija los loggers `httpx`/`httpcore` en WARNING; el root logger está en INFO por defecto (`LOG_LEVEL`). Los tests de integración necesitan `DATABASE_URL` y aquí se saltan: los tests nuevos son unitarios. Sin commits.

## Cambios, archivo por archivo

### `backend/src/youtube_utils.py` — MODIFICAR
1. `_fetch_video_info_with_youtube_data_api` (l.348, firma sin cambios): en la llamada `requests.get(...)` de l.368, quitar la entrada `"key": api_key` del dict `params` (las otras cuatro claves `part`, `id`, `fields` quedan idénticas) y añadir el argumento `headers={"X-Goog-Api-Key": api_key}`. `timeout=timeout` sin cambios. La key no aparece en la URL en ningún caso.
2. Envolver con `public_download_error(...)` el argumento que hoy se pasa crudo a estos logs, sin cambiar el texto del mensaje, el nivel ni los demás argumentos:
   - l.505: `exc` → `public_download_error(exc)` (warning "Primary YouTube metadata provider…").
   - l.513: `exc` → `public_download_error(exc)` (warning "Fallback YouTube metadata provider…").
   - l.517: `last_error` → `public_download_error(last_error)`.
   - l.559: `exc` → `public_download_error(exc)` (warning "Could not fetch duration for Apify quality cap").
   - l.666: `e` → `public_download_error(e)` (warning "Download attempt %s failed").
   - l.681: `e` → `public_download_error(e)` (error "Unexpected error during download attempt").
   - l.691: `last_error` → `public_download_error(last_error)`.
   No tocar `last_error = str(e)`, ni l.519 (`errors.append(public_download_error(last_error))`), ni l.692, ni los `raise ... from ...`.

### `backend/src/api/routes/feedback.py` — MODIFICAR
- Importar `from ...youtube_proxy import public_download_error`.
- l.83: `logger.error("Discord webhook failed: %s", e)` → `logger.error("Discord webhook failed: %s", public_download_error(e))`. El `raise HTTPException(status_code=500, detail="Failed to submit feedback") from e` queda igual.

### `backend/tests/unit/test_youtube_utils.py` — MODIFICAR
- Los cuatro `fake_get` (l.260, 322, 444, 467) pasan a firma `fake_get(<primer arg igual>, params=None, headers=None, timeout=None)`.
- l.261: `assert params["key"] == "youtube-key"` → `assert headers["X-Goog-Api-Key"] == "youtube-key"` y añadir `assert "key" not in params`. El resto de asserts igual.
- l.323: `captured["key"] = params["key"]` → `captured["key"] = headers["X-Goog-Api-Key"]`; añadir `assert "key" not in params` dentro de `fake_get`. El assert de l.345 (`== "google-key"`) igual.
- Añadir dos tests (ver "Tests"): `test_data_api_http_error_does_not_log_api_key` y `test_data_api_connection_error_does_not_log_api_key`.

### `backend/tests/unit/test_public_download_error.py` — CREAR
Tests directos del helper con los casos B4-B7. Importa `from src.youtube_proxy import public_download_error`.

### `backend/tests/unit/test_feedback_webhook_logging.py` — CREAR
Test async (`asyncio_mode = "auto"` ya está en `pyproject.toml`) que llama `submit_feedback(FeedbackRequest(category="bug", message="hi"), request=SimpleNamespace())` directamente. Monkeypatch: `src.api.routes.feedback.get_config` → `SimpleNamespace(discord_feedback_webhook_url="https://discord.com/api/webhooks/123/TOKENABC", discord_sales_webhook_url=None)`; `src.api.routes.feedback.get_authenticated_user_id` → `lambda *a, **k: "user-1"`; `src.api.routes.feedback.httpx.AsyncClient` → fábrica que guarda antes la clase real (`real = httpx.AsyncClient`) y devuelve `real(transport=httpx.MockTransport(lambda req: httpx.Response(404, request=req)))`. Espera `fastapi.HTTPException` con `status_code == 500` y, con `caplog.at_level(logging.ERROR)`, que `TOKENABC` no esté en `caplog.text` y que algún registro contenga `"Discord webhook failed"`.

## Muestras reales

| Muestra | Fuente | Contenido (recortado, sin PII) |
|---|---|---|
| `requests.HTTPError` con key en params | `Response.raise_for_status()` sobre `requests.Request("GET", YOUTUBE_DATA_API_URL, params={"id":"x","key":"SECRET123"}).prepare()`, requests 2.33.1 · 18/11/2026 | `500 Server Error: Internal Server Error for url: https://www.googleapis.com/youtube/v3/videos?id=x&key=SECRET123` |
| mismo, key en header | igual con `headers={"X-Goog-Api-Key":"SECRET123"}` · 18/11/2026 | `500 Server Error: Internal Server Error for url: https://www.googleapis.com/youtube/v3/videos?id=x` |
| `requests.ConnectionError` con key en params | `requests.get("http://127.0.0.1:9/youtube/v3/videos", params={"id":"x","key":"SECRET123"})` · 18/11/2026 | `HTTPConnectionPool(host='127.0.0.1', port=9): Max retries exceeded with url: /youtube/v3/videos?id=x&key=SECRET123 (Caused by NewConnectionError(...))` |
| `httpx.HTTPStatusError` | `httpx.Response(404, request=httpx.Request("POST","https://discord.com/api/webhooks/123/TOKENABC")).raise_for_status()`, httpx 0.28.1 · 18/11/2026 | `Client error '404 Not Found' for url 'https://discord.com/api/webhooks/123/TOKENABC'\nFor more information check: https://developer.mozilla.org/...` |
| `httpx.ConnectError` | `AsyncClient().post("http://127.0.0.1:9/api/webhooks/123/TOKENABC")` · 18/11/2026 | `All connection attempts failed` |

## Valores fijados

| Valor | medido / supuesto | Evidencia o riesgo |
|---|---|---|
| Google acepta la key en el header `X-Goog-Api-Key` en `youtube/v3/videos` | supuesto | Documentado por Google para APIs REST; no se llamó a Google. Si falla, la Data API da 4xx, `get_youtube_video_info` cae al otro proveedor (yt-dlp; el proveedor por defecto ya es yt-dlp). Verificación post-deploy por Joshua: `curl -s -o /dev/null -w '%{http_code}' -H "X-Goog-Api-Key: $YOUTUBE_DATA_API_KEY" "https://www.googleapis.com/youtube/v3/videos?part=id&id=dQw4w9WgXcQ"` → `200` |
| `ConnectionError`/`ConnectTimeout` de requests ponen la ruta relativa con query, sin `https://` | medido | muestra 3; `public_download_error` NO la redacta (salida idéntica a la entrada). Lo cubre solo el cambio 1 (key fuera de la URL) |
| `public_download_error` corta a 500 | medido | `len(p('x'*600))` → `500` |
| userinfo sin `https://` se enmascara | medido | `p('socks5://user:pass@proxy.example:1080 refused')` → `socks5://***:***@proxy.example:1080 refused` |
| `httpx`/`httpcore` no loguean la URL a INFO | medido | `backend/src/observability.py:200` los fija en WARNING |

## Casos borde

| # | Caso | Se comprueba con |
|---|---|---|
| B1 | Si la Data API responde 5xx con la key en el texto del `HTTPError`, ningún registro contiene `SECRET123` y el resultado cae a yt-dlp | `test_data_api_http_error_does_not_log_api_key` |
| B2 | Si `requests.get` lanza `ConnectionError` con el texto real (ruta relativa + query construida de los `params` recibidos), ningún registro contiene `SECRET123` | `test_data_api_connection_error_does_not_log_api_key` |
| B3 | Si el webhook de Discord responde 404, el log dice `Discord webhook failed` sin `TOKENABC` y la respuesta es 500 | `test_feedback_webhook_logging.py` |
| B4 | Si el texto trae `https://...?key=SECRET123`, la salida lleva `[url]` y no `SECRET123` | `test_public_download_error.py` |
| B5 | Si trae `http://user:pass@proxy.example:8000`, la salida no contiene `pass` | `test_public_download_error.py` |
| B6 | Si el texto mide 600 caracteres, la salida mide 500 | `test_public_download_error.py` |
| B7 | Si recibe una excepción (`ValueError("boom")`), devuelve `"boom"` | `test_public_download_error.py` |

## Lo que NO cambia

| Comportamiento que sigue igual | Se comprueba con |
|---|---|
| Normalización de la respuesta de la Data API y fallback a `GOOGLE_API_KEY` | `cd backend && .venv/bin/pytest --no-cov tests/unit/test_youtube_utils.py -q` → `50 passed` |
| Descargas, proxy y geo-restricción de YouTube | `cd backend && .venv/bin/pytest --no-cov tests/unit/ -q -k "youtube or proxy or apify or rapidapi"` → `0 failed` (hoy `370 passed`) |
| Resto de la suite unitaria: solo los 26 fallos base de ffmpeg sin filtro `subtitles` (caption_render_roundtrip 1, caption_width 3, clip_captions_no_space 1, editor_broll 9, editor_document 5, editor_reframe 2, editor_service 1, ffmpeg_filter_escaping 1, ffmpeg_sparse_inputs 1, overlap_framing 1, quality_editor_integration 1) | `cd backend && .venv/bin/pytest --no-cov tests/unit -q 2>&1 \| tail -1` → `26 failed, ...` con esos archivos |

## Criterios de aceptación

| # | Tiene que cumplirse | Se comprueba con | Estado |
|---|---|---|---|
| 1 | Tests nuevos y ajustados pasan | `cd backend && .venv/bin/pytest --no-cov tests/unit/test_youtube_utils.py tests/unit/test_public_download_error.py tests/unit/test_feedback_webhook_logging.py -q` → `0 failed` | ❌ |
| 2 | La key ya no va en `params` | `cd backend && grep -n '"key": api_key' src/youtube_utils.py` → sin salida | ❌ |
| 3 | La key va en el header | `cd backend && grep -c 'X-Goog-Api-Key' src/youtube_utils.py` → `1` | ❌ |
| 4 | Los 7 logs usan el helper | `cd backend && grep -c 'public_download_error(' src/youtube_utils.py` → `11` (hoy `4`: l.519, 692, 796, 810; + 7 nuevos) | ❌ |
| 5 | feedback usa el helper | `cd backend && grep -n 'public_download_error(e)' src/api/routes/feedback.py` → 1 línea | ❌ |
| 6 | Sin regresión en la suite unitaria | comando de la última fila de "Lo que NO cambia" → `26 failed` con los mismos archivos | ❌ |

## Tests

Obligatorios (seguridad, §9): `test_data_api_http_error_does_not_log_api_key` configura `youtube_metadata_provider = YOUTUBE_METADATA_PROVIDER_DATA_API`, `youtube_data_api_key = "SECRET123"`; `fake_get(_url, params=None, headers=None, timeout=None)` guarda `params`/`headers` y lanza `requests.HTTPError("500 Server Error: x for url: https://www.googleapis.com/youtube/v3/videos?id=x&key=SECRET123")`; yt-dlp parcheado a `{"title": "Fallback yt-dlp"}`. Con `caplog.at_level(logging.DEBUG)`: `"SECRET123" not in caplog.text`, `headers["X-Goog-Api-Key"] == "SECRET123"`, `"key" not in params`, resultado `{"title": "Fallback yt-dlp"}`. `test_data_api_connection_error_does_not_log_api_key`: igual, pero `fake_get` lanza `requests.ConnectionError(f"HTTPSConnectionPool(host='www.googleapis.com', port=443): Max retries exceeded with url: /youtube/v3/videos?{urllib.parse.urlencode(params)}")`, y además se parchea yt-dlp para lanzar `ValueError("boom")` (fuerza l.517). Más B3-B7.

## FUERA de alcance

- Modificar `public_download_error` o `redact_secrets` (ni para redactar rutas relativas).
- `backend/src/social/base.py` `redact`, Instagram, Apify, `stream_source` y URLs firmadas.
- Rotar la key o tocar `.env`. Cualquier llamada de red real en tests.
- El test de integración `tests/integration/test_admin_and_feedback.py`.

## Supuestos

- Se añaden l.666 y l.681 a la lista aprobada: loguean el mismo `e` cuyo `str` llega a l.691; sanear solo l.691 dejaría el texto crudo dos líneas antes. Solo cambia texto de log.
- El conteo `50 passed` de `test_youtube_utils.py` sale de 48 actuales (`pytest --no-cov tests/unit/test_youtube_utils.py -q` → `48 passed`, 18/11/2026) + 2 nuevos.

## Preguntas que bloquean

ninguna

## Aclaraciones

ninguna
