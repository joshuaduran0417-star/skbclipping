# 020 — Quitar Gaming de LIVE > Encuadre: backend y datos

Fecha: 19/11/2026 · Slice: S1 de 2 (020 backend y datos, 020b frontend y docs) · Estado: APROBADO (GATE 2, 19/11/2026)

## Objetivo

El backend solo acepta y guarda los 5 encuadres (`vertical`, `vertical_fit`, `vertical_pan`, `vertical_split`, `original`); un `"gaming"` de clientes viejos o de filas guardadas se trata como `"vertical"`, y LIVE deja de detectar el juego y de usar el fallback por picos de actividad, sin borrar ese código.

## Contexto mínimo

Backend FastAPI + ARQ, venv `backend/.venv`, Pydantic 2.13.3. Migraciones: `init_db()` (`src/database.py:105`), llamado al arrancar el API (`src/main.py:67`), aplica en orden cada `src/migrations/sql/*.sql` que no esté en `schema_migrations`, en una transacción, partiendo sentencias por `;` (nada de `;` ni comentarios dentro del archivo).
`VALID_OUTPUT_FORMATS` (`src/media/common.py:73`) lo leen `tasks.py` (339, 584, 1597), `clip_service.py:1007`, `editor_service.py:636`, `video_utils.py:391`, `task_service.py:527` y `workers/live_capture.py:80`; con un valor fuera del set todos caen a `"vertical"` o a su valor previo. Cada pieza "gaming" entró en `fb6cb96a` (y en `editor_service.py` con `04da2b5d`).
Producción lee este árbol en vivo: prohibido `git stash`/`checkout`/`reset`; el Redis de producción está en `127.0.0.1:6379`, los tests usan `REDIS_PORT=16397`. Sin commits. En las tablas, `\|` dentro de un comando es el escape Markdown de `|`.

## Cambios, archivo por archivo

### `backend/src/api/routes/live.py` — MODIFICAR
- `StartLiveSessionRequest.output_format`: `Literal["vertical", "vertical_fit", "vertical_pan", "vertical_split", "original"] = "vertical"`.
- Nuevo `@field_validator("output_format", mode="before")` + `@classmethod def _legacy_gaming_is_vertical(cls, value: object) -> object`: devuelve `"vertical"` si `value == "gaming"` (igualdad exacta, sensible a mayúsculas); si no, devuelve `value` intacto. `repository.create` y `JobQueue.enqueue_job` siguen recibiendo `payload.output_format`.

### `backend/src/media/common.py` — MODIFICAR
`VALID_OUTPUT_FORMATS` vuelve a `{"vertical", "vertical_fit", "vertical_pan", "vertical_split", "original"}`.

### `backend/src/video_utils.py` (l.418-419) y `backend/src/media/reframing.py` (l.1906-1908) — MODIFICAR
`video_utils.py`: `if reframe_format == "vertical":` y dentro `if get_config().speaker_framing:` (lo previo a `fb6cb96a`). `reframing.py`: solo el comentario, restaurado a `# Default "vertical": face-aware for low webcams and calls, tracked crop` / `# for a well-framed closeup, blurred full-frame fit for content shots.`

### `backend/src/services/editor_service.py` — MODIFICAR
l.264 `if output_format != "vertical":`; l.645 `if output_format in {"vertical", "vertical_split"}:`; se borra la entrada `"gaming"` del dict de `preset` (l.697-701). Las otras entradas y `.get(output_format, "auto9")` no cambian.

### `backend/src/services/video_service.py` — MODIFICAR
En `_select_highlight_segments` se quitan el parámetro `output_format: str = "vertical"` (l.1280) y el bloque `if output_format == "gaming": ... _build_gaming_activity_segments(...)` (l.1435-1442); en `process_video_complete` se quita `output_format=output_format,` de esa llamada (l.1755). `_build_gaming_activity_segments` queda intacto y sin llamadores.

### `backend/src/services/task_service.py` (l.523-529) — MODIFICAR
El override desde `source_metadata` de live se queda. Justo después: si `output_format not in VALID_OUTPUT_FORMATS`, `output_format = "vertical"` (jobs ARQ viejos con el argumento `"gaming"`).

### `backend/src/workers/live_capture.py` — MODIFICAR
- `_enqueue_segment`: tras el override de l.77-82, si `output_format not in VALID_OUTPUT_FORMATS`, `output_format = "vertical"`; así ni `source_metadata` ni el argumento 11 del job llevan `"gaming"`.
- `capture_live_session`: l.318 desempaqueta 3 valores (`inputs, title, source_video_id`), l.322-324 llama `repository.start_capture(db, session_id, title)` sin `game_title`, l.434 desempaqueta `inputs, _title, _source_video_id`.

### `backend/src/live_capture.py` — MODIFICAR
`resolve_live_inputs` vuelve a `-> tuple[list[tuple[str, str]], str, str | None]` y `return inputs, title[:200], source_video_id`. `_GENERIC_LIVE_CATEGORIES` y `_game_title_from_info` quedan sin cambios y sin llamadores. `LiveSessionRepository.start_capture(..., game_title=None)` y la columna `game_title` no se tocan.

### `backend/src/migrations/sql/20261119_0001_live_remove_gaming_output_format.sql` — CREAR
Tres sentencias en este orden: (1) `UPDATE live_stream_sessions SET output_format = 'vertical' WHERE output_format = 'gaming'`; (2) `ALTER TABLE live_stream_sessions DROP CONSTRAINT IF EXISTS live_stream_sessions_output_format_check`; (3) `ALTER TABLE live_stream_sessions ADD CONSTRAINT live_stream_sessions_output_format_check CHECK (output_format IN ('vertical', 'vertical_fit', 'vertical_pan', 'vertical_split', 'original'))`. `20261118_0001`, `_0002` y `_0003` no se editan.

### `init.sql` (l.148) — MODIFICAR
El CHECK de `output_format` lista los 5 valores, sin `'gaming'`. `game_title` (l.139) se queda.

## Muestras reales

| Muestra | Fuente | Contenido (recortado, sin PII) |
|---|---|---|
| Sesiones por encuadre | `docker exec -e PGOPTIONS='-c default_transaction_read_only=on' supoclip-postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At -c "SELECT output_format, count(*) FROM live_stream_sessions GROUP BY 1 ORDER BY 1"'` · 19/11/2026 | `gaming\|4`, `vertical\|28`, `vertical_pan\|6` |
| Gaming activas / tareas con gaming en `source_metadata` / de ellas en cola | mismo psql read-only, `count(*)` con `status IN ('queued','recording','stopping')`, `source_metadata->>'output_format' = 'gaming'`, y `status IN ('queued','processing')` · 19/11/2026 | `0` / `5` / `0` |
| Nombre del CHECK actual | mismo psql: `SELECT count(*) FROM pg_constraint WHERE conname = 'live_stream_sessions_output_format_check'` · 19/11/2026 | `1` |
| Salida del helper de picos | `.venv/bin/python -I -c "...VideoService._build_gaming_activity_segments(42.0, ([0.5],[0.5]), 'auto', 4)"` · 19/11/2026 | `[{"start_time": "00:00", "end_time": "00:25", "text": "", "relevance_score": 0.4, "reasoning": "Potential gameplay highlight near a audio and visual activity peak. This signal does not identify a specific in-game event.", "virality_score": 0, "hook_score": 0, "engagement_score": 0, "value_score": 0, "shareability_score": 0, "hook_type": "activity_peak", "hook_title": null}]` |

## Valores fijados

| Valor | medido / supuesto | Evidencia o riesgo |
|---|---|---|
| Sin trigger de `updated_at` en `live_stream_sessions` (el UPDATE no altera fechas) | medido | `sed -n 130,175p init.sql \| grep -n TRIGGER` → vacío |
| `"gaming"` se normaliza solo con igualdad exacta; `"GAMING"` sigue en 422 | supuesto | Los clientes viejos envían `"gaming"` en minúsculas (`fb6cb96a`); otra grafía nunca fue válida |

## Casos borde

| # | Caso | Se comprueba con |
|---|---|---|
| B1 | Si `POST /live/sessions` llega con `output_format: "gaming"`, responde 200 y `create` y el job reciben `"vertical"` | `test_start_live_session_enqueues_capture_job[gaming-vertical]` |
| B2 | Si llega `"square"` o `"GAMING"`, responde 422 y no crea ni encola | `test_start_live_session_rejects_unknown_output_format` |
| B3 | Si la fila de la sesión tiene `"gaming"` (migración aún no aplicada) y el job también, `source_metadata` y el argumento 11 llevan `"vertical"` | `test_live_segment_maps_legacy_gaming_session_to_vertical` |
| B4 | Si `source_metadata` de live trae `"gaming"` y el job `"gaming"`, el pipeline recibe `"vertical"` | `test_process_task_uses_saved_live_format_for_rendering[gaming-gaming-vertical]` |
| B5 | Si la IA no elige segmentos con `output_format` `"gaming"`, sale el fallback normal (`hook_type` `"fallback"`, fin `00:30`), igual que los 5 modos | `test_process_video_complete_uses_fallback_when_ai_selects_no_segments` |
| B6 | Si el editor abre una tarea vieja con `output_format` `"gaming"` y layout `stack`, el preset es `auto9` como en `vertical` | `test_prepare_keeps_split_and_stacked_layouts_in_preview_and_export[legacy_gaming]` |
| B7 | Si la plataforma trae `categories: ["Gaming", "Apex Legends"]`, `resolve_live_inputs` devuelve 3 valores y `_game_title_from_info` sigue devolviendo `"Apex Legends"` | `test_live_media_resolution_requires_an_active_broadcast` y `test_game_title_reads_specific_platform_category` |

## Lo que NO cambia

| Comportamiento que sigue igual | Se comprueba con |
|---|---|
| Los 5 encuadres llegan intactos a sesión, job, render y editor | `cd backend && REDIS_HOST=127.0.0.1 REDIS_PORT=16397 .venv/bin/pytest --no-cov -q -p no:cacheprovider tests/unit/test_live_routes.py tests/unit/test_reframing_sharpen.py tests/unit/test_editor_reframe.py` → `50 passed` (hoy `48 passed`), sin `failed` |
| Idioma de subtítulos de LIVE (`subtitle_language`) | `cd backend && REDIS_HOST=127.0.0.1 REDIS_PORT=16397 .venv/bin/pytest --no-cov -q -p no:cacheprovider tests/unit/test_assemblyai_polling.py tests/unit/test_live_routes.py tests/unit/test_task_service.py tests/unit/test_video_service.py -k language` → `12 passed, 111 deselected` (igual que hoy) |
| Migraciones aplicadas sin editar | `git diff --stat backend/src/migrations/sql/20261118_000*` → vacío |
| Resto de la suite: solo los 24 fallos base (host sin libass) | `cd backend && REDIS_HOST=127.0.0.1 REDIS_PORT=16397 .venv/bin/pytest --no-cov -q -p no:cacheprovider tests/unit 2>&1 \| grep ^FAILED \| sed 's/::.*//' \| sort \| uniq -c` → caption_render_roundtrip 1, caption_width 3, clip_captions_no_space 1, editor_broll 9, editor_document 5, editor_service 1, ffmpeg_filter_escaping 1, ffmpeg_sparse_inputs 1, overlap_framing 1, quality_editor_integration 1 |

## Criterios de aceptación

| # | Tiene que cumplirse | Se comprueba con | Estado |
|---|---|---|---|
| 1 | Ningún `"gaming"` como encuadre en backend | `cd backend && grep -rn '"gaming"' src --include='*.py' \| grep -v '^src/live_capture.py:22:' \| grep -v '^src/api/routes/live.py:.*value == "gaming"'` → vacío (la l.22 es la categoría genérica de `_GENERIC_LIVE_CATEGORIES`; la de `live.py` es el validador de compatibilidad que este mismo spec exige. Aclaración del orquestador, 19/11/2026) | ❌ |
| 2 | Tests nuevos y reemplazados pasan | `cd backend && REDIS_HOST=127.0.0.1 REDIS_PORT=16397 .venv/bin/pytest --no-cov -q -p no:cacheprovider tests/unit/test_live_routes.py tests/unit/test_live_capture.py tests/unit/test_live_orphan_sweep.py tests/unit/test_task_service.py tests/unit/test_video_service.py tests/unit/test_reframing_sharpen.py tests/unit/test_editor_reframe.py` → `149 passed` | ❌ |
| 3 | Suite completa sin fallos nuevos | `cd backend && REDIS_HOST=127.0.0.1 REDIS_PORT=16397 .venv/bin/pytest --no-cov -q -p no:cacheprovider tests/unit 2>&1 \| tail -1` → `24 failed, 2748 passed, 4 skipped` y los mismos 24 nombres de "Lo que NO cambia" | ❌ |
| 4 | Migración en orden y con los 5 valores | `ls backend/src/migrations/sql \| tail -1; grep -c "'gaming'" backend/src/migrations/sql/20261119_0001_live_remove_gaming_output_format.sql init.sql` → `20261119_0001_live_remove_gaming_output_format.sql`, `backend/src/migrations/sql/20261119_0001_live_remove_gaming_output_format.sql:1`, `init.sql:0` | ❌ |
| 5 | Código Gaming conservado | `cd backend && grep -cE "def _build_gaming_activity_segments\|def _game_title_from_info" src/services/video_service.py src/live_capture.py` → dos líneas, `src/services/video_service.py:1` y `src/live_capture.py:1` (en cualquier orden) | ❌ |
| 6 | Post-deploy (lo corre quien despliega, tras reiniciar `supoclip-backend`): sin filas gaming | `docker exec -e PGOPTIONS='-c default_transaction_read_only=on' supoclip-postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At -c "SELECT output_format, count(*) FROM live_stream_sessions GROUP BY 1 ORDER BY 1" -c "SELECT count(*) FROM schema_migrations WHERE version = '"'"'20261119_0001_live_remove_gaming_output_format.sql'"'"'"'` → ninguna línea `gaming\|`, `vertical\|` = 28 + 4 + sesiones nuevas, y `1` | ❌ |

## Tests

Obligatorios (validación de entrada y datos guardados). Archivos en `backend/tests/unit`; ninguna aserción se borra sin su equivalente:
- `test_live_routes.py`: parametrize `("output_format", "stored")` = los 5 con su mismo valor + `("gaming", "vertical")`; se asierta `stored` en `enqueue_job` y `create`. El test de rechazo se parametriza con `"square"` y `"GAMING"`.
- `test_live_capture.py`: `test_live_segment_processing_preserves_selected_styles` vuelve a `"vertical_split"` (sesión, metadata, `args[11]`) y conserva `subtitle_language == "es"`. Nuevo `test_live_segment_maps_legacy_gaming_session_to_vertical` (mismo montaje; sesión y `output_format=` en `"gaming"`; espera `"vertical"`). Las 3 pruebas de `resolve_live_inputs` esperan 3-tuplas (la de Twitch conserva `categories`). Nuevo `test_game_title_reads_specific_platform_category`.
- `test_live_orphan_sweep.py:48`: la lambda devuelve 3 valores.
- `test_task_service.py`: `test_process_task_uses_saved_live_gaming_format_for_rendering` pasa a `test_process_task_uses_saved_live_format_for_rendering` con `(saved, job_arg, expected)` = `("vertical_split", "original", "vertical_split")` y `("gaming", "gaming", "vertical")`.
- `test_video_service.py`: el test de fallback se parametriza con los 5 + `"gaming"` y vuelve a la igualdad completa del dict previo a `fb6cb96a` (`git show fb6cb96a^:backend/tests/unit/test_video_service.py`). Nuevo `test_gaming_activity_segments_helper_is_kept` contra la muestra real.
- `test_reframing_sharpen.py`: el test gaming pasa a `test_vertical_format_renders_the_planned_layout` con `"vertical"` en las dos llamadas, mismas aserciones.
- `test_editor_reframe.py`: el parametrize de `test_prepare_keeps_split_and_stacked_layouts_in_preview_and_export` pasa a `["split", "stack", "legacy_gaming"]`; formato `{"split": "vertical_split", "stack": "vertical", "legacy_gaming": "gaming"}[kind]`; `legacy_gaming` usa los mocks y expectativas de `stack`.

## FUERA de alcance

- Frontend, `home.json`, `docs/automatic-framing.md` y `CHANGELOG.md` (spec 020b).
- Construir el módulo Gaming; borrar `_build_gaming_activity_segments`, `_game_title_from_info`, la columna `game_title` o `start_capture(game_title=...)`.
- `subtitle_language`, `transcription.py`, los overrides genéricos de formato en `task_service.py` y `workers/live_capture.py`, specs 016-019, MCP.

## Supuestos

- No se reescriben los 5 `tasks.source_metadata` con `"gaming"`: cada lector pasa por `VALID_OUTPUT_FORMATS` y cae a `"vertical"`, y `tasks.py:339` nunca vuelve a escribir un valor fuera del set.
- Las 4 sesiones gaming en producción (ninguna activa) pasan a `vertical`; el valor original no se conserva aparte: nadie lo lee.
- 020 y 020b se despliegan en cualquier orden: un frontend viejo que manda `"gaming"` recibe 200 con `vertical` (B1).

## Preguntas que bloquean

ninguna

## Aclaraciones

ninguna
