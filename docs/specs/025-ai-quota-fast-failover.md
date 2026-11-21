# 025 — Failover rápido al agotar la cuota diaria de IA

Fecha: 19/11/2026 · Slice: A de ahorro de cuota de IA · Estado: APROBADO (GATE 2, 19/11/2026); implementación verificada localmente, GATE 3 pendiente

## Objetivo

Evitar cinco reintentos y hasta ~75 s de espera cuando el proveedor confirma que se agotó la cuota diaria del modelo principal. Si hay un respaldo configurado, cambiar a él inmediatamente; si no puede usarse, terminar la tarea con un error identificable y seguro.

## Contexto mínimo

`backend/src/ai.py` reintenta errores transitorios hasta cinco veces con backoff exponencial y puede usar `AI_ANALYSIS_FALLBACK_LLM` al final. `ModelHTTPError.body` está disponible en la versión instalada de pydantic-ai. Gemini devuelve `quotaId` bajo `error.details[].violations[]` y `retryDelay` en `error.details[]`; un `quotaId` con `PerDay` indica límite diario y `PerMinute` no activa este slice. El cuerpo puede contener datos sensibles: nunca registrar el objeto completo ni el texto de la excepción del proveedor.

## Cambios, archivo por archivo

### `backend/src/ai.py` — MODIFICAR

- Añadir `AIQuotaExhausted(RuntimeError)` con un mensaje público en inglés y sin detalles del proveedor.
- Extraer de `ModelHTTPError.body` únicamente `quotaId` y `retryDelay`. Reconocer cuota diaria solo si el status es 429 y un `quotaId` identifica `PerDay`. `PerMinute`, cuerpo ilegible, estructura desconocida y otros status mantienen el flujo actual.
- Al confirmar cuota diaria del primario, registrar el bloqueo del modelo en `_primary_blocked_until`, memoria del proceso. Duración: `retryDelay` válido, limitado a 12 horas; si falta o no se puede interpretar, 12 horas. Una fecha vencida no bloquea.
- Antes de llamar al primario, consultar ese bloqueo. Si sigue vigente, saltar directamente al fallback; no dormir ni llamar al primario.
- Si la cuota diaria aparece durante el análisis primario, saltar directamente al fallback sin backoff. Si el fallback también agota cuota diaria, no existe, o no puede construirse, lanzar `AIQuotaExhausted`. Mantener los cinco intentos y el backoff actuales para fallos transitorios que no sean cuota diaria.
- No guardar el contenido completo del 429 en logs. Para este caso, registrar solo `quotaId` y `retryDelay`; errores de fallback se registran por tipo, nunca por mensaje.
- En `get_most_relevant_parts_by_transcript`, dejar pasar `AIQuotaExhausted` sin envolverlo en el `RuntimeError` genérico actual.

### `backend/src/services/task_service.py` — MODIFICAR

- Si el error terminal es `AIQuotaExhausted`, guardar `error_code="ai_quota_exhausted"` antes de clasificar por texto.
- El `progress_message` usa el mensaje seguro de la excepción, en inglés. No cambiar cancelación, cuota por minuto ni los demás errores.
- No alterar el mecanismo de reembolso de minutos: las tareas sin clips mantienen su flujo normal.

### `backend/tests/unit/test_ai_retry.py` y `backend/tests/unit/test_task_service.py` — MODIFICAR

- Añadir pruebas para clasificación, failover y propagación del error tipado. Usar el cuerpo de respuesta capturado el 19/11 como fixture sin datos de usuario.

## Muestras reales

| Muestra | Fuente y valor |
|---|---|
| Respuesta de cuota diaria Gemini | Captura compartida por Joshua el 19/11/2026: `ModelHTTPError.body`, `quotaId="GenerateRequestsPerDayPerProjectPerModel-FreeTier"`, `retryDelay="41574s"`, HTTP 429; transcript omitido |

## Valores fijados

| Valor | Tipo | Evidencia o decisión |
|---|---|---|
| Cuota diaria identificada por `PerDay`; cuota por minuto por `PerMinute` | medido | `docs/HANDOFF_COPILOT.md`, sección 5; captura de error del 19/11 |
| Bloqueo del primario limitado a 12 horas | supuesto | Decisión de diseño registrada en `docs/HANDOFF_COPILOT.md`, sección 5 |
| Cache version permanece `windowed-rerank-v6` | medido | `backend/src/ai.py`: `TRANSCRIPT_ANALYSIS_CACHE_VERSION` |

## Casos borde

| # | Caso | Se comprueba con |
|---|---|---|
| B1 | Si llega 429 con `quotaId` diario, debe usarse el fallback sin espera | `test_daily_quota_fails_over_without_sleep` |
| B2 | Si el primario está bloqueado y el fallback existe, debe omitirse la llamada primaria | `test_blocked_primary_skips_to_fallback` |
| B3 | Si el `retryDelay` excede 12 h, debe limitarse a 12 h; si está vencido, no debe bloquear | `test_primary_block_expiry_and_cap` |
| B4 | Si fallback también agota cuota, no existe o no se construye, debe lanzarse `AIQuotaExhausted` sin divulgar el body | `test_quota_exhaustion_raises_safe_error` |
| B5 | Si llega 429 `PerMinute`, cuerpo ilegible o 503 transitorio, debe conservarse el reintento actual | `test_minute_quota_and_unknown_errors_keep_retry_behavior` |
| B6 | Si `TaskService` recibe `AIQuotaExhausted`, debe guardar su código y mensaje seguro | `test_task_service_records_ai_quota_exhausted` |
| B7 | Si se cancela durante la llamada o el backoff, debe propagarse la cancelación | `test_cancellation_during_request_passes_through` |

## Lo que NO cambia

| Comportamiento que sigue igual | Regresión |
|---|---|
| 429 transitorio sin señal de cuota diaria conserva el reintento | `tests/unit/test_ai_retry.py::test_transient_http_statuses_recover` |
| La clave de caché conserva la versión actual | `tests/unit/test_task_service.py::test_cache_key_includes_analysis_prompt_version` |

## Criterios de aceptación

| # | Condición observable | Comando → resultado esperado |
|---|---|---|
| 1 | La cuota diaria del primario cambia al fallback sin backoff | `pytest tests/unit/test_ai_retry.py::test_daily_quota_fails_over_without_sleep` → test aprobado; cero sleeps |
| 2 | Una cuota diaria vigente en memoria omite el modelo primario | `pytest tests/unit/test_ai_retry.py::test_blocked_primary_skips_to_fallback` → test aprobado; cero llamadas al primario |
| 3 | Una cuota por minuto o respuesta no reconocida conserva retries | `pytest tests/unit/test_ai_retry.py::test_minute_quota_and_unknown_errors_keep_retry_behavior` → test aprobado; reintentos preservados |
| 4 | El error terminal persiste `ai_quota_exhausted` y mensaje en inglés | `pytest tests/unit/test_task_service.py::test_task_service_records_ai_quota_exhausted` → test aprobado; metadatos exactos |
| 5 | La respuesta sensible no aparece en logs ni mensaje al usuario | `pytest tests/unit/test_ai_retry.py::test_quota_exhaustion_raises_safe_error` → test aprobado; texto sensible ausente |

## Tests

Comando focalizado:

```bash
cd backend && REDIS_HOST=127.0.0.1 REDIS_PORT=16397 .venv/bin/pytest --no-cov -q -p no:cacheprovider tests/unit/test_ai_retry.py tests/unit/test_task_service.py
```

No requiere Postgres ni Redis. No ejecutar pruebas contra `127.0.0.1:5432` o `127.0.0.1:6379`.

## FUERA de alcance

- Cambiar `ANALYSIS_SINGLE_WINDOW_MAX_SECONDS` (slice B), Live (slice C), frontend, workflows, prompts, render, caché o `TRANSCRIPT_ANALYSIS_CACHE_VERSION`.
- Reemplazar el backoff para errores 429 de minuto, 5xx o transporte.
- Persistir bloqueos entre procesos o reinicios.

## Supuestos

- Un límite diario del proveedor no se restablece dentro del tiempo del bloqueo, que se limita a 12 horas.
- El bloqueo es por modelo principal y proceso; otros workers pueden descubrir la cuota de forma independiente.
- El fallback configurado es la única alternativa en este slice; no se cambia el proveedor por otra política.

## Preguntas que bloquean

Ninguna

## Aclaraciones

- GATE 1 aprobado con las recomendaciones: orden A → B → C; B hasta 45 min sin invalidar la caché; C con intervalo de 15 min y omisión de trozos casi sin voz; aviso solo en inglés mediante `progress_message`.
- Este spec cubre A; B y C tendrán specs separados antes de su implementación.
