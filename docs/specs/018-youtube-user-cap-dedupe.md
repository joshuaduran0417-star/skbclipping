# 018 — Tope diario de subidas a YouTube por usuario y bloqueo de duplicados

Fecha: 18/11/2026 · Slice: S3b (de S1 a S4, specs 015 a 019) · Estado: APROBADO (GATE 2, 19/11/2026)

## Objetivo

`POST /social/posts` y `POST /social/posts/{id}/retry` hacia YouTube fallan rápido: 429 con `Retry-After` cuando el usuario llegó a su tope diario (día PT: Pro 3, Creator 6, resto 1) y 409 cuando el mismo clip ya está programado, en cola, publicándose o publicado en las últimas 24 h en la misma cuenta conectada.

## Contexto mínimo

Requiere 015 y 017 implementados y commiteados (`quota.enabled()`, `quota.reserve_youtube_user_upload(user_id, daily_cap)`, `QuotaExhausted`, `QuotaUnavailable`) y 017 (`SocialQuotaExceeded` 429 con `retry_after`, `SocialQuotaUnavailable` 503, `QUOTA_UNAVAILABLE_MESSAGE`, `_http_error` con `Retry-After`). El plan sale de `BillingService(db, config).get_usage_summary(user_id)` (`billing_service.py:200`): `plan`, `subscription_status`, `subscription_provider`; con monetización apagada devuelve `plan: "self_host"`. Creator es el id interno `scale`. En esta máquina `127.0.0.1:6379` es el Redis de producción: ningún test puede llegar a `JobQueue.get_pool`. Sin commits.

## Cambios, archivo por archivo

### `backend/src/repositories/social_repository.py` — MODIFICAR
Nuevo `@staticmethod async def find_duplicate_post(db: AsyncSession, *, clip_id: str, social_account_id: str, exclude_post_id: str = "") -> Optional[str]`: un `SELECT id FROM social_posts ... LIMIT 1` con `text()` y parámetros, que filtra `clip_id = :clip_id`, `social_account_id = :social_account_id`, `id <> :exclude_post_id` y (`status IN ('scheduled', 'queued', 'publishing')` o (`status = 'published'` y `COALESCE(published_at, updated_at) >= NOW() - INTERVAL '24 hours'`)). Devuelve el `id` o `None`. Los `failed` y `cancelled` nunca cuentan.

### `backend/src/services/social_service.py` — MODIFICAR
- Import: `grants_paid_access` desde `.billing_service`.
- Constantes: `YOUTUBE_USER_CAP_MESSAGE = "You've reached today's YouTube upload limit. Try again after the daily reset."` y `DUPLICATE_POST_MESSAGE = "This clip is already scheduled, queued or published on this account in the last 24 hours."`.
- Clase `class SocialConflict(SocialError)` con `status_code = 409`.
- Función de módulo `def youtube_daily_upload_cap(summary: Dict[str, Any], config) -> int`: `paid = grants_paid_access(summary.get("plan"), summary.get("subscription_status"), summary.get("subscription_provider"))`; `plan = (summary.get("plan") or "").lower()`. `paid and plan == "scale"` → `getattr(config, "youtube_uploads_per_user_per_day_creator", 6)`; `paid and plan == "pro"` → `getattr(config, "youtube_uploads_per_user_per_day_pro", 3)`; cualquier otro caso → `getattr(config, "youtube_uploads_per_user_per_day_other", 1)`. No mira `is_admin`.
- `async def _ensure_not_duplicate(self, *, clip_id: Optional[str], social_account_id: Optional[str], exclude_post_id: str = "") -> None`: si `not quota.enabled()` o falta `clip_id` o `social_account_id` → retorna. Si `await self.repo.find_duplicate_post(self.db, clip_id=..., social_account_id=..., exclude_post_id=...)` devuelve algo → `raise SocialConflict(DUPLICATE_POST_MESSAGE)`.
- `async def _reserve_user_upload(self, user_id: str) -> None`: si `not quota.enabled()` → retorna sin leer facturación. `summary = await BillingService(self.db, self.config).get_usage_summary(user_id)`; `await quota.reserve_youtube_user_upload(user_id, youtube_daily_upload_cap(summary, self.config))`; `QuotaExhausted` → `raise SocialQuotaExceeded(YOUTUBE_USER_CAP_MESSAGE, exc.retry_after) from None`; `QuotaUnavailable` → `raise SocialQuotaUnavailable(QUOTA_UNAVAILABLE_MESSAGE) from None`.
- `create_post`: tras el chequeo de `can_schedule` (l.513-517) y antes de `self.repo.create_post` (l.519): `if provider.name == "youtube":` primero `await self._ensure_not_duplicate(clip_id=clip_id, social_account_id=account["id"])` y luego `await self._reserve_user_upload(user_id)`.
- `retry_post`: tras el bloque de TikTok y antes de `self.repo.requeue_post` (l.622): `if post["provider"] == "youtube":` `await self._ensure_not_duplicate(clip_id=post.get("clip_id"), social_account_id=post.get("social_account_id"), exclude_post_id=post_id)` y luego `await self._reserve_user_upload(user_id)`.

### `backend/tests/unit/test_social_service.py` — MODIFICAR
Solo tests nuevos (ver "Tests"). `FakeRepo` no cambia: los tests asignan `find_duplicate_post` en la instancia.

### `backend/tests/integration/test_social_publishing.py` — MODIFICAR
Un test nuevo de SQL real (B9).

## Muestras reales

no aplica: no entra ningún dato externo nuevo; el plan sale del resumen interno de facturación (`sed -n 200,231p src/services/billing_service.py`) y la consulta de duplicados lee solo `social_posts`.

## Valores fijados

| Valor | medido / supuesto | Evidencia o riesgo |
|---|---|---|
| Tope por día PT: Pro 3, Creator (`scale`) 6, resto 1; sin bypass de admin | supuesto | Decisión de Joshua (GATE 1). Revisable en GATE 2 |
| "Pro/Creator" exige acceso pagado vigente | medido | `sed -n 29,45p src/services/billing_service.py` → `grants_paid_access`: plan pagado y estado `active`/`trialing` (o `past_due` de Stripe) |
| Monetización apagada → `plan: "self_host"` → tope 1 | medido | `grep -n '"plan": "self_host"' src/services/billing_service.py` → `210:` |
| Ventana de duplicados: 24 h sobre `published_at` para publicados; en curso siempre cuentan | supuesto | Ver Supuestos |
| La unidad del tope se gasta al crear o reintentar, aunque luego falle o pierda la carrera | supuesto | Decisión "sin devolución" de Joshua; acota a lo sumo 1 unidad por clic |

## Casos borde

| # | Caso | Se comprueba con |
|---|---|---|
| B1 | Si el resumen es `pro`/`active`, el tope es 3; `scale`/`trialing` → 6; `pro`/`canceled` → 1; `self_host` → 1; `free` → 1; `scale`/`past_due`/`stripe` → 6 | `test_youtube_daily_upload_cap` (parametrizado) |
| B2 | Si un usuario Pro crea un post de YouTube con cuotas encendidas, `reserve_youtube_user_upload` se llama una vez con `("user-1", 3)` después de `find_duplicate_post` | `test_create_post_reserves_user_upload` |
| B3 | Si la reserva lanza `QuotaExhausted(4000, "youtube_user_uploads")`, `create_post` lanza `SocialQuotaExceeded` con `status_code` 429 y `retry_after` 4000, sin post ni job | `test_user_cap_blocks_new_posts` |
| B4 | Si la reserva lanza `QuotaUnavailable`, lanza `SocialQuotaUnavailable` (503) sin post ni job | `test_user_cap_store_down_fails_closed` |
| B5 | Si `find_duplicate_post` devuelve un id, `create_post` lanza `SocialConflict` (409) sin reservar tope ni crear post | `test_duplicate_post_is_rejected` |
| B6 | Si se reintenta un post `failed`, `find_duplicate_post` recibe `exclude_post_id` = ese id; si devuelve otro id, lanza `SocialConflict` y el post sigue `failed`; si no, reserva una vez y queda `queued` | `test_retry_checks_duplicates_and_cap` |
| B7 | Si el proveedor no es YouTube (`provider.name = "instagram"`), no se llama `find_duplicate_post` ni `reserve_youtube_user_upload` | `test_cap_and_dedupe_only_for_youtube` |
| B8 | Si `PROVIDER_QUOTAS_ENABLED=false`, no se llama `find_duplicate_post` ni `get_usage_summary` | `test_cap_and_dedupe_off_without_quotas` |
| B9 | Si en Postgres real hay un post `queued` del par, devuelve su id; `failed` o `cancelled` → `None`; `published` hace 23 h → id; hace 25 h → `None`; con `exclude_post_id` propio → `None`; otra cuenta → `None` | `test_duplicate_post_lookup_with_real_repository` |

## Lo que NO cambia

| Comportamiento que sigue igual | Se comprueba con |
|---|---|
| Redes, programación por plan (402), reintentos y TikTok | `cd backend && .venv/bin/pytest --no-cov tests/unit/test_social_service.py tests/unit/test_social_providers.py -q` → `0 failed` (existentes de 017 más los nuevos) |
| Flujo social con repositorio real | `docker run -d --rm --name pg018 -e POSTGRES_PASSWORD=t -p 127.0.0.1:15432:5432 postgres:15-alpine && sleep 6 && cd backend && TEST_DATABASE_URL=postgresql+asyncpg://postgres:t@127.0.0.1:15432/postgres .venv/bin/pytest --no-cov tests/integration/test_social_publishing.py -q; docker stop pg018` → `14 passed` (13 existentes más B9) |
| Límites por usuario de 013/014 | `cd backend && .venv/bin/pytest --no-cov tests/unit/test_rate_limit.py -q` → `24 passed` |
| Facturación sin cambios | `cd backend && git diff --stat src/services/billing_service.py src/quota.py` → vacío |
| Resto de la suite: solo los 26 fallos base de 015 | `cd backend && .venv/bin/pytest --no-cov tests/unit -q 2>&1 \| tail -1` → `26 failed, ...`, mismos archivos y nombres |

## Criterios de aceptación

| # | Tiene que cumplirse | Se comprueba con | Estado |
|---|---|---|---|
| 1 | Tests unitarios de tope y duplicados pasan | `cd backend && .venv/bin/pytest --no-cov tests/unit/test_social_service.py -q -k "cap or duplicate"` → `passed`, sin `failed` | ❌ |
| 2 | SQL de duplicados correcto en Postgres real | comando de "Flujo social con repositorio real" → `14 passed` | ❌ |
| 3 | Tope y duplicados cableados en crear y reintentar | `cd backend && grep -c "await self._reserve_user_upload(user_id)" src/services/social_service.py` → `2`; `grep -c "await self._ensure_not_duplicate(" src/services/social_service.py` → `2` | ❌ |
| 4 | Sin regresión | los cinco comandos de "Lo que NO cambia" → `0 failed`, `14 passed`, `24 passed`, vacío, `26 failed` base | ❌ |

## Tests

Obligatorios (seguridad y coste, §9).
- `test_social_service.py` (B1-B8): fixtures `service` y `provider`. Para B2-B7, `monkeypatch.setenv("PROVIDER_QUOTAS_ENABLED", "true")`, `monkeypatch.setattr(social_module.quota, "reserve_youtube_user_upload", fake)` (async, anota o lanza) y `monkeypatch.setattr(social_module.BillingService, "get_usage_summary", summary)` como en `test_scheduling_follows_the_plan_but_publishing_now_does_not`. `service.repo.find_duplicate_post = fake_find` en la instancia. Ningún test deja sin parchear `reserve_youtube_user_upload` con cuotas encendidas (llegaría al Redis de producción).
- `test_social_publishing.py` (B9): fixture `social_setup`; crea el post con `POST /social/posts` (cuotas apagadas por conftest), cambia `status`/`published_at` con `SocialRepository.update_post` y llama `SocialRepository.find_duplicate_post(db_session, ...)`. No enciende cuotas.

## FUERA de alcance

- Cuota global y diferido (017), cooldown de métricas (019), `src/quota.py`, `billing_service.py`, `social/youtube.py`, rutas (`_http_error` ya mapea en 017).
- Duplicados y topes para TikTok e Instagram; bypass de admin; frontend (el 409/429 se muestra con el texto de `detail` que ya pinta hoy).

## Supuestos

- **Sin bypass de admin** (decisión de Joshua, puede cambiarla en GATE 2): un admin sigue el tope de su plan; con plan Pro, 3 subidas al día.
- Un post `scheduled`, `queued` o `publishing` bloquea un duplicado aunque se haya creado hace más de 24 h (por ejemplo, uno diferido por cuota): sigue en curso. Los publicados cuentan 24 h desde `published_at`.
- Un post programado gasta el tope del día en que se crea, no del día en que sale.
- Duplicados solo se revisan con cuotas encendidas, para que `PROVIDER_QUOTAS_ENABLED=false` apague las protecciones de 015-019 juntas; los tests existentes que crean dos posts del mismo clip siguen pasando sin tocarlos.

## Preguntas que bloquean

ninguna

## Aclaraciones

ninguna
