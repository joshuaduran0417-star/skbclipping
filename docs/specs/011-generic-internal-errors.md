# 011 — Errores internos genéricos en respuestas 5xx

Fecha: 18/11/2026 · Slice: A-2b · Estado: APROBADO (18/11/2026)

## Objetivo

Ninguna respuesta 5xx del backend lleva el texto de una excepción interna: el cliente recibe un `detail` fijo más `trace_id`, y el detalle completo queda en el log con traza.

## Contexto mínimo

FastAPI. `backend/src/main.py` `http_exception_handler` ya devuelve `{"detail": exc.detail, "trace_id": ...}` y el header `x-trace-id`; `unhandled_exception_handler` ya da un 500 genérico con el texto `"An internal server error occurred. Contact support with the trace ID."`. El frontend (`frontend/src/lib/api-error.ts`, `formatSupportMessage`) muestra `detail` y le agrega `(Trace ID: …)`: no hay que tocarlo. Ningún test de `backend/tests`, `frontend/src` ni `frontend/e2e` depende de los textos `"Error retrieving…"` (grep 18/11/2026). Precedente de test sin DB: `backend/tests/unit/test_worker_health.py`. Sin commits.

## Cambios, archivo por archivo

### `backend/src/api/errors.py` — CREAR
- `logger = logging.getLogger(__name__)`.
- `INTERNAL_ERROR_DETAIL: str = "An internal server error occurred. Contact support with the trace ID."`
- `EMAIL_UNAVAILABLE_DETAIL: str = "Email delivery is temporarily unavailable. Contact support with the trace ID."`
- `def internal_error(action: str, exc: Exception) -> HTTPException`: llama `logger.exception("Internal error while %s", action, exc_info=exc)` y devuelve (no lanza) `HTTPException(status_code=500, detail=INTERNAL_ERROR_DETAIL)`. `action` es un literal en inglés, nunca datos del usuario. Solo depende de `logging` y `fastapi.HTTPException`.

### `backend/src/api/routes/tasks.py` y `backend/src/api/routes/media.py` — MODIFICAR
En cada uno de los 25 bloques `except Exception as e:` de abajo, borrar las dos sentencias que tiene (el `logger.error(...)` y el `raise HTTPException(status_code=500, detail=f"Error …: {str(e)}")`, sea de una o varias líneas) y poner una sola: `raise internal_error("<acción>", e) from e`. Importar `from ..errors import internal_error`. Nada más cambia en esos archivos. Línea (HEAD) → acción:
- `tasks.py`: 498 `retrieving tasks` · 774 `creating task` · 792 `retrieving billing summary` · 871 `retrieving task` · 897 `retrieving clips` · 1020 `updating task` · 1053 `deleting task` · 1089 `deleting clip` · 1135 `serving clip file` · 1234 `trimming clip` · 1260 `splitting clip` · 1284 `merging clips` · 1340 `updating captions` · 1367 `regenerating clip` · 1449 `updating task settings` · 1501 `exporting clip` · 1565 `cancelling task` · 1581 `loading performance metrics` · 1720 `retrying generation`.
- `media.py`: 172 `retrieving fonts` · 203 `serving font` · 271 `uploading font` · 298 `deleting font` · 328 `retrieving transitions` · 437 `uploading video`.

### `backend/src/main.py` — MODIFICAR
- Importar `from .api.errors import INTERNAL_ERROR_DETAIL` y usarlo como `detail` en `unhandled_exception_handler` (mismo texto que hoy).
- `/health/redis`: en el `except Exception as e:` agregar `logger.error("Redis health check failed: %s", e)` y devolver `{"status": "unhealthy", "redis": "disconnected"}` (sin la clave `error`). Sigue respondiendo 200, como hoy.

### `backend/src/api/routes/billing.py` (línea 62) y `backend/src/api/routes/account.py` (58, 87, 140) — MODIFICAR
El texto del `RuntimeError` sale de `SesEmailService.send_email` (`"Amazon SES is not configured. Set AWS_REGION, AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY and SES_FROM_EMAIL."`), de `ProductUpdateEmailsNotConfigured` (`"BACKEND_AUTH_SECRET is required for product-update emails"`) o de cualquier `RuntimeError` de boto3/asyncio/SQLAlchemy: es configuración interna, no dominio. En los 4 bloques `except RuntimeError as exc:` reemplazar `raise HTTPException(status_code=503, detail=str(exc)) from exc` por `logger.exception("Email delivery unavailable")` seguido de `raise HTTPException(status_code=503, detail=EMAIL_UNAVAILABLE_DETAIL) from exc`. Importar `from ..errors import EMAIL_UNAVAILABLE_DETAIL`. El status 503 y los 502 vecinos no cambian.

### `backend/tests/unit/test_internal_errors.py` — CREAR
Ver "Tests".

### `backend/src/database.py` — MODIFICAR
En `_build_engine`, agregar `hide_parameters=True` a `create_async_engine(...)`. Nada más cambia.

### `backend/src/repositories/session_lock_connection.py` — MODIFICAR
En `create_async_engine(db.bind.url, poolclass=NullPool)`, agregar `hide_parameters=True`.

## Muestras reales

| Muestra | Fuente | Contenido (recortado, sin PII) |
|---|---|---|
| 500 de ruta hoy | `backend/src/api/routes/tasks.py:498` · 18/11/2026 | `detail=f"Error retrieving tasks: {str(e)}"` |
| Cuerpo de HTTPException | `backend/src/main.py:142-151` · 18/11/2026 | `{"detail": exc.detail, "trace_id": trace_id}` + header `x-trace-id` |
| /health/redis hoy | `backend/src/main.py:240-252` · 18/11/2026 | `{"status": "unhealthy", "redis": "disconnected", "error": str(e)}` |
| RuntimeError de SES | `backend/src/services/email_service.py:84-87` · 18/11/2026 | `"Amazon SES is not configured. Set AWS_REGION, AWS_ACCESS_KEY_ID, ..."` |
| Frontend | `frontend/src/lib/api-error.ts:91-97` · 18/11/2026 | `` `${message} (Trace ID: ${traceId})` `` |

## Valores fijados

| Valor | medido / supuesto | Evidencia o riesgo |
|---|---|---|
| 25 sitios 500 con `str(e)` (19 tasks + 6 media) | medido | `grep -n 'status_code=500' backend/src/api/routes/{tasks,media}.py \| wc -l` → `25` |
| 26 tests unitarios ya fallan en HEAD (ffmpeg/fuentes del host) | medido | `cd backend && .venv/bin/pytest --no-cov tests/unit -q` → `26 failed, 2657 passed` |
| `/health/redis` sigue en 200 cuando falla | supuesto | cambiarlo a 503 podría disparar monitores o healthchecks; queda fuera |

## Casos borde

| # | Caso | Se comprueba con |
|---|---|---|
| B1 | Si una ruta de tasks.py lanza `RuntimeError("postgresql://user:secret@db/x")`, la respuesta es 500, `detail == INTERNAL_ERROR_DETAIL`, sin `secret` y con `trace_id` igual al header `x-trace-id` | `test_internal_errors.py::test_route_hides_exception_text` |
| B2 | Si `/fonts` o `/transitions` lanzan lo mismo, igual que B1 | `test_internal_errors.py::test_route_hides_exception_text` |
| B3 | Si `get_pool()` de Redis lanza, `/health/redis` da 200 con exactamente `{"status": "unhealthy", "redis": "disconnected"}` y header `x-trace-id` | `test_internal_errors.py::test_route_hides_exception_text` |
| B4 | Si se llama `internal_error`, el log tiene un registro ERROR con `exc_info[1] is exc` y la acción en el mensaje | `test_internal_errors.py::test_helper_logs_traceback` |
| B5 | Si el envío de email lanza `RuntimeError("Amazon SES is not configured. Set AWS_REGION…")`, la respuesta es 503 con `EMAIL_UNAVAILABLE_DETAIL` y sin `AWS_REGION` | `test_internal_errors.py::test_email_runtime_error_is_generic` |
| B6 | Si una consulta falla con `DBAPIError`, su texto no incluye los valores de los parámetros (`[SQL parameters hidden due to hide_parameters=True]`) | `cd backend && .venv/bin/pytest --no-cov tests/unit/test_internal_errors.py -q -k hide_parameters` |

## Lo que NO cambia

| Comportamiento que sigue igual | Se comprueba con |
|---|---|
| 4xx con mensajes de dominio (`ValueError`, conflictos, `code`) | `cd backend && .venv/bin/pytest --no-cov tests/unit/test_task_reader_auth.py tests/unit/test_task_resume_billing.py -q` → `passed` |
| Emails: RuntimeError → 503, otro error → 502 | `cd backend && .venv/bin/pytest --no-cov tests/unit/test_subscription_email.py tests/unit/test_verification_email.py tests/unit/test_password_reset_email.py tests/unit/test_affiliate_email.py -q` → `passed` |
| `/health/worker` no filtra la conexión | `cd backend && .venv/bin/pytest --no-cov tests/unit/test_worker_health.py -q` → `passed` |
| Resto de la suite unitaria | `cd backend && .venv/bin/pytest --no-cov tests/unit -q` → `26 failed`, los mismos de HEAD: test_caption_render_roundtrip (1), test_caption_width (3), test_clip_captions_no_space (1), test_editor_broll (9), test_editor_document (5), test_editor_reframe (2), test_editor_service (1), test_ffmpeg_filter_escaping (1), test_ffmpeg_sparse_inputs (1), test_overlap_framing (1), test_quality_editor_integration (1) |

## Criterios de aceptación

| # | Tiene que cumplirse | Se comprueba con | Estado |
|---|---|---|---|
| 1 | Tests nuevos pasan | `cd backend && .venv/bin/pytest --no-cov tests/unit/test_internal_errors.py -q` → `passed`, 0 failed | ❌ |
| 2 | No queda ningún `detail=f"Error` en rutas | `grep -rn 'detail=f"Error' backend/src/api/routes` → sin salida | ❌ |
| 3 | Billing/account no exponen `str(exc)` | `grep -n 'detail=str(exc)' backend/src/api/routes/billing.py backend/src/api/routes/account.py` → sin salida | ❌ |
| 4 | `/health/redis` sin `error` | `grep -n '"error": str(e)' backend/src/main.py` → sin salida | ❌ |
| 5 | Sin regresiones | `cd backend && .venv/bin/pytest --no-cov tests/unit -q` → `26 failed`, la misma lista de "Lo que NO cambia" | ❌ |
| 6 | Los dos engines ocultan parámetros | `grep -c "hide_parameters=True" backend/src/database.py backend/src/repositories/session_lock_connection.py` → `1` y `1` | ❌ |

## Tests

Seguridad → obligatorio. `backend/tests/unit/test_internal_errors.py`, sin DB, con `create_app(config=Config(), queue_adapter=adapter)` + `httpx.ASGITransport` (como `test_worker_health.py`), `app.dependency_overrides[get_db] = lambda: SimpleNamespace()`, y `SECRET = "postgresql://user:secret@db/x"`:
- `test_route_hides_exception_text`, parametrizado con 6 casos: `GET /tasks/` (monkeypatch `tasks._get_user_id_from_headers` y `tasks.TaskService` → `get_user_tasks` lanza), `GET /tasks/task-1/clips` (`tasks._require_task_reader` y `get_task_with_clips` lanza), `GET /tasks/metrics/performance` (`tasks.require_admin_user` y `get_performance_metrics` lanza), `GET /fonts` (`media._get_authenticated_user_id`, `media.FONTS_DIR` con `exists()` True, `media.list_available_fonts` lanza), `GET /transitions` (`src.video_utils.get_available_transitions` lanza), `GET /health/redis` (`get_pool` lanza). Comprueba B1–B3.
- `test_helper_logs_traceback` con `caplog` (B4).
- `test_email_runtime_error_is_generic`: `POST /account/verification-email` con el fixture de `test_verification_email.py` como modelo (B5).

## FUERA de alcance

Frontend (solo se leyó); cualquier 4xx; `clip_exports.py:87` y `social.py:61`; `/docs` (spec 010); rate limiting; cambiar el status de `/health/redis`; los `logger.error` que no estén en los 25 bloques; `api_keys.py:69` y `feedback.py:85` (ya dan texto fijo).

## Supuestos

- Helper en un módulo nuevo `backend/src/api/errors.py`: no existe módulo de utilidades de rutas en `backend/src/api/`; es la ubicación más neutra.
- Se pierde `font_name` del log en `serving font`/`deleting font`: el log de request del middleware ya registra la ruta con el mismo `trace_id`.
- `EMAIL_UNAVAILABLE_DETAIL` lo consume solo el servidor del frontend (`frontend/src/lib/auth.ts`, `frontend/src/server/affiliates.ts`), que lo loguea o lo envuelve; nadie compara el texto.

## Preguntas que bloquean

ninguna

## Aclaraciones

- Revisión ronda 1 (18/11/2026): security MEDIO, `logger.exception` ahora manda la traza a PostHog y `DBAPIError` incluye los parámetros de la consulta (ids, títulos, emails) → Joshua: agregarlo al 011 → `hide_parameters=True` en los dos engines, caso B6 y criterio 6.
