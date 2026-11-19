# 014 — Límite por usuario en IA, publicación en redes y creación de tareas

Fecha: 18/11/2026 · Slice: A-3a2 · Estado: APROBADO (18/11/2026) · Enmienda ronda 3 pendiente de implementar

## Objetivo

Las 19 rutas de coste pasan por su grupo de límite y las dos cuotas compartidas (Pexels por API key, YouTube Data API por proyecto) no se pueden agotar desde un solo usuario: `footage_fetch` se cobra solo al llamar a Pexels y `refresh-metrics` usa el grupo `metrics` más una espera de 15 min por post.

## Contexto mínimo

El 013 y las rondas 1-2 de este spec están implementados sin commit (`src/rate_limit.py` con 8 grupos y `limit_user`; `tests/unit/test_rate_limit.py` con `FakeRedis`, `adapter_for`, `signed_headers`, `make_real_app`, `test_groups_match_spec`, `test_cost_routes_are_wired`). La ronda 3 solo cambia lo marcado "Ronda 3". `make_real_app` sustituye `get_db` por `None` y fija `social_publishing_access = "off"`. Sin commits.

## Cambios, archivo por archivo

### Rondas 1-2 — ya implementado, no tocar
Cableado `dependencies=[Depends(limit_user(...))]`: `ai` → `editor.py:541` POST `.../editor/ai`, `:427` GET `.../broll/search`, `:452` POST `.../broll/suggest`, `social.py:195` POST `/social/captions`. `publish` → `social.py:211` POST `/social/posts`, `:273` POST `/social/posts/{post_id}/retry`, `:119` POST `/social/connections/{provider}/authorize`. `tasks` → `tasks.py:537` POST `/tasks/`, `:1559` `/resume`, `:1328` `/regenerate`, `:1352` `/settings`, `:1199` PATCH clip, `:1226` `/split`, `:1251` `/clips/merge`, `:1274` PATCH `/captions`, `editor.py:327` `/editor/combine`, `:206` `/editor/exports`. `footage` → `editor.py:495` GET `.../editor/broll/footage/{video_id}/{size}`. Sin limitador: `GET /tasks/`, `GET .../editor/ai`, `DELETE /tasks/{task_id}/clips/{clip_id}`. `broll.py` ya purga `_download_locks` con `_download_lock_users`.

### `backend/src/rate_limit.py` — MODIFICAR (Ronda 3)
- `GROUPS` añade `"footage_fetch": ("rate_limit_footage_fetch_per_hour", 3600, False)` y `"metrics": ("rate_limit_metrics_per_hour", 3600, False)` (10 grupos).
- Nueva `async def charge(request: Request, group: str) -> None`: si `group not in GROUPS` lanza `ValueError`; si no, ejecuta exactamente los pasos que hoy hace la dependencia interna de `limit_user` (l.50-87: flag, bucket, pipeline `incr`/`expire nx`/`ttl` con `wait_for`, fallo abierto/cerrado, 429 con `Retry-After`).
- `limit_user(group)` conserva el `ValueError` al crearse y el atributo `rate_limit_group`; su dependencia pasa a ser solo `await charge(request, group)`.

### `backend/src/config.py` — MODIFICAR (Ronda 3)
Tras `rate_limit_footage_per_minute`: `rate_limit_footage_fetch_per_hour = max(1, self._get_int_env("RATE_LIMIT_FOOTAGE_FETCH_PER_HOUR", 20))` y `rate_limit_metrics_per_hour = max(1, self._get_int_env("RATE_LIMIT_METRICS_PER_HOUR", 30))`.

### `backend/src/broll.py` — MODIFICAR (Ronda 3)
- Nueva `def _pause_on_rate_limit(response: httpx.Response) -> None` con el cuerpo actual de l.116-121 (`global _rate_limited_until`, `X-Ratelimit-Reset` o `time.time() + 3600`, mismo WARNING). `search_pexels_videos` l.115 pasa a `_pause_on_rate_limit(response)` + `return []`; comportamiento idéntico.
- `fetch_pexels_video(video_id: int, before_request: Callable[[], Awaitable[None]] | None = None)`: tras el chequeo actual de `api_key`/`_rate_limited_until` (l.764) y antes del `try`, `if before_request is not None: await before_request()` (sus excepciones se propagan). Tras la respuesta, antes del `!= 200`: si `status_code == 429` → `_pause_on_rate_limit(response)` y `return None`.
- Añadir `Awaitable` y `Callable` al import de `typing` (l.23).
- `ensure_footage_file(footage, before_fetch: Callable[[], Awaitable[None]] | None = None)`: pasa `before_request=before_fetch` a `fetch_pexels_video` (l.793). Nada más; `editor_service.document_footage` sigue llamándola sin callback.

### `backend/src/api/routes/editor.py` — MODIFICAR (Ronda 3)
Import `from ...rate_limit import charge, limit_user`. En `broll_footage`, la llamada a `ensure_footage_file(...)` (l.516) añade `before_fetch=lambda: charge(request, "footage_fetch")`. Nada más.

### `backend/src/api/routes/social.py` — MODIFICAR (Ronda 3)
- Decorador l.282: `limit_user("publish")` → `limit_user("metrics")`.
- Constantes de módulo: `METRICS_REFRESH_COOLDOWN_SECONDS = 900` y `METRICS_COOLDOWN_DETAIL = "Metrics were refreshed less than 15 minutes ago. Try again later."`.
- En `refresh_post_metrics`, entre `service.get_post(...)` y `service.refresh_post_metrics(...)`: leer `post.get("last_metrics_at")` (ISO con zona, columna `TIMESTAMPTZ`) con `datetime.fromisoformat`; si es naive, asumir UTC; si es `None` o lanza `TypeError`/`ValueError`, no hay espera. Con `elapsed = now_utc - last` en segundos, si `elapsed < 900` → `HTTPException(429, METRICS_COOLDOWN_DETAIL, headers={"Retry-After": str(min(900, max(1, math.ceil(900 - elapsed))))})`. El servicio y el cron no cambian.

### `backend/tests/unit/test_rate_limit.py` — MODIFICAR (Ronda 3)
`test_groups_match_spec`: los 10 grupos, `RATE_LIMIT_FOOTAGE_FETCH_PER_HOUR` y `RATE_LIMIT_METRICS_PER_HOUR` en la lista de env y defaults `footage_fetch: 20`, `metrics: 30`. `test_cost_routes_are_wired`: `("POST", "/social/posts/{post_id}/refresh-metrics")` pasa de `publish` a `metrics`. Más B8-B11, B15.

### `backend/tests/unit/test_broll.py` — MODIFICAR (Ronda 3)
B12-B14 (ver "Tests").

### `.env.example` y `backend/.env.example` — MODIFICAR
Bloque comentado "Rate limiting (per user)" con `RATE_LIMIT_ENABLED=true` y los 10 límites con su default: `RATE_LIMIT_EMAIL_PER_HOUR=5`, `RATE_LIMIT_PASSWORD_RESET_PER_HOUR=10`, `RATE_LIMIT_VERIFICATION_PER_HOUR=10`, `RATE_LIMIT_AI_PER_MINUTE=20`, `RATE_LIMIT_PUBLISH_PER_MINUTE=10`, `RATE_LIMIT_TASKS_PER_MINUTE=10`, `RATE_LIMIT_API_KEYS_PER_HOUR=5`, `RATE_LIMIT_FOOTAGE_PER_MINUTE=300` y las dos nuevas de esta ronda con el nombre exacto que use `config.py`.

## Muestras reales

no aplica: no hay captura real de un 429 de Pexels (`awk -F= '/^PEXELS_API_KEY/{print length($2)}' .env` → `0`, sin clave local). No se introduce formato nuevo: `fetch_pexels_video` reutiliza el parseo existente de `search_pexels_videos` (l.115-121) y el fixture copia el de `test_rate_limit_pauses_further_searches` (`test_broll.py:427`). La respuesta de YouTube no cambia.

## Valores fijados

| Valor | medido / supuesto | Evidencia o riesgo |
|---|---|---|
| Pexels: 200 peticiones/h y 20.000/mes por API key; YouTube Data API: 10.000 unidades/día por proyecto | supuesto | Cuotas por defecto dadas por Joshua. Si la cuenta tiene otras, se ajustan los env |
| `footage_fetch` 20/h por usuario, fallo cerrado | supuesto | Un usuario al máximo gasta el 10 % de la cuota horaria de Pexels. Un borrador generado trae ≤ 4 B-rolls (`grep -n 'MAX_CUES_PER_CLIP = ' src/broll.py` → `43:...= 4`). Riesgo: 11 usuarios al máximo a la vez siguen agotando la hora |
| Un refresh de YouTube hace 1 llamada `videos.list` (`part=statistics`) | medido | `grep -n 'part' src/social/youtube.py` → `258: params={"part": "statistics", ...}` |
| Esa llamada cuesta 1 unidad de cuota | supuesto | Tabla de cuotas de Google para `videos.list`. Si costara más, `metrics` 30/h se queda corto y se baja por env |
| `metrics` 30/h por usuario, fallo cerrado | supuesto | Máximo 720 unidades/día por usuario (7,2 % de 10.000), frente a 14.400 con `publish` 10/min |
| Espera 900 s por post | medido | Es el mínimo del cron: `sed -n 1024p src/services/social_service.py` → `hours=max(0.25, ...)` |
| `last_metrics_at` es `TIMESTAMPTZ` | medido | `grep -n last_metrics_at frontend/prisma/migrations/20261016130000_add_social_publishing/migration.sql` → `79: last_metrics_at TIMESTAMP WITH TIME ZONE` |
| `refresh-metrics` llega al handler sin BD con `social_publishing_access="all"` y `get_post` sustituido | medido | `PYTHONPATH=. .venv/bin/python probe_metrics.py` · 18/11/2026 → `200 {'post': {'id': 'p1'}} {'rl:publish:u:user-a': [1, 60]}` |

## Casos borde

| # | Caso | Se comprueba con |
|---|---|---|
| B1-B7 | Si cambia el comportamiento de rondas 1-2 (fallo abierto `tasks`, fallo cerrado `ai`, buckets por grupo, cableado, exclusiones, locks de B-roll), su test falla | tests ya existentes en `test_rate_limit.py` y `test_broll.py` |
| B8 | Si `charge(request, "footage_fetch")` corre 21 veces en una hora para `user-1`, la 21ª lanza 429 con `Retry-After` entre 1 y 3600; `charge(request, "bogus")` lanza `ValueError` | `test_charge_outside_dependency` |
| B9 | Si `GET .../broll/footage/5/1080x1920.mp4` se sirve de caché, responde 200 y no existe `rl:footage_fetch:u:user-a` | `test_footage_cache_hit_not_charged` |
| B10 | Si no está en caché y `rl:footage_fetch:u:user-a` está en `[20, 3600]`, responde 429 con `RATE_LIMIT_DETAIL` y `Retry-After` | `test_footage_cache_miss_charged` |
| B11 | Si el post tiene `last_metrics_at: None` y `rl:publish:u:user-a` está en `[10, 60]`, `refresh-metrics` responde 200 y `rl:metrics:u:user-a` queda en `1`; con `rl:metrics:u:user-a` en `[30, 3600]` responde 429 con `RATE_LIMIT_DETAIL` | `test_metrics_bucket_is_separate` |
| B12 | Si el archivo ya está en caché, `ensure_footage_file(..., before_fetch=hook)` no llama `hook` ni a Pexels | `test_footage_cache_hit_skips_fetch_hook` |
| B13 | Si no está en caché, `hook` corre una vez antes de la petición a Pexels; si `hook` lanza `HTTPException(429)`, la excepción sale y no hay petición; si `_rate_limited_until` está en el futuro, ni `hook` ni petición | `test_footage_fetch_hook_order` |
| B14 | Si Pexels responde 429 con `X-Ratelimit-Reset: 9999999999` a `fetch_pexels_video`, devuelve `None`, `_rate_limited_until == 9999999999.0` y la siguiente llamada no hace petición | `test_video_lookup_rate_limit_pauses` |
| B15 | Si el post tiene `last_metrics_at` de hace 5 min, `refresh-metrics` responde 429 con `METRICS_COOLDOWN_DETAIL` y `Retry-After` entre 590 y 600 sin llamar `refresh_post_metrics`; con 16 min o `None` responde 200 y lo llama una vez | `test_metrics_cooldown_per_post` |

## Lo que NO cambia

| Comportamiento que sigue igual | Se comprueba con |
|---|---|
| Cuota mensual de IA (`AI_EDIT_LIMIT_REACHED`) y rutas de editor | `cd backend && .venv/bin/pytest --no-cov tests/unit/test_ai_edit.py tests/unit/test_editor_routes.py -q` → `53 passed` |
| Facturación (402 `SUBSCRIPTION_REQUIRED`) y tareas | `cd backend && .venv/bin/pytest --no-cov tests/unit/test_task_resume_billing.py tests/unit/test_task_duration_preflight.py tests/unit/test_source_submission.py tests/unit/test_task_source_settings.py tests/unit/test_youtube_geo_edit_routes.py tests/unit/test_admin_task_cancel.py -q` → `71 passed` |
| Redes sociales, servicio y cron de métricas | `cd backend && .venv/bin/pytest --no-cov tests/unit/test_social_service.py tests/unit/test_social_providers.py -q` → `109 passed` |
| Búsqueda Pexels con pausa y caché, descargas de B-roll | `cd backend && .venv/bin/pytest --no-cov tests/unit/test_broll.py -q` → `0 failed` |
| Uploads y servicio social sin diff | `cd backend && git diff --stat src/api/routes/media.py src/repositories/upload_repository.py src/services/social_service.py` → salida vacía |
| Resto de la suite: solo los 26 fallos base (caption_render_roundtrip 1, caption_width 3, clip_captions_no_space 1, editor_broll 9, editor_document 5, editor_reframe 2, editor_service 1, ffmpeg_filter_escaping 1, ffmpeg_sparse_inputs 1, overlap_framing 1, quality_editor_integration 1) | `cd backend && .venv/bin/pytest --no-cov tests/unit -q 2>&1 \| tail -1` → `26 failed, ...` en esos archivos |

## Criterios de aceptación

| # | Tiene que cumplirse | Se comprueba con | Estado |
|---|---|---|---|
| 1 | Tests de rate limit y B-roll pasan | `cd backend && .venv/bin/pytest --no-cov tests/unit/test_rate_limit.py tests/unit/test_broll.py -q` → `0 failed` | ❌ |
| 2 | Grupos cableados | `cd backend && grep -o 'limit_user("[a-z_]*")' src/api/routes/editor.py src/api/routes/social.py src/api/routes/tasks.py \| sort \| uniq -c` → conteos `3 ai`, `1 footage`, `2 tasks` en `editor.py`; `1 ai`, `1 metrics`, `3 publish` en `social.py`; `8 tasks` en `tasks.py` (formato `N src/api/routes/<archivo>:limit_user("<grupo>")`) | ❌ |
| 3 | `footage_fetch` se cobra solo en la ruta de footage | `cd backend && grep -rn '"footage_fetch"' src` → 2 líneas: `src/rate_limit.py` (GROUPS) y `src/api/routes/editor.py` (`charge(request, "footage_fetch")`) | ❌ |
| 4 | Sin regresión | los seis comandos de "Lo que NO cambia" → `53 passed`, `71 passed`, `109 passed`, `0 failed`, vacío y `26 failed` en los mismos archivos | ❌ |
| 5 | Variables de rate limit documentadas (R5) | `cd .. && grep -c '^RATE_LIMIT_' .env.example backend/.env.example` → `11` y `11` | ❌ |

## Tests

Obligatorios (seguridad, §9). Usuario `user-a` firmado con `signed_headers("user-a")`.
- `test_rate_limit.py`, B8: ruta de test `/_charge` en la app de `make_app` cuyo handler hace `await charge(request, "footage_fetch")`.
- B9/B10: `make_real_app(adapter_for(fake))`; `get_db` → generador que hace `yield SimpleNamespace(close=AsyncMock())`; `monkeypatch` de `src.api.routes.editor._require_task_owner` → `AsyncMock()`, `src.api.routes.editor.TaskService` → `lambda db: SimpleNamespace(clip_repo=SimpleNamespace(get_clip_by_id=AsyncMock(return_value={"task_id": "t"})))` y `src.broll.ensure_footage_file` → función async `(footage, before_fetch=None)` que en B9 devuelve un `tmp_path / "f.mp4"` con `b"x"` sin llamar al callback, y en B10 hace `await before_fetch()` y devuelve `None`. URL: `/tasks/t/clips/c/editor/broll/footage/5/1080x1920.mp4`.
- B11/B15: `make_real_app`, luego `get_config().social_publishing_access = "all"`; `monkeypatch` de `SocialService.get_post` → `AsyncMock(return_value={"id": "p1", "user_id": "user-a", "last_metrics_at": <ISO UTC>})` y `SocialService.refresh_post_metrics` → `AsyncMock(return_value={"id": "p1"})`.
- `test_broll.py`, B12-B14: fixture `pexels_config`, `_mock_pexels` que cuenta peticiones; footage `{"id": 7, "width": 1080, "height": 1920, "fileUrl": None}`; caché = escribir `b"x"` en `broll.broll_file_path({"pexels_id": 7, "width": 1080, "height": 1920})` antes de llamar; `hook` = función async que anota su orden respecto a las peticiones.

## FUERA de alcance

- Frontend, `.env`, `.env.example`, `src/main.py`, `src/api/errors.py`, `tests/conftest.py`, `social_service.py`, el cron de métricas.
- Cobrar `footage_fetch` en exports/combine (`editor_service.document_footage`, `editor_service.py:687` y `:829`): no tiene `Request`; deuda observada (ver Supuestos).
- Restringir ids de footage al documento; contar API keys por usuario; límites de fuentes; límites por IP (A-3b); endpoints públicos y `/health` (A-3c).

## Supuestos

- La espera por post se lee de BD sin bloqueo: dos clics simultáneos pueden pasar ambos; los acota `metrics` 30/h.
- El 429 de espera también consume el bucket `metrics` (la dependencia corre antes que el handler), igual que en cualquier fixed-window del 013.
- Deuda observada, no se arregla aquí (R3): un export con hasta 60 B-rolls con `fileUrl` roto llama `fetch_pexels_video` sin cobrar `footage_fetch`; lo frena `tasks` 10/min y la pausa global tras el primer 429 de Pexels.
- `RATE_LIMIT_*` no están en `.env.example` desde el 013; queda como deuda.

## Preguntas que bloquean

ninguna

## Aclaraciones

- Revisión ronda 1 (18/11/2026): security ALTO 1, `refresh-metrics` sin límite → cableado a `publish`. ALTO 2, `broll/footage` sin límite y locks huérfanos → cableado y purga de `_download_locks`. MEDIO, edición de clip y exports → `tasks`. Verifier BAJO → aserción negativa B5.
- P1 (`broll/footage` en `ai`) → Joshua 18/11/2026: B, grupo propio `footage` (300/min, fallo abierto, definido en el 013).
- Revisión ronda 2 (18/11/2026): security ALTO 1, `broll/footage` a 300/min agota Pexels (200/h) en ~40 s → grupo `footage_fetch` 20/h fallo cerrado cobrado con `charge()` solo antes de llamar a Pexels, y `fetch_pexels_video` respeta el 429 de Pexels (B8-B10, B12-B14).
- Revisión ronda 2 (18/11/2026): security ALTO 2, `refresh-metrics` en `publish` permite 14.400 unidades/día por usuario (> 10.000 por proyecto) → grupo `metrics` 30/h fallo cerrado y espera de 900 s por post sobre `last_metrics_at` (B11, B15).
- Orquestador (18/11/2026): R5, las variables `RATE_LIMIT_*` no estaban en ningún `.env.example` → se documentan las 11 en esta ronda (criterio 5).
- BLOQUEADO ronda 3 (18/11/2026): `test_editor_broll.py::test_footage_is_streamed_for_the_owner_only` usa `fake_ensure(footage)` sin `before_fetch` → Joshua: ampliar la firma a `fake_ensure(footage, before_fetch=None)` sin cambiar ninguna aserción.
