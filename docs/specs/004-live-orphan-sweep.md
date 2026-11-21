# 004 — Barrido de sesiones Live huérfanas

Fecha: 17/11/2026 · Slice: S3b-1 · Estado: APROBADO (18/11/2026)

## Objetivo

Ninguna fila de `live_stream_sessions` queda en `queued`/`recording`/`stopping` sin job vivo más de 5 min (15 min si está en `queued`): el job cierra su sesión ante errores o timeout y un cron cierra las huérfanas.

## Contexto mínimo

Backend Python 3.11 + arq 0.28 + Postgres (SQL con `text()`). El job `capture_live_session` (`backend/src/workers/live_capture.py`) corre en `LiveWorkerSettings` (cola `supoclip_live`, `max_tries=3`, `job_timeout=86400`, sin crons) con job id `live:{session_id}` (`backend/src/api/routes/live.py:99`). El índice `uq_live_stream_sessions_one_active_per_user` impide al usuario abrir otra Live mientras una fila siga activa. En arq, un timeout cancela el job y NO lo reintenta; un SIGTERM lo cancela y SÍ lo reintenta: ese reintento debe seguir igual. Sin Docker, sin BD real, sin commits, no cambies de rama.

## Cambios, archivo por archivo

### `backend/src/repositories/live_session_repository.py` — MODIFICAR
Agregar tres métodos a `LiveSessionRepository` (mismo estilo: `text()`, `await db.commit()`):
- `async def touch(self, db, session_id: str) -> None`: `UPDATE live_stream_sessions SET updated_at = NOW() WHERE id = :id AND status IN ('recording', 'stopping')`.
- `async def list_stale_sessions(self, db, *, stale_seconds: int, queued_stale_seconds: int, limit: int) -> list[dict]`: `SELECT id, user_id, status, stop_requested FROM live_stream_sessions WHERE (status IN ('recording','stopping') AND updated_at < NOW() - make_interval(secs => :stale_seconds)) OR (status = 'queued' AND updated_at < NOW() - make_interval(secs => :queued_stale_seconds)) ORDER BY updated_at LIMIT :limit`; devuelve `[dict(row) for row in result.mappings().all()]`. Sin commit.
- `async def close_orphaned(self, db, session_id: str, *, statuses: tuple[str, ...], stale_seconds: int, error: str) -> str | None`: un solo `UPDATE ... SET status = CASE WHEN stop_requested AND status = 'queued' THEN 'cancelled' WHEN stop_requested THEN 'completed' ELSE 'error' END, error_message = CASE WHEN stop_requested THEN NULL ELSE :error END, ended_at = NOW(), updated_at = NOW() WHERE id = :id AND status = ANY(:statuses) AND updated_at < NOW() - make_interval(secs => :stale_seconds) RETURNING status`. `statuses` se pasa como `list`. Commit siempre; devuelve el status final o `None` si no tocó fila (el job latió o cerró antes: carrera).

### `backend/src/workers/live_capture.py` — MODIFICAR
- Constantes nuevas: `HEARTBEAT_SECONDS = 30`, `LIVE_JOB_TIMEOUT_SECONDS = 24 * 60 * 60`, `TIMEOUT_MARGIN_SECONDS = 120`, `UNEXPECTED_ERROR = "Live capture stopped because of an unexpected recording error."` (reutiliza el texto actual de l.391) y `MAX_TIME_ERROR = "This live reached the maximum recording time of 12 hours."` (sustituye los dos literales actuales, mismo texto).
- `async def _finish_safely(repository, session_id: str, *, status: str, error: str | None = None) -> bool`: abre `AsyncSessionLocal()`, llama `repository.finish`; ante `Exception` hace `logger.exception` y devuelve `False`; si no hubo excepción, `True`.
- `async def _touch_safely(repository, session_id: str) -> None`: abre `AsyncSessionLocal()`, llama `repository.touch`; ante `Exception` hace `logger.warning` con `session_id` y el tipo de excepción y NO relanza.
- `def _is_timeout_cancel(job_started: float, deadline: float) -> bool`: `True` si `time.time() > deadline` o `time.monotonic() - job_started >= LIVE_JOB_TIMEOUT_SECONDS - TIMEOUT_MARGIN_SECONDS`.
- En `capture_live_session`: `job_started = time.monotonic()` como primera línea.
- Bloque inicial (lectura con `get`/`should_stop`/`finish`, hoy l.255-265): dentro de `try/except Exception`; en el except, `logger.exception`, `await _finish_safely(repository, session_id, status="error", error=UNEXPECTED_ERROR)` y `return {"session_id": session_id, "status": "error"}`. Los `return` actuales (`missing`, terminal, `completed`/`cancelled`) no cambian.
- El `except Exception` de arranque (l.280-292): su `finish` pasa a `_finish_safely` con el mismo status y mensaje.
- `status`, `error`, `process` y `deadline` se inicializan antes del `try` principal; `config = get_config()` y `output_pattern` (l.305-308) pasan a ser las primeras líneas DENTRO del `try` principal, así sus excepciones caen en el `except Exception` existente (status `error`, `UNEXPECTED_ERROR`).
- Latido: `last_heartbeat = time.monotonic()` antes del `try` principal; al inicio de cada vuelta de `while process.returncode is None:`, si `time.monotonic() - last_heartbeat >= HEARTBEAT_SECONDS`, `await _touch_safely(repository, session_id)` y `last_heartbeat = time.monotonic()`.
- `except asyncio.CancelledError:` si `_is_timeout_cancel(job_started, deadline)`: `status = "error"`, `error = MAX_TIME_ERROR`; si no: `status = "stopping"` (igual que hoy). En ambos casos `raise`.
- `finally`: `_stop_process(process)` dentro de `try/except Exception` con `logger.exception`; se elimina la lectura `should_stop` (hoy no cambia `status`); si `status != "stopping"`: `await asyncio.shield(_finish_safely(repository, session_id, status=status, error=error))`.

### `backend/src/workers/live_sweep.py` — CREAR
Importa a nivel de módulo `AsyncSessionLocal` (`..database`), `LiveSessionRepository`, y `job_key_prefix`, `in_progress_key_prefix` de `arq.constants`. Constantes: `LIVE_STALE_SECONDS = 300`, `LIVE_QUEUED_STALE_SECONDS = 900`, `LIVE_SWEEP_BATCH = 50`, `ORPHAN_MESSAGE = "The live capture stopped unexpectedly and was closed automatically."`.
`async def sweep_orphaned_live_sessions(ctx: dict) -> dict`: lista con `list_stale_sessions(stale_seconds=LIVE_STALE_SECONDS, queued_stale_seconds=LIVE_QUEUED_STALE_SECONDS, limit=LIVE_SWEEP_BATCH)`. Por cada fila:
- `queued`: `await ctx["redis"].exists(job_key_prefix + f"live:{id}", in_progress_key_prefix + f"live:{id}")`; si es `> 0` → se salta; si lanza `Exception` → `logger.warning` y se salta. Si es 0 → `close_orphaned(statuses=("queued",), stale_seconds=LIVE_QUEUED_STALE_SECONDS, error=ORPHAN_MESSAGE)`.
- `recording`/`stopping`: NO consulta Redis (manda el latido) → `close_orphaned(statuses=("recording", "stopping"), stale_seconds=LIVE_STALE_SECONDS, error=ORPHAN_MESSAGE)`.
- Si `close_orphaned` devuelve status: `logger.warning("Live session %s had no capture job; closed as %s", id, final)`. Una excepción en una fila se loguea con `logger.exception` y sigue con la siguiente.
Devuelve `{"checked": <filas listadas>, "closed": <cierres con status>, "skipped": <queued saltadas por Redis>}`.

### `backend/src/workers/tasks.py` — MODIFICAR
Importar `sweep_orphaned_live_sessions` de `.live_sweep` y `LIVE_JOB_TIMEOUT_SECONDS` de `.live_capture`. En `WorkerSettings.cron_jobs` agregar `cron(sweep_orphaned_live_sessions, second=30, timeout=120)`. En `LiveWorkerSettings`, `job_timeout = LIVE_JOB_TIMEOUT_SECONDS` (mismo valor, 86400).

### `backend/tests/unit/test_live_orphan_sweep.py` — CREAR
Todos los tests de este spec. Patrón de mocks: `_db_context` y `monkeypatch.setattr(live_worker, "AsyncSessionLocal", ...)` como en `tests/unit/test_live_capture.py:77-124`; `db = SimpleNamespace(execute=AsyncMock(...), commit=AsyncMock())` como en `tests/unit/test_live_routes.py:255-287`.

## Muestras reales

| Muestra | Fuente | Contenido (recortado, sin PII) |
|---|---|---|
| Prefijos de claves arq | `.venv/bin/python -c "import arq.constants as c;print(c.job_key_prefix,c.in_progress_key_prefix)"` · 17/11/2026 | `arq:job: arq:in-progress:` |
| Job id de la Live | `backend/src/api/routes/live.py:99` · 17/11/2026 | `_job_id=f"live:{session['id']}"` |
| Redis en ctx del cron | `arq/worker.py:361` · 17/11/2026 | `self.ctx['redis'] = self.pool` |

## Valores fijados

| Valor | medido / supuesto | Evidencia o riesgo |
|---|---|---|
| Timeout de arq cancela el job sin reintento; SIGTERM cancela y reintenta | medido | `arq/worker.py:599-631` (`wait_for(task, timeout_s)`; rama `CancelledError` → "will be run again") |
| `job_timeout` live = 86400 | medido | `grep -n job_timeout backend/src/workers/tasks.py` → `job_timeout = 24 * 60 * 60` |
| `HEARTBEAT_SECONDS=30`, `LIVE_STALE_SECONDS=300` | supuesto | Si un ciclo del bucle (ffprobe 30 s + encolar + backoff 30 s) supera 300 s, se cerraría una Live viva |
| `LIVE_QUEUED_STALE_SECONDS=900` | supuesto | `resolve_live_inputs` corre en `queued`; si tarda más de 15 min y Redis no tiene clave, se cierra |
| `TIMEOUT_MARGIN_SECONDS=120` | supuesto | Un SIGTERM en los últimos 2 min de 24 h se trataría como timeout (cierre en vez de reintento) |
| `LIVE_SWEEP_BATCH=50` | supuesto | Con más de 50 huérfanas, el resto se cierra en minutos siguientes |

## Casos borde

| # | Caso | Se comprueba con |
|---|---|---|
| B1 | Si el job recibe `CancelledError` pasado el `deadline`, llama `finish(status="error", error=MAX_TIME_ERROR)` y relanza `CancelledError` | `test_cancel_after_deadline_closes_session` |
| B2 | Si el job recibe `CancelledError` antes del `deadline` (SIGTERM), NO llama `finish` y relanza | `test_cancel_by_shutdown_leaves_session_for_retry` |
| B3 | Si `repository.get` lanza `RuntimeError` en la lectura inicial, devuelve `{"status": "error"}` sin propagar y llama `finish` con `UNEXPECTED_ERROR` | `test_initial_read_failure_finishes_with_error` |
| B4 | Si `get_config` lanza dentro del `try` principal, `finish` recibe `status="error"` | `test_config_failure_finishes_with_error` |
| B5 | Si `_stop_process` lanza en el `finally`, `finish` se llama igual | `test_stop_process_failure_still_finishes` |
| B6 | Si `HEARTBEAT_SECONDS=0`, el bucle llama `touch` al menos una vez; si `touch` lanza, la captura termina `completed` | `test_capture_loop_touches_session` |
| B7 | Si una `queued` vieja tiene clave en Redis (`exists` → 1), no se llama `close_orphaned` | `test_sweep_skips_queued_with_job` |
| B8 | Si Redis lanza, no se llama `close_orphaned` y `skipped` cuenta 1 | `test_sweep_skips_queued_when_redis_fails` |
| B9 | Si una `recording` vieja aparece en el listado, se cierra sin consultar Redis | `test_sweep_closes_stale_recording_without_redis` |
| B10 | Si `close_orphaned` devuelve `None` (el job latió), `closed` queda en 0 | `test_sweep_race_does_not_count_close` |
| B11 | Si se llama `close_orphaned`, su SQL exige `updated_at < NOW() - make_interval(secs => :stale_seconds)` y mapea `stop_requested` → `completed`/`cancelled` | `test_close_orphaned_sql_is_conditional` |
| B12 | Si se llama `touch`, su SQL solo afecta `recording`/`stopping` | `test_touch_sql_limits_to_active_capture` |

## Lo que NO cambia

| Comportamiento que sigue igual | Se comprueba con |
|---|---|
| Tests existentes de Live (32) | `cd backend && .venv/bin/pytest --no-cov tests/unit/test_live_capture.py tests/unit/test_live_routes.py -q` → `32 passed` |
| SIGTERM deja el job para reintento (no `finish`) | `test_cancel_by_shutdown_leaves_session_for_retry` |
| Crons existentes de `WorkerSettings` siguen registrados | `cd backend && .venv/bin/python -c "from src.workers.tasks import WorkerSettings as W;print(len(W.cron_jobs))"` → `7` |

## Criterios de aceptación

| # | Tiene que cumplirse | Se comprueba con | Estado |
|---|---|---|---|
| 1 | Tests nuevos y de Live pasan | `cd backend && .venv/bin/pytest --no-cov tests/unit/test_live_capture.py tests/unit/test_live_routes.py tests/unit/test_live_orphan_sweep.py -q` → `44 passed` o más, 0 failed | ❌ |
| 2 | El cron está registrado | `cd backend && .venv/bin/python -c "from src.workers.tasks import WorkerSettings as W;print(any(c.name.endswith('sweep_orphaned_live_sessions') for c in W.cron_jobs))"` → `True` | ❌ |
| 3 | `job_timeout` live sigue en 86400 | `cd backend && .venv/bin/python -c "from src.workers.tasks import LiveWorkerSettings as L;print(L.job_timeout)"` → `86400` | ❌ |

## Tests

Obligatorios (lógica de negocio y recuperación de estado): los 12 de "Casos borde", todos en `backend/tests/unit/test_live_orphan_sweep.py`. Para B1/B2, `_is_stop_requested` se monkeypatchea para lanzar `asyncio.CancelledError` y `started_at` es 13 h atrás (B1) o ahora (B2). Para B6, proceso falso con `returncode=None` cuyo `wait()` pone `returncode=0`.

## FUERA de alcance

- `frontend/src/app/live/live-dashboard.tsx` y cualquier UI (spec 005).
- `request_stop`, rutas de `backend/src/api/routes/live.py`, migraciones e índices.
- `max_tries`, `max_jobs` o crons del live worker; specs 005-008.

## Supuestos

- `recording`/`stopping` se cierran solo por latido, sin Redis: un `in-progress` persiste hasta 24 h tras `kill -9` (enfoque aprobado). Un reintento posterior lee status terminal y sale (l.260).
- El cron usa `ctx["redis"]` (mismo Redis db 0; las claves arq no dependen de la cola).

## Preguntas que bloquean

ninguna

## Aclaraciones

- Umbral de 300 s sin latido para `recording`/`stopping` (una sesión cuyo live-worker tarde >5 min en volver tras SIGTERM se cierra y no se reanuda) → Joshua 18/11/2026: confirmado, 5 minutos → sin cambios.
