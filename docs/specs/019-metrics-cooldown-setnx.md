# 019 — Cooldown atómico de `refresh-metrics` con `SET NX` en Redis

Fecha: 18/11/2026 · Slice: S4 (de S1 a S4, specs 015 a 019) · Estado: APROBADO (GATE 2, 19/11/2026)

## Objetivo

`POST /social/posts/{post_id}/refresh-metrics` toma la espera de 900 s por post con un `SET NX EX 900` en Redis antes de llamar al proveedor, así dos peticiones simultáneas o una que falla en el proveedor no permiten otra llamada en esos 15 min; el `Retry-After` siempre queda entre 1 y 900, con test para el tope.

## Contexto mínimo

Requiere 015 a 018 implementados y commiteados (`quota.claim_cooldown(key, seconds, *, pool_factory)` → `None` si tomó la espera, o los segundos que faltan entre 1 y `seconds`; lanza `QuotaUnavailable` si Redis falla; no hace nada con `PROVIDER_QUOTAS_ENABLED=false`). Hoy la ruta (`src/api/routes/social.py:306-319`) aplica `_enforce_metrics_cooldown` (l.286-303) sobre `last_metrics_at` de BD: se salta si el proveedor falla (no se escribe `last_metrics_at`) y con peticiones simultáneas. Los tests de la ruta están en `tests/unit/test_rate_limit.py` (`FakeRedis`, `make_real_app`, `adapter_for`, `down_adapter`, `_patch_metrics`, `signed_headers`). Sin commits.

## Cambios, archivo por archivo

### `backend/src/api/routes/social.py` — MODIFICAR
- Imports: `from ... import quota` (módulo) y `from ..errors import RATE_LIMIT_UNAVAILABLE_DETAIL`.
- Constante junto a `METRICS_COOLDOWN_DETAIL` (l.32): `METRICS_COOLDOWN_KEY = "social:metrics_cd:{post_id}"`.
- Nuevo `async def _claim_metrics_cooldown(request: Request, post_id: str) -> None`:
  1. `wait = await quota.claim_cooldown(METRICS_COOLDOWN_KEY.format(post_id=post_id), METRICS_REFRESH_COOLDOWN_SECONDS, pool_factory=lambda: request.app.state.queue_adapter.get_pool())` (la lambda hace que un `queue_adapter` ausente falle dentro de `claim_cooldown`, como `QuotaUnavailable`).
  2. `QuotaUnavailable` → `raise HTTPException(status_code=503, detail=RATE_LIMIT_UNAVAILABLE_DETAIL)`.
  3. `wait is not None` → `raise HTTPException(status_code=429, detail=METRICS_COOLDOWN_DETAIL, headers={"Retry-After": str(min(METRICS_REFRESH_COOLDOWN_SECONDS, max(1, wait)))})`.
- `refresh_post_metrics` (l.306): justo después de `_enforce_metrics_cooldown(post)` (l.314) y antes de `service.refresh_post_metrics(...)`, `await _claim_metrics_cooldown(request, post_id)`. Va después de `service.get_post` a propósito: solo el dueño del post puede crear su clave. La clave nunca se borra (ni si el proveedor falla). `_enforce_metrics_cooldown` se queda como segunda capa, sin cambios.

### `backend/tests/unit/test_rate_limit.py` — MODIFICAR
- `FakeRedis` (l.67): dos métodos nuevos, sin tocar los existentes: `async def set(self, key, value, nx=False, ex=None)` (con `nx` y la clave presente devuelve `None`; si no, guarda `[value, ex]` en `self.store` y devuelve `True`) y `async def ttl(self, key)` (`-2` si no existe, `-1` si su TTL es `None`, si no el TTL guardado).
- Tests nuevos C1-C7 (ver "Tests"). Ningún test existente cambia.

## Muestras reales

| Muestra | Fuente | Contenido (recortado, sin PII) |
|---|---|---|
| `SET NX EX` dos veces y `TTL` | `r.set("cd:p1", 1, nx=True, ex=900)` ×2 y `r.ttl` con redis-py 5.3.1 contra `docker run --rm -p 127.0.0.1:16399:6379 redis:7-alpine` (probe del spec 015) · 18/11/2026 | primero `True`, luego `None`; `TTL` → `900`; clave ausente → `-2` |

## Valores fijados

| Valor | medido / supuesto | Evidencia o riesgo |
|---|---|---|
| Espera por post 900 s | medido | `grep -n "METRICS_REFRESH_COOLDOWN_SECONDS = " src/api/routes/social.py` → `31:METRICS_REFRESH_COOLDOWN_SECONDS = 900` |
| La espera no se libera si el proveedor falla | supuesto | Decisión de Joshua (GATE 1): el fallo también gastó cuota |
| Redis caído → 503 (fallo cerrado) | supuesto | Decisión de Joshua: sin Redis no se llama al proveedor |

## Casos borde

| # | Caso | Se comprueba con |
|---|---|---|
| C1 | Si `last_metrics_at` está 10 min en el futuro, responde 429 con `METRICS_COOLDOWN_DETAIL` y `Retry-After` exactamente `"900"` sin llamar `refresh_post_metrics` (cuotas apagadas: es la capa de BD) | `test_metrics_cooldown_retry_after_is_capped` |
| C2 | Si las cuotas están encendidas y `last_metrics_at` es `None`, la primera petición da 200 y deja `fake.store["social:metrics_cd:p1"] == ["1", 900]`; la segunda da 429 con `Retry-After` `"900"`; `refresh_post_metrics` se llamó una vez | `test_metrics_redis_cooldown_blocks_second_call` |
| C3 | Si `refresh_post_metrics` lanza `SocialValidationError("boom")`, la primera da 400 y la segunda 429; la clave sigue en el fake | `test_metrics_cooldown_survives_provider_failure` |
| C4 | Si dos peticiones llegan a la vez (`asyncio.gather`), los estados ordenados son `[200, 429]` y `refresh_post_metrics` se llamó una vez | `test_metrics_cooldown_concurrent_requests` |
| C5 | Si la clave ya existe con TTL 5000, responde 429 con `Retry-After` `"900"`; con TTL `None` (sin expiración), `"1"` | `test_metrics_cooldown_ttl_is_clamped` |
| C6 | Si Redis está caído (`down_adapter()`, con `rate_limit_enabled = False` para que el 503 no venga del grupo `metrics`), responde 503 con `RATE_LIMIT_UNAVAILABLE_DETAIL` sin llamar `refresh_post_metrics` | `test_metrics_cooldown_redis_down_fails_closed` |
| C7 | Si `get_post` lanza `SocialNotFound`, responde 404 y `"social:metrics_cd:p1"` no está en `fake.store` | `test_metrics_cooldown_needs_ownership_first` |

## Lo que NO cambia

| Comportamiento que sigue igual | Se comprueba con |
|---|---|
| Grupos de límite, espera por `last_metrics_at` y tests de 013/014 (con cuotas apagadas, sin clave Redis) | `cd backend && .venv/bin/pytest --no-cov tests/unit/test_rate_limit.py -q` → `0 failed` (24 existentes más C1-C7) |
| Servicio social y proveedores | `cd backend && .venv/bin/pytest --no-cov tests/unit/test_social_service.py tests/unit/test_social_providers.py -q` → `0 failed` |
| Refresco de métricas con repositorio real (cuotas apagadas) | `docker run -d --rm --name pg019 -e POSTGRES_PASSWORD=t -p 127.0.0.1:15432:5432 postgres:15-alpine && sleep 6 && cd backend && TEST_DATABASE_URL=postgresql+asyncpg://postgres:t@127.0.0.1:15432/postgres .venv/bin/pytest --no-cov tests/integration/test_social_publishing.py -q; docker stop pg019` → `14 passed` |
| Servicio y cron de métricas sin diff en este slice | `cd backend && git diff --stat src/services/social_service.py src/workers/tasks.py src/quota.py` → vacío |
| Resto de la suite: solo los 26 fallos base de 015 | `cd backend && .venv/bin/pytest --no-cov tests/unit -q 2>&1 \| tail -1` → `26 failed, ...`, mismos archivos y nombres |

## Criterios de aceptación

| # | Tiene que cumplirse | Se comprueba con | Estado |
|---|---|---|---|
| 1 | Tests del cooldown pasan | `cd backend && .venv/bin/pytest --no-cov tests/unit/test_rate_limit.py -q -k metrics_cooldown` → `passed`, sin `failed` | ❌ |
| 2 | La clave se toma una sola vez, tras el dueño y la capa de BD | `cd backend && grep -n "_enforce_metrics_cooldown(post)\|await _claim_metrics_cooldown(request, post_id)" src/api/routes/social.py` → dos líneas consecutivas en `refresh_post_metrics`, primero `_enforce_metrics_cooldown` | ❌ |
| 3 | Test del tope `min(900, ...)` existe y pasa | `cd backend && .venv/bin/pytest --no-cov tests/unit/test_rate_limit.py -q -k retry_after_is_capped` → `1 passed` | ❌ |
| 4 | Sin regresión | los cinco comandos de "Lo que NO cambia" → `0 failed`, `0 failed`, `14 passed`, vacío, `26 failed` base | ❌ |

## Tests

Obligatorios (seguridad y coste, §9). Todos en `test_rate_limit.py`, usuario `user-a` con `signed_headers("user-a")`, URL `/social/posts/p1/refresh-metrics`, dentro de `try` / `finally: set_config_override(None)` como los tests actuales.
- `app = make_real_app(adapter_for(fake))` y `refresh = _patch_metrics(monkeypatch, app, last)`. Para encender cuotas (C2-C5, C7): `get_config().provider_quotas_enabled = True` tras `make_real_app` (es el override). C1 y C6 lo dejan apagado o encendido según el caso descrito.
- C3: `monkeypatch.setattr(SocialService, "refresh_post_metrics", AsyncMock(side_effect=SocialValidationError("boom")))` después de `_patch_metrics`.
- C5: precargar `fake.store["social:metrics_cd:p1"] = ["1", 5000]` y luego `["1", None]`.
- C6: `make_real_app(down_adapter())`, cuotas encendidas y `get_config().rate_limit_enabled = False`.
- C7: `monkeypatch.setattr(SocialService, "get_post", AsyncMock(side_effect=SocialNotFound("Post not found")))`.

## FUERA de alcance

- `social_service.py`, el cron `refresh_social_metrics`, la reserva de unidades de YouTube (017), `src/quota.py`, `src/rate_limit.py`, `main.py`, frontend.
- Quitar `_enforce_metrics_cooldown` o cambiar el grupo `metrics` 30/h.

## Supuestos

- La clave vive en Redis 900 s aunque el refresco falle o se cancele la petición después de tomarla; el usuario espera 15 min como mucho.
- Con `PROVIDER_QUOTAS_ENABLED=false` solo queda la capa de BD (la de hoy); por eso los tests existentes que repiten peticiones sobre el mismo post siguen pasando sin tocarlos.

## Preguntas que bloquean

ninguna

## Aclaraciones

ninguna
