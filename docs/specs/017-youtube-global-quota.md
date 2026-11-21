# 017 — Cuota global de YouTube Data API en publicación y métricas

Fecha: 18/11/2026 · Slice: S3a (de S1 a S4, specs 015 a 019) · Estado: APROBADO (GATE 2, 19/11/2026)

## Objetivo

Toda subida a YouTube reserva 1.600 unidades y cada refresco de métricas 1 unidad del día PT antes de llamar al proveedor; sin cuota, la subida vuelve a `queued` diferida hasta el reset sin gastar intentos, el refresco manual responde 429 con `Retry-After` y el cron salta los posts de YouTube que quedan; un 403 de cuota real de YouTube bloquea la cuota hasta el reset.

## Contexto mínimo

Requiere el spec 015 implementado y commiteado (`quota.reserve_youtube(kind)`, `block_youtube_until_reset()`, `seconds_until_pacific_midnight()`, `QuotaExhausted.retry_after/.window`, `QuotaUnavailable`; conftest con cuotas apagadas). `social/youtube.py` es síncrono (`requests`) y corre en hilo vía `SocialService._call_provider` (`social_service.py:198`). `publish_post` (l.724) reclama el post con `claim_post`, que suma 1 a `attempts`; `_handle_publish_failure` (l.856) reintenta mientras `attempts < social_publish_max_attempts`. El cron `refresh_social_metrics` (`workers/tasks.py:217`) llama `refresh_due_metrics` (l.1022). Sin commits.

## Cambios, archivo por archivo

### `backend/src/social/base.py` — MODIFICAR
`SocialProviderError.__init__` (l.53) acepta `quota_exceeded: bool = False` (keyword, tras `outcome_unknown`) y guarda `self.quota_exceeded`. Nada más.

### `backend/src/social/youtube.py` — MODIFICAR
`_raise_for_status` (l.281): el `SocialProviderError` final (l.295) añade `quota_exceeded=response.status_code == 403 and "quota" in message.lower()`. La regla de `retryable` y el 401 no cambian.

### `backend/src/services/social_service.py` — MODIFICAR
- Imports: `random`, `time`, `from .. import quota` (import de módulo, para parchear en tests).
- Constantes: `YOUTUBE_QUOTA_WAIT_MESSAGE = "YouTube's daily upload limit for this app was reached. The post will be sent automatically after it resets."`, `METRICS_QUOTA_MESSAGE = "YouTube statistics are temporarily unavailable. Try again later."`, `QUOTA_UNAVAILABLE_MESSAGE = "This action is temporarily unavailable. Try again in a minute."`, `QUOTA_STORE_RETRY_SECONDS = 120`.
- Clases tras `SocialPlanRequired` (l.99): `class SocialQuotaExceeded(SocialError)` con `status_code = 429` y `__init__(self, message: str, retry_after: int)` que guarda `self.retry_after = max(1, int(retry_after))`; `class SocialQuotaUnavailable(SocialProviderUnavailable)` (503, sin cuerpo propio).
- `_enqueue_publish` (l.544): nuevo parámetro `job_suffix: str = ""`; `_job_id = f"social:{post_id}:{attempts}{job_suffix}"`. Con `""` los ids actuales no cambian.
- `publish_post`: dentro del `try`, justo antes de `result = await self._call_provider(provider.publish, ...)` (l.797): `if provider.name == "youtube": await quota.reserve_youtube("upload")`. Nueva cláusula antes de `except SocialProviderError` (l.798): `except (quota.QuotaExhausted, quota.QuotaUnavailable) as exc: return await self._defer_publish(post, attempts, exc)`. Al inicio del `except SocialProviderError as exc`: si `exc.quota_exceeded and provider.name == "youtube" and not exc.outcome_unknown` → `await quota.block_youtube_until_reset()` y `return await self._defer_publish(post, attempts, quota.QuotaExhausted(quota.seconds_until_pacific_midnight(), "youtube_upstream"))`; si no, lo de hoy.
- Nuevo `async def _defer_publish(self, post: Dict[str, Any], attempts: int, exc: Exception) -> Dict[str, Any]`:
  1. `QuotaExhausted` → `delay = exc.retry_after + random.randint(30, 600)`, `message = YOUTUBE_QUOTA_WAIT_MESSAGE`; cualquier otra → `delay = QUOTA_STORE_RETRY_SECONDS + random.randint(0, 60)`, `message = None`.
  2. `restored = max(0, attempts - 1)`; `await self.repo.update_post(self.db, post["id"], status="queued", attempts=restored, error_message=message, media_token_expires_at=None)`.
  3. `await self._enqueue_publish(post["id"], restored, defer_seconds=delay, job_suffix=f":q{int(time.time())}")`; si lanza `Exception` → `logger.exception("Failed to enqueue deferred social post %s", post["id"])` y `update_post(status="failed", error_message="Could not queue the post. Try again.")`.
  4. `logger.warning("Post %s deferred %ss (quota %s)", post["id"], delay, getattr(exc, "window", "unavailable"))` y devuelve `await self.repo.get_post(self.db, post["id"]) or post`. Nunca llama `_handle_publish_failure`.
- `refresh_post_metrics(self, post, *, user_id=None, source: str = "manual")`: dentro del `try`, justo antes de `metrics = await self._call_provider(provider.fetch_metrics, ...)` (l.1001): si `post["provider"] == "youtube"`, `await quota.reserve_youtube("metrics_cron" if source == "cron" else "metrics_manual")`; `QuotaExhausted` → `raise SocialQuotaExceeded(METRICS_QUOTA_MESSAGE, exc.retry_after) from None`; `QuotaUnavailable` → `raise SocialQuotaUnavailable(QUOTA_UNAVAILABLE_MESSAGE) from None`. Al inicio del `except SocialProviderError` (l.1007): si `exc.quota_exceeded and post["provider"] == "youtube"` → `await quota.block_youtube_until_reset()`; el resto sigue igual.
- `refresh_due_metrics`: variable `youtube_paused = False` y contador `skipped`. En el bucle, si `youtube_paused and post["provider"] == "youtube"` → `skipped += 1; continue` sin llamar nada. La llamada pasa a `await self.refresh_post_metrics(post, source="cron")`. Antes del `except Exception`, `except (SocialQuotaExceeded, SocialQuotaUnavailable) as exc:` → `youtube_paused = True`, `skipped += 1`, `logger.warning("YouTube metrics paused for this run (%s)", type(exc).__name__)`. Al final, si `skipped` → `logger.info("Skipped %s YouTube metrics refreshes until the quota resets", skipped)`. El valor devuelto sigue siendo `refreshed`.

### `backend/src/api/routes/social.py` — MODIFICAR
Importar `SocialQuotaExceeded`. `_http_error` (l.65): `HTTPException(status_code=exc.status_code, detail=str(exc), headers={"Retry-After": str(exc.retry_after)} if isinstance(exc, SocialQuotaExceeded) else None)`.

### `backend/tests/unit/test_social_service.py` y `backend/tests/unit/test_social_providers.py` — MODIFICAR
Solo tests nuevos (ver "Tests"); fixtures y tests existentes sin cambios.

## Muestras reales

no aplica: no hay captura real de un 403 `quotaExceeded` de YouTube (ver Aclaraciones de Joshua: se acepta la regla actual). El código reutiliza la regla que ya existe en producción (`sed -n 290,294p src/social/youtube.py` → `retryable = response.status_code in (403, 429, ...) and ("quota" in message.lower() ...`); el fixture de test es un cuerpo mínimo que solo depende de esa regla.

## Valores fijados

| Valor | medido / supuesto | Evidencia o riesgo |
|---|---|---|
| arq rechaza encolar un `_job_id` que existe, también el del job en curso | medido | `sed -n 158,160p .venv/lib/python3.11/site-packages/arq/connections.py` → `if await pipe.exists(job_key, ...)` y `return None` |
| El job de publicar no guarda resultado | medido | `grep -n "keep_result=0" src/workers/tasks.py` → `262:` |
| `social_publish_max_attempts` por defecto 3 | medido | `grep -n SOCIAL_PUBLISH_MAX_ATTEMPTS src/config.py` → `279:` con `"3"` |
| Diferido por cuota: `retry_after` más 30-600 s aleatorios | supuesto | Reparte las subidas tras el reset; con 8.500/1.600 entran 5 subidas al día en toda la plataforma |
| Diferido por Redis caído: 120 s más 0-60 s | supuesto | Decisión "re-encolar con espera corta" de Joshua |
| Reservas sin devolución si la subida o el refresco fallan | supuesto | Decisión de Joshua (GATE 1) |

## Casos borde

| # | Caso | Se comprueba con |
|---|---|---|
| B1 | Si la reserva de subida lanza `QuotaExhausted(5000, "youtube_day")`, no hay `publish`, el post queda `queued` con `attempts` 0 y `YOUTUBE_QUOTA_WAIT_MESSAGE`, y el último job tiene `_job_id` que empieza por `social:{id}:0:q` y `_defer_by` entre 5030 y 5600 s | `test_publish_defers_when_youtube_quota_is_exhausted` |
| B2 | Si eso pasa 4 veces seguidas (más que `social_publish_max_attempts` = 3), el post sigue `queued` con `attempts` 0 | `test_quota_deferral_never_spends_attempts` |
| B3 | Si la reserva lanza `QuotaUnavailable`, no hay `publish`, queda `queued`, `attempts` 0, `error_message` `None` y `_defer_by` entre 120 y 180 s | `test_publish_requeues_when_quota_store_is_down` |
| B4 | Si el proveedor no es `youtube`, `reserve_youtube` no se llama; si es `youtube`, se llama una vez con `"upload"` antes de `publish` | `test_only_youtube_reserves_upload_quota` |
| B5 | Si `publish` lanza `SocialProviderError("quota", retryable=True, quota_exceeded=True)`, se llama `block_youtube_until_reset` una vez y el post queda `queued` con `attempts` 0; con `outcome_unknown=True` sigue el camino de hoy (`failed`) | `test_upstream_quota_error_blocks_and_defers` |
| B6 | Si el re-encolado del diferido lanza, el post queda `failed` con `"Could not queue the post. Try again."` | `test_deferral_enqueue_failure_fails_the_post` |
| B7 | Si la reserva manual de métricas está agotada, lanza `SocialQuotaExceeded` (429, `retry_after` igual) sin `fetch_metrics`; con `QuotaUnavailable`, `SocialQuotaUnavailable` (503) | `test_manual_metrics_quota_errors` |
| B8 | Si el cron recorre 3 posts de YouTube y 1 de otro proveedor y la primera reserva falla, no hay `fetch_metrics` de YouTube, el otro sí se refresca y la reserva se pidió una sola vez, con `"metrics_cron"` | `test_cron_skips_youtube_after_quota_refusal` |
| B9 | Si `fetch_metrics` lanza `SocialProviderError(..., quota_exceeded=True)`, se llama `block_youtube_until_reset` y se lanza `SocialValidationError` como hoy | `test_metrics_upstream_quota_blocks` |
| B10 | Si YouTube responde 403 con `{"error": {"message": "quota", "code": 403}}`, el error tiene `quota_exceeded` y `retryable` verdaderos; 403 con `"forbidden"` o 500 dan `quota_exceeded` falso | `test_youtube_quota_error_is_flagged` |
| B11 | Si `_http_error` recibe `SocialQuotaExceeded("m", 77)`, devuelve 429 con `{"Retry-After": "77"}`; cualquier otro `SocialError` sale sin headers | `test_http_error_carries_retry_after` |

## Lo que NO cambia

| Comportamiento que sigue igual | Se comprueba con |
|---|---|
| Publicación, reintentos que gastan intentos, ids de job `social:{id}:{n}` | `cd backend && .venv/bin/pytest --no-cov tests/unit/test_social_service.py tests/unit/test_social_providers.py -q` → `0 failed` (109 existentes más los nuevos) |
| Rutas sociales, cooldown por `last_metrics_at` y grupos de límite | `cd backend && .venv/bin/pytest --no-cov tests/unit/test_rate_limit.py -q` → `24 passed` |
| Flujo social con repositorio real | `docker run -d --rm --name pg017 -e POSTGRES_PASSWORD=t -p 127.0.0.1:15432:5432 postgres:15-alpine && sleep 6 && cd backend && TEST_DATABASE_URL=postgresql+asyncpg://postgres:t@127.0.0.1:15432/postgres .venv/bin/pytest --no-cov tests/integration/test_social_publishing.py -q; docker stop pg017` → `13 passed` |
| TikTok e Instagram sin cambios | `cd backend && git diff --stat src/social/tiktok.py src/social/instagram.py src/youtube_utils.py` → vacío |
| Resto de la suite: solo los 26 fallos base de 015 | `cd backend && .venv/bin/pytest --no-cov tests/unit -q 2>&1 \| tail -1` → `26 failed, ...`, mismos archivos y nombres |

## Criterios de aceptación

| # | Tiene que cumplirse | Se comprueba con | Estado |
|---|---|---|---|
| 1 | Tests de redes y proveedores pasan | `cd backend && .venv/bin/pytest --no-cov tests/unit/test_social_service.py tests/unit/test_social_providers.py -q` → `0 failed` | ❌ |
| 2 | Dos reservas de YouTube en el servicio (subida y métricas) y dos bloqueos por 403 | `cd backend && grep -cE "quota\.reserve_youtube\(" src/services/social_service.py` → `2`; `grep -c "quota.block_youtube_until_reset()" src/services/social_service.py` → `2` | ❌ |
| 3 | El diferido nunca pasa por `_handle_publish_failure` | `cd backend && .venv/bin/pytest --no-cov tests/unit/test_social_service.py -q -k "quota or deferral"` → `passed`, sin `failed` | ❌ |
| 4 | Sin regresión | los cinco comandos de "Lo que NO cambia" → `0 failed`, `24 passed`, `13 passed`, vacío, `26 failed` base | ❌ |

## Tests

Obligatorios (seguridad, coste e integración externa, §9).
- `test_social_service.py`: fixtures `service` y `provider` existentes. `monkeypatch.setattr(social_module.quota, "reserve_youtube", fake)` con `fake(kind)` asíncrono que anota `kind` o lanza; `monkeypatch.setattr(social_module.quota, "block_youtube_until_reset", recorder)`. B8 asigna en la instancia `service.repo.list_posts_for_metrics_refresh = fake_list` (async, devuelve los 4 posts) y cuenta `fetch_metrics` con un envoltorio sobre `provider.fetch_metrics`. B6 usa una cola como `BrokenQueue` (l.1034) que solo falla cuando `_job_id` contiene `":q"`. B11 importa `_http_error` de `src.api.routes.social`.
- `test_social_providers.py` (B10): `FakeResponse`/`FakeSession` existentes sobre `("POST", "upload/youtube/v3/videos")`.

## FUERA de alcance

- Tope diario por usuario y duplicados (spec 018); cooldown `SET NX` de métricas (spec 019).
- `fetch_profile` (`channels.list`), `resolve_pending_post`, TikTok, Instagram, `youtube_utils.py` (preflight con API key: deuda observada, puede ser otro proyecto de Google).
- `src/quota.py` (si falta algo del 015 es BLOQUEADO), `src/rate_limit.py`, `workers/tasks.py`, frontend.

## Supuestos

- Un post diferido no tiene fecha límite: puede esperar varios resets si la cola de YouTube supera 5 subidas/día; el usuario lo puede cancelar (`queued` es cancelable).
- En el cron, "saltar los posts que quedan" se limita a los de YouTube: TikTok e Instagram no gastan esta cuota y están fuera de alcance.
- Un 403 de cuota tras enviar los bytes (`outcome_unknown`) no se difiere: puede que el video exista y solo el usuario decide.

## Preguntas que bloquean

ninguna

## Aclaraciones de Joshua

- P1 (detección del 403 de cuota de YouTube sin captura real) → Joshua, 18/11/2026: **opción A**. Se mantiene la regla actual de producción: un 403 cuyo mensaje contiene `"quota"` (sin distinguir mayúsculas) marca `quota_exceeded=True` y bloquea la cuota de YouTube hasta el reset PT (`block_youtube_until_reset`). Nuestro contador en Redis sigue siendo la barrera principal; si el texto real de YouTube no trajera `"quota"`, el post se comporta como hoy (reintento que gasta intento). Cambio en el spec: se quitó la pregunta; B5, B9 y B10 quedan como están.
