# 016 — Cuota global de Pexels en B-roll (búsqueda, sugerencias, footage, pipeline)

Fecha: 18/11/2026 · Slice: S2 (de S1 a S4, specs 015 a 019) · Estado: APROBADO (GATE 2, 19/11/2026)

## Objetivo

Cada GET real a la API de Pexels (búsqueda y video por id) reserva 1 unidad global en Redis justo antes de salir y nunca en un acierto de caché; el editor (search, suggest, footage) responde 429 con `Retry-After` real o 503 si Redis falla, mientras pipeline, export y ai_worker siguen sin B-roll; un 429 de Pexels pausa a todos los contenedores.

## Contexto mínimo

Requiere el spec 015 implementado y commiteado (`src/quota.py`: `reserve_pexels`, `pause_pexels`, `QuotaExhausted.retry_after`, `QuotaUnavailable`; fixture `_provider_quotas_off` en `tests/conftest.py`). Las únicas llamadas a la API de Pexels están en `src/broll.py`: `search_pexels_videos` (l.91, GET l.115) y `fetch_pexels_video` (l.766, GET l.776). `_download` (CDN `videos.pexels.com`) no gasta cuota. Llamadores: editor (`editor.py:427` search, `:452` suggest, `:495` footage), pipeline (`video_service.py:903` → `plan_clip_broll`, `except` → `[]`), export (`editor_service.py:398`) y ai_worker (`ai_edit_service.py:510`). `test_broll.py` sustituye `broll.get_config` por un `SimpleNamespace` sin campos nuevos. Sin commits.

## Cambios, archivo por archivo

### `backend/src/broll.py` — MODIFICAR
- Imports: `from contextlib import contextmanager`, `from contextvars import ContextVar`, `Iterator` en el import de `typing` (l.23) y `from . import quota` (import de módulo, así los tests parchean `broll.quota.reserve_pexels`).
- Módulo: `_interactive: ContextVar[bool] = ContextVar("pexels_interactive", default=False)`.
- `@contextmanager def interactive_pexels() -> Iterator[None]`: pone `_interactive` en `True` y lo restaura con `reset(token)` en `finally` (también si hay excepción).
- `def _local_pause_seconds() -> int`: `min(3600, max(1, math.ceil(_rate_limited_until - time.time())))`.
- `async def _reserve_pexels() -> bool`: `await quota.reserve_pexels(interactive=_interactive.get())` y devuelve `True`. Si lanza `quota.QuotaExhausted` o `quota.QuotaUnavailable`: con `_interactive.get()` verdadero la relanza; si no, `logger.warning("Pexels quota unavailable for background B-roll (%s); skipping the request", type(exc).__name__)` y devuelve `False`.
- `async def _pause_everywhere(response: httpx.Response) -> None`: `_pause_on_rate_limit(response)` (sin cambios, pausa local) y luego `await quota.pause_pexels(_rate_limited_until)`.
- `search_pexels_videos`: el acierto de caché (l.108-110) sigue devolviendo sin reservar. La pausa local (l.111): interactivo → `raise quota.QuotaExhausted(_local_pause_seconds(), "pexels_paused")`; fondo → `return []` (igual que hoy). Después, `if not await _reserve_pexels(): return []` y recién entonces el GET. En el 429 (l.125-127): `await _pause_everywhere(response)`; interactivo → `raise quota.QuotaExhausted(_local_pause_seconds(), "pexels_upstream")`; fondo → `return []`. La escritura en `_search_cache` sigue solo tras un 200.
- `fetch_pexels_video`: separar la condición de l.771 en `if not api_key: return None` y la pausa local (interactivo → `QuotaExhausted(_local_pause_seconds(), "pexels_paused")`; fondo → `None`). Orden después: `before_request` (cobro por usuario, sin cambios), `if not await _reserve_pexels(): return None`, GET. En el 429: `await _pause_everywhere(response)`; interactivo → `QuotaExhausted(_local_pause_seconds(), "pexels_upstream")`; fondo → `None`.
- Ninguna firma pública cambia (`search_footage`, `plan_clip_broll`, `_source_cue`, `ensure_footage_file`): el modo interactivo viaja por el `ContextVar`.

### `backend/src/api/errors.py` — MODIFICAR
Añadir `STOCK_FOOTAGE_BUSY_DETAIL: str = "Stock footage is busy right now. Try again in a few minutes."` (sin cifras de cuota).

### `backend/src/api/routes/editor.py` — MODIFICAR
- Imports: `from ..errors import RATE_LIMIT_UNAVAILABLE_DETAIL, STOCK_FOOTAGE_BUSY_DETAIL` y `from ...quota import QuotaExhausted, QuotaUnavailable`; añadir `interactive_pexels` a los imports perezosos de `...broll` en las tres rutas (l.438, l.457, l.505).
- `def _stock_quota_error(exc: Exception) -> HTTPException`: `QuotaExhausted` → `HTTPException(429, STOCK_FOOTAGE_BUSY_DETAIL, headers={"Retry-After": str(exc.retry_after)})`; `QuotaUnavailable` → `HTTPException(503, RATE_LIMIT_UNAVAILABLE_DETAIL)`.
- `broll_search` (l.448), `broll_suggest` (l.480) y `broll_footage` (l.516): la llamada existente (`search_footage`, `plan_clip_broll`, `ensure_footage_file`) va dentro de `with interactive_pexels():`, envuelta en `try` / `except (QuotaExhausted, QuotaUnavailable) as exc: raise _stock_quota_error(exc)`. Argumentos y resto del handler sin cambios.

### `backend/tests/unit/test_broll.py` y `backend/tests/unit/test_editor_broll.py` — MODIFICAR
Solo tests nuevos (ver "Tests"); ningún test ni fixture existente cambia.

## Muestras reales

no aplica: no hay captura real de un 429 de Pexels (`awk -F= '/^PEXELS_API_KEY/{print length($2)}' .env` → `0` el 18/11/2026, sin clave local). No hay formato nuevo: se reutiliza el parseo de `X-Ratelimit-Reset` de `_pause_on_rate_limit` (l.80-88) y el fixture copia el de `test_rate_limit_pauses_further_searches` (`test_broll.py:424`).

## Valores fijados

| Valor | medido / supuesto | Evidencia o riesgo |
|---|---|---|
| Interactivo = las 3 rutas del editor; fondo = pipeline, export y ai_worker | supuesto | Decisión de Joshua (GATE 1). Fondo conserva 40/h que el editor no puede tocar |
| `Retry-After` de la pausa local o del 429 de Pexels: entre 1 y 3.600 s | supuesto | Mismo tope que `PEXELS_PAUSE_MAX_SECONDS` del 015 |
| El cobro por usuario (`before_request`) va antes de la reserva global en `fetch_pexels_video` | supuesto | Al revés, un usuario en su tope gastaría unidades globales sin llamar a Pexels |
| B-roll no entra en claves de `processing_cache` | medido | `grep -rln processing_cache src \| xargs grep -n broll` → solo `models.py:196` y `task_service.py` (flag `include_broll`, no resultados) |

## Casos borde

| # | Caso | Se comprueba con |
|---|---|---|
| B1 | Si la misma búsqueda se repite, hay 1 GET y 1 reserva con `interactive=False`; el acierto de caché no reserva | `test_search_reserves_once_per_http_call` |
| B2 | Si la reserva lanza `QuotaExhausted(1234, "pexels_hour")` dentro de `interactive_pexels()`, la búsqueda relanza con `retry_after == 1234`, 0 GET y `_search_cache` vacío | `test_interactive_search_raises_when_exhausted` |
| B3 | Si la misma reserva falla fuera del contexto, devuelve `[]`, 0 GET, y la siguiente búsqueda con cuota hace 1 GET (el vacío no quedó en caché) | `test_background_search_degrades_without_caching` |
| B4 | Si la reserva lanza `QuotaUnavailable`, interactivo relanza y fondo devuelve `[]` sin GET | `test_quota_unavailable_search` |
| B5 | Si Pexels responde 429 con `X-Ratelimit-Reset: 9999999999`, `quota.pause_pexels` recibe `9999999999.0`; interactivo lanza `QuotaExhausted` con `retry_after == 3600`, fondo devuelve `[]` | `test_pexels_429_pauses_everywhere` |
| B6 | Si `_rate_limited_until` está 100 s en el futuro, interactivo lanza `QuotaExhausted` con `retry_after` entre 99 y 100 y fondo devuelve `[]`, ambos sin reservar | `test_local_pause_without_reserving` |
| B7 | Si `fetch_pexels_video` no tiene la cuota, el orden es `before_request` → reserva y no hay GET; fondo devuelve `None`, interactivo relanza; si `before_request` lanza, no hay reserva | `test_video_lookup_hook_then_reserve` |
| B8 | Si `plan_clip_broll` corre en interactivo sin cuota, lanza `QuotaExhausted`; en fondo devuelve `[]` | `test_plan_clip_broll_quota_modes` |
| B9 | Si sale una excepción dentro de `interactive_pexels()`, `_interactive.get()` vuelve a `False` | `test_interactive_context_resets` |
| B10 | Si `search_footage`, `plan_clip_broll` o `ensure_footage_file` lanzan `QuotaExhausted(321, ...)` en su ruta, la respuesta es 429, `detail == STOCK_FOOTAGE_BUSY_DETAIL`, `Retry-After: 321`; con `QuotaUnavailable`, 503 y `RATE_LIMIT_UNAVAILABLE_DETAIL`; los fakes ven `broll._interactive.get() is True` | `test_editor_broll_quota_errors` (parametrizado por ruta) |

## Lo que NO cambia

| Comportamiento que sigue igual | Se comprueba con |
|---|---|
| Búsqueda con caché, pausa local, descargas y planes de B-roll | `cd backend && .venv/bin/pytest --no-cov tests/unit/test_broll.py -q` → `0 failed` (48 existentes más los nuevos) |
| Rutas del editor: solo los 9 fallos base de ffmpeg | `cd backend && .venv/bin/pytest --no-cov tests/unit/test_editor_broll.py -q 2>&1 \| tail -1` → `9 failed, ...` con los mismos nombres que antes |
| Cobro `footage_fetch` y límites por usuario | `cd backend && .venv/bin/pytest --no-cov tests/unit/test_rate_limit.py -q` → `24 passed` |
| IA del estudio y rutas del editor | `cd backend && .venv/bin/pytest --no-cov tests/unit/test_ai_edit.py tests/unit/test_editor_routes.py -q` → `53 passed` |
| Highlights sin instrucciones idéntico byte a byte con cuota disponible (pipeline intacto) | `cd backend && git diff --stat src/services/video_service.py src/services/task_service.py src/services/editor_service.py src/services/ai_edit_service.py` → vacío |
| Resto de la suite: solo los 26 fallos base de 015 | `cd backend && .venv/bin/pytest --no-cov tests/unit -q 2>&1 \| tail -1` → `26 failed, ...`, mismos archivos y nombres |

## Criterios de aceptación

| # | Tiene que cumplirse | Se comprueba con | Estado |
|---|---|---|---|
| 1 | Tests de B-roll pasan | `cd backend && .venv/bin/pytest --no-cov tests/unit/test_broll.py -q` → `0 failed` | ❌ |
| 2 | Rutas del editor: 429/503 nuevos pasan, solo fallan los 9 base | `cd backend && .venv/bin/pytest --no-cov tests/unit/test_editor_broll.py -q -k quota` → `passed`, sin `failed` | ❌ |
| 3 | Una reserva y una pausa global en `broll.py` | `cd backend && grep -cE "quota\.(reserve_pexels\|pause_pexels)\(" src/broll.py` → `2` | ❌ |
| 4 | Las tres rutas del editor usan el modo interactivo | `cd backend && grep -c "with interactive_pexels():" src/api/routes/editor.py` → `3` | ❌ |
| 5 | El 429 no expone cifras de cuota | `cd backend && .venv/bin/python -c "from src.api.errors import STOCK_FOOTAGE_BUSY_DETAIL as d; print(any(c.isdigit() for c in d))"` → `False` | ❌ |
| 6 | Sin regresión | los seis comandos de "Lo que NO cambia" → `0 failed`, `9 failed` base, `24 passed`, `53 passed`, vacío, `26 failed` base | ❌ |

## Tests

Obligatorios (seguridad y coste, §9).
- `test_broll.py` (B1-B9): fixture `pexels_config` y `_mock_pexels` existentes; `monkeypatch.setattr(broll.quota, "reserve_pexels", fake)` con un `fake(*, interactive)` asíncrono que anota `interactive` o lanza; `monkeypatch.setattr(broll.quota, "pause_pexels", recorder)`. B8 parchea `src.ai.plan_broll_cues` como `test_plan_clip_broll_tries_the_fallback_query` y `broll.ensure_broll_file`.
- `test_editor_broll.py` (B10): fixture `client` existente; `monkeypatch` de `src.broll.search_footage`, `src.broll.plan_clip_broll` y `src.broll.ensure_footage_file` con fakes de la misma firma que los tests actuales (`fake_ensure(footage, before_fetch=None)`) que anotan `broll._interactive.get()` y lanzan. El draft de suggest se arma como en `test_suggestions_avoid_existing_broll_and_cut_words`.

## FUERA de alcance

- `video_service.py`, `task_service.py`, `editor_service.py`, `ai_edit_service.py`: degradan solos porque su llamada no está en modo interactivo.
- `_download` y `ensure_broll_file` (CDN), caché Redis de búsquedas, `src/rate_limit.py`, `src/quota.py` (salvo que falte algo del 015: eso es BLOQUEADO), frontend.
- YouTube, TikTok, Instagram, límites por IP.

## Supuestos

- La IA de sugerencias (`plan_broll_cues`) se paga aunque luego no haya cuota de Pexels; lo frena el grupo `ai` 20/min por usuario de 013/014.
- En ai_worker la falta de cuota se ve como la nota existente "no stock footage found"; no se crea un texto nuevo.
- `ContextVar` en vez de parámetro: los fakes de los tests existentes no aceptan argumentos nuevos y así no se tocan.

## Preguntas que bloquean

ninguna

## Aclaraciones

ninguna
