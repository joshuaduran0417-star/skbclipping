# 006 — Subida a AssemblyAI resistente a cortes de red breves

Fecha: 17/11/2026 · Slice: S3c · Estado: APROBADO (18/11/2026)

## Objetivo

Un corte de red de hasta 2 minutos durante la subida del audio a AssemblyAI no hace fallar la tarea: la subida se reintenta con backoff exponencial y jitter, y solo se crea un transcript pagado.

## Contexto mínimo

Backend Python (FastAPI + worker), SDK `assemblyai` 0.63.0, `httpx` 0.28.1. La subida vive en `backend/src/media/transcription.py`, función `_submit_and_wait_for_assemblyai_transcript` (líneas ~83-108): hoy hace 3 intentos con `time.sleep(2.0 ** attempt)` (2 s, 4 s). `transcriber.upload_file` lanza `httpx.TransportError` (sin respuesta) o `aai.types.TranscriptError(msg, status_code)` (respuesta no 200). El `submit` (crea transcript pagado) NO se reintenta nunca y no debe entrar al bucle. Tests en `backend/tests/unit/test_assemblyai_polling.py` (34 pasan hoy). Sin red real, sin commits.

## Cambios, archivo por archivo

### `backend/src/media/transcription.py` — MODIFICAR
1. Agregar `import random` junto a los imports de stdlib.
2. Constantes de módulo: `ASSEMBLYAI_UPLOAD_MAX_ATTEMPTS = 8`, `ASSEMBLYAI_UPLOAD_BACKOFF_BASE_SECONDS = 2.0`, `ASSEMBLYAI_UPLOAD_BACKOFF_MAX_SECONDS = 30.0`, `ASSEMBLYAI_UPLOAD_JITTER_RATIO = 0.25`, `ASSEMBLYAI_RETRYABLE_STATUS = frozenset({408, 429, 500, 502, 503, 504})`.
3. Nueva `_is_retryable_assemblyai_upload_error(error: BaseException) -> bool`: `True` si `isinstance(error, httpx.TransportError)` (incluye timeouts, ConnectError, RemoteProtocolError, WriteError); `True` si es `aai.AssemblyAIError` y `status_code` está en `ASSEMBLYAI_RETRYABLE_STATUS` o `500 <= status_code <= 599`; `False` en cualquier otro caso (4xx distinto de 408/429, `status_code is None` en `AssemblyAIError`, cualquier otra excepción).
4. Nueva `_assemblyai_upload_retry_delay(failed_attempt: int) -> float`: `base = min(ASSEMBLYAI_UPLOAD_BACKOFF_MAX_SECONDS, ASSEMBLYAI_UPLOAD_BACKOFF_BASE_SECONDS * 2 ** (failed_attempt - 1))`; devuelve `base * random.uniform(1.0, 1.0 + ASSEMBLYAI_UPLOAD_JITTER_RATIO)`. Para 1..7 las bases son 2, 4, 8, 16, 30, 30, 30 (suma 120 s; con jitter 120-150 s).
5. Nueva `_upload_audio_with_retries(transcriber, media_path: Path) -> str`: llama `transcriber.upload_file(str(media_path))` hasta `ASSEMBLYAI_UPLOAD_MAX_ATTEMPTS` veces. Captura solo `(httpx.TransportError, aai.AssemblyAIError)`. Si no es reintentable: re-lanza la misma excepción. Si es el último intento: `raise RuntimeError(f"AssemblyAI audio upload unavailable after {N} attempts" + (f" (HTTP {status})." if status else ".")) from None`, con `status = getattr(error, "status_code", None)`. Si no: `logger.warning("AssemblyAI audio upload failed (%s, HTTP %s); retrying in %.1fs (%s/%s)", type(error).__name__, status, delay, attempt, N)` y `time.sleep(delay)`. Al primer éxito devuelve la URL y no vuelve a llamar `upload_file`. El log NUNCA incluye `str(error)`, headers ni la API key.
6. En `_submit_and_wait_for_assemblyai_transcript`, reemplazar el bucle `for attempt in range(1, 4)` por `audio_url = _upload_audio_with_retries(transcriber, media_path)`. El resto de la función queda igual.

### `backend/tests/unit/test_assemblyai_polling.py` — MODIFICAR
- `test_exhausted_upload_retries_do_not_submit_transcript`: esperar `"after 8 attempts"` y `call_count == 8`.
- `test_exhausted_gateway_errors_are_safe_to_display_and_do_not_submit`: esperar `r"after 8 attempts \(HTTP 502\)"` y `call_count == 8`.
- Agregar los tests de B1-B9 (abajo). `time.sleep` ya está parcheado por `polling_job`; para B5/B6 parchear `transcription.random.uniform`.

## Muestras reales

| Muestra | Fuente | Contenido (recortado, sin PII) |
|---|---|---|
| Fallo 1 | `docker logs supoclip-worker` · 18/11/2026 00:17:07 UTC | `WARNING AssemblyAI audio upload failed (HTTP None); retrying upload (1/3)` |
| Fallo 2 | `docker logs supoclip-worker` · 18/11/2026 00:17:13 UTC | `WARNING AssemblyAI audio upload failed (HTTP None); retrying upload (2/3)` |
| Agotado | `docker logs supoclip-worker` · 18/11/2026 00:17:21 UTC | `ERROR Error in AssemblyAI transcription: AssemblyAI audio upload unavailable after 3 attempts.` |
| Error SDK con respuesta | `backend/.venv/.../assemblyai/api.py` líneas 101-110 · 17/11/2026 | `raise types.TranscriptError(f"Failed to upload audio file: ...", response.status_code)` |

"HTTP None" = `httpx.TransportError` (sin respuesta); la tarea era `311ab9dc-85ca-4017-8431-26409a7b1d07` (segmento Live de Kick).

## Valores fijados

| Valor | medido / supuesto | Evidencia o riesgo |
|---|---|---|
| Política actual: 3 intentos, esperas 2 s y 4 s | medido | `sed -n 92,107p backend/src/media/transcription.py` → `range(1, 4)`, `time.sleep(2.0 ** attempt)` |
| Ventana real de fallo actual ~14 s | medido | `docker logs supoclip-worker` (18/11/2026) → `00:17:07` primer fallo, `00:17:21` agotado |
| `ReadTimeout`, `ConnectError`, `ConnectTimeout`, `RemoteProtocolError`, `WriteError`, `PoolTimeout` heredan de `httpx.TransportError` | medido | `.venv/bin/python -c "issubclass(...)"` → `True` x6 |
| 8 intentos; esperas base 2,4,8,16,30,30,30 s; jitter x[1.0, 1.25] → espera total 120-150 s | supuesto | cortes observados de "decenas de segundos"; si un corte supera ~2.5 min la tarea falla igual |
| Tope de espera por reintento 30 s (37.5 s con jitter) | supuesto | más alto alarga tareas sin beneficio claro |
| Timeout por request de subida 60 s (`ASSEMBLY_AI_REQUEST_TIMEOUT_SECONDS`, sin cambio) | medido | `backend/src/config.py` línea 50; peor caso 8x60 s + 150 s ≈ 10.5 min, aceptado |
| 4xx (salvo 408/429) definitivo; 5xx y 408/429 reintentables | supuesto | contrato pedido; 408 ya era reintentable hoy |

## Casos borde

| # | Caso | Se comprueba con |
|---|---|---|
| B1 | Si `upload_file` lanza `httpx.ConnectError` 7 veces y luego devuelve URL, se devuelve esa URL, `upload_file` se llama 8 veces y `submit` 1 vez con esa URL | `test_upload_recovers_after_seven_network_failures` |
| B2 | Si lanza `httpx.RemoteProtocolError` o `httpx.WriteError` una vez, se reintenta | `test_upload_retries_other_transport_errors` (parametrizado) |
| B3 | Si lanza `TranscriptError(..., 507)` una vez, se reintenta (5xx fuera de la lista fija) | `test_upload_retries_any_5xx` |
| B4 | Si lanza `TranscriptError(..., 413)` o `TranscriptError(..., None)`, se re-lanza sin reintentar y `submit` no se llama | `test_upload_non_retryable_status_raises_immediately` (parametrizado) |
| B5 | Si `random.uniform` se parchea a devolver su mínimo, las esperas son exactamente `[2, 4, 8, 16, 30, 30, 30]` y suman 120 | `test_upload_backoff_schedule_covers_two_minutes` |
| B6 | Si `random.uniform` se parchea a devolver su máximo, cada espera es `base * 1.25` y ninguna supera 37.5 | `test_upload_backoff_jitter_upper_bound` |
| B7 | Si el error contiene la API key en su mensaje (`ConnectError("key=sk-test-secret")`), ningún registro del log (`caplog`) ni el `RuntimeError` final contiene `sk-test-secret` | `test_upload_retry_log_omits_secrets` |
| B8 | Si `submit` falla con `httpx.ReadTimeout` tras una subida exitosa, `upload_file` se llamó 1 sola vez | `test_submission_timeout_is_not_retried` (existente) |
| B9 | Si `upload_file` lanza `FileNotFoundError`, se propaga sin reintento | `test_upload_missing_file_is_not_retried` |

## Lo que NO cambia

| Comportamiento que sigue igual | Se comprueba con |
|---|---|
| Polling de estado reintenta el mismo job sin re-subir ni re-enviar | `cd backend && .venv/bin/pytest --no-cov tests/unit/test_assemblyai_polling.py -q -k "poll or status_503 or budget"` → todos pasan |
| 400/401/403/404/422 no se reintentan | `... -k sdk_permanent_upload_errors_do_not_retry` → 5 passed |
| 408/429/500/502/503/504 se reintentan | `... -k sdk_transient_upload_errors_retry` → 6 passed |
| El `RuntimeError` final no filtra el cuerpo HTML del 502 | `... -k exhausted_gateway_errors` → 1 passed |
| Selección de modelos e idioma | `... -k "aliases or language or deployment"` → todos pasan |

## Criterios de aceptación

| # | Tiene que cumplirse | Se comprueba con | Estado |
|---|---|---|---|
| 1 | Toda la suite del archivo pasa, incluidos B1-B9 | `cd backend && .venv/bin/pytest --no-cov tests/unit/test_assemblyai_polling.py -q` → `0 failed`, al menos 44 passed | ❌ |
| 2 | Ya no queda la política de 3 intentos | `grep -n "range(1, 4)\|after 3 attempts" backend/src/media/transcription.py` → sin salida | ❌ |
| 3 | El log de reintento no interpola el error | `grep -n "retrying in" backend/src/media/transcription.py` → una línea, sin `error)` ni `str(error` como argumento | ❌ |
| 4 | El módulo importa sin errores | `cd backend && .venv/bin/python -c "import src.media.transcription as t; print(t.ASSEMBLYAI_UPLOAD_MAX_ATTEMPTS)"` → `8` | ❌ |

## Tests

Obligatorios (lógica de negocio con costo: un submit de más es dinero). Unitarios en `backend/tests/unit/test_assemblyai_polling.py` con el fixture `polling_job` existente (`httpx.MockTransport`, `Mock` de `upload_file`/`submit`, `time.sleep` parcheado). Cero red real, cero llamadas a AssemblyAI.

## FUERA de alcance

- Cambiar de proveedor de transcripción o activar Whisper/transcripción local como fallback.
- Live, UI, mensajes de error en frontend, estados de tarea.
- Reintentar automáticamente la tarea `311ab9dc-...` ni ninguna tarea fallida.
- La lógica de polling (`consecutive_failures`) y el `submit`.
- `backend/src/config.py` y timeouts por request.
- Subida reanudable o por chunks.

## Supuestos

- `AssemblyAIError` con `status_code=None` se trata como definitivo: el SDK 0.63.0 siempre pasa status en la subida, así que no aparece en la práctica; es seguro y evita reintentar errores desconocidos.
- Re-subir el audio entero en cada intento es seguro: la subida no crea transcript pagado (comentario existente en el código).
- Jitter multiplicativo hacia arriba (no "full jitter") para garantizar el piso de 120 s; con un solo worker no hay estampida que evitar.

## Preguntas que bloquean

ninguna

## Aclaraciones

ninguna
