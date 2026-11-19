# 015 — Cuotas globales de proveedores: módulo `quota.py`

Fecha: 18/11/2026 · Slice: S1 (de S1 a S4, specs 015 a 019) · Estado: APROBADO (GATE 2, 19/11/2026)

## Objetivo

Existe `backend/src/quota.py`: contadores globales en Redis que reservan N unidades de forma atómica solo si ninguna ventana pasa su límite (Pexels hora/mes, YouTube día en hora del Pacífico, sub-techos por llamador, tope diario por usuario), con bloqueo hasta reset, cooldown `SET NX` y fallo cerrado; en este slice nadie lo llama todavía.

## Contexto mínimo

Backend FastAPI + ARQ, venv `backend/.venv`, redis-py 5.3.1 (`ArqRedis` hereda de `redis.asyncio.Redis`: tiene `eval`, `set`, `ttl`). `JobQueue.get_pool()` (`src/workers/job_queue.py:33`, classmethod) da el pool en API y workers sin `Request`. `src/rate_limit.py` (límite por usuario, specs 013/014) NO se toca ni se mezcla con esto. Los specs 016 (Pexels), 017 (YouTube global), 018 (YouTube por usuario y duplicados) y 019 (cooldown de métricas) usan este módulo. Producción lee este árbol en vivo: prohibido `git stash`/`git checkout`. Sin commits.

## Cambios, archivo por archivo

### `backend/src/quota.py` — CREAR
- Constantes: `REDIS_TIMEOUT_SECONDS: float = 2.0`, `WINDOW_TTL_MARGIN_SECONDS = 60`, `PACIFIC = ZoneInfo("America/Los_Angeles")`, `PEXELS_REQUEST_UNITS = 1`, `YOUTUBE_UPLOAD_UNITS = 1600`, `YOUTUBE_METRICS_UNITS = 1`, `PEXELS_PAUSE_MAX_SECONDS = 3600`, `PEXELS_BLOCK_KEY = "quota:pexels:paused"`, `NO_BLOCK_KEY = "quota:none"`.
- `class QuotaExhausted(Exception)`: `__init__(self, retry_after: int, window: str)`; guarda `self.retry_after = max(1, int(retry_after))` y `self.window`. `class QuotaUnavailable(Exception)`: Redis falló o tardó más de 2 s.
- `@dataclass(frozen=True) class Window`: `name: str`, `key: str`, `limit: int`, `ttl: int` (segundos).
- `RESERVE_SCRIPT` (Lua, un solo `EVAL`). `KEYS[1]` = clave de bloqueo, `KEYS[2..n+1]` = ventanas; `ARGV[1]` = unidades, `ARGV[2..n+1]` = límites, `ARGV[n+2..2n+1]` = TTLs. Pasos: (1) si `TTL KEYS[1]` ≠ -2 devuelve `{0, 0, ese_ttl}`; (2) para i = 1..n, si `GET` (0 si no existe) + unidades > límite_i devuelve `{0, i, TTL de la ventana i}` sin escribir nada; (3) `INCRBY` cada ventana y, si su `TTL` < 0, `EXPIRE` con su TTL; devuelve `{1, 0, 0}`.
- `def enabled() -> bool`: `bool(getattr(get_config(), "provider_quotas_enabled", False))` (`get_config` de `.config`).
- `def pacific_day(now: datetime | None = None) -> str` (`YYYY-MM-DD` en `PACIFIC`) y `def seconds_until_pacific_midnight(now: datetime | None = None) -> int` (segundos hasta la próxima 00:00 local, redondeo hacia arriba, mínimo 1, correcto en días de 23 h y 25 h). `now` por defecto `datetime.now(timezone.utc)`; un `now` sin zona se trata como UTC.
- `def pexels_windows(interactive: bool, now=None) -> list[Window]`, en este orden: `Window("pexels_hour", f"quota:pexels:h:{UTC %Y%m%d%H}", config.pexels_quota_per_hour, segundos_hasta_la_próxima_hora_UTC + 60)`; solo si `interactive`, `Window("pexels_hour_interactive", "quota:pexels:hi:" + mismo sufijo, config.pexels_quota_interactive_per_hour, mismo ttl)`; `Window("pexels_month", f"quota:pexels:m:{UTC %Y%m}", config.pexels_quota_per_month, segundos_hasta_el_día_1_del_mes_siguiente_UTC + 60)`.
- `def youtube_windows(kind: str, now=None) -> list[Window]`: `kind` fuera de `{"upload", "metrics_cron", "metrics_manual"}` → `ValueError`. Primero `Window("youtube_day", f"quota:youtube:d:{pacific_day}", config.youtube_quota_units_per_day, seconds_until_pacific_midnight + 60)`; `metrics_cron` añade `("youtube_metrics_cron", "quota:youtube:dc:{día}", config.youtube_quota_cron_metrics_units_per_day)`, `metrics_manual` añade `("youtube_metrics_manual", "quota:youtube:dm:{día}", config.youtube_quota_manual_metrics_units_per_day)`, mismo ttl. `def youtube_block_key(now=None) -> str` → `f"quota:youtube:blocked:{pacific_day}"`.
- `async def reserve(units: int, windows: Sequence[Window], *, block_key: str | None = None, pool_factory: Callable[[], Awaitable[Any]] | None = None) -> None`:
  1. Si `not enabled()` → retorna sin llamar `pool_factory`.
  2. `units < 1` o `windows` vacío → `ValueError`.
  3. Dentro de `asyncio.wait_for(..., REDIS_TIMEOUT_SECONDS)`: `pool = await (pool_factory or JobQueue.get_pool)()` y `await pool.eval(RESERVE_SCRIPT, n + 1, block_key or NO_BLOCK_KEY, *claves, units, *límites, *ttls)`.
  4. Cualquier `Exception` en 3 → `logger.warning("Provider quota store unavailable (%s)", type(exc).__name__)` y `raise QuotaUnavailable() from None`.
  5. `[ok, i, ttl] = [int(x) for x in resultado]`. `ok == 1` → retorna. `i == 0` → `QuotaExhausted(ttl if ttl > 0 else 3600, "blocked")`. `i ≥ 1` → `QuotaExhausted(ttl if ttl > 0 else windows[i-1].ttl, windows[i-1].name)`. Antes de lanzar, `logger.warning("Provider quota exhausted: %s", nombre)`.
- `async def block(block_key: str, seconds: int, *, pool_factory=None) -> None`: deshabilitado → retorna. `SET block_key "1" EX max(1, int(seconds))` dentro de `wait_for`; cualquier `Exception` → `logger.warning(...)` y se traga (nunca lanza).
- `async def claim_cooldown(key: str, seconds: int, *, pool_factory=None) -> int | None`: deshabilitado → `None`. Dentro de `wait_for`: `SET key "1" NX EX seconds`; si devuelve verdadero → `None`; si no → `TTL key` y devuelve `min(seconds, max(1, ttl))`. `Exception` → `QuotaUnavailable` (fallo cerrado).
- Ayudantes (todos aceptan `pool_factory=None` y lo reenvían):
  - `reserve_pexels(*, interactive: bool)` → `reserve(PEXELS_REQUEST_UNITS, pexels_windows(interactive), block_key=PEXELS_BLOCK_KEY)`.
  - `pause_pexels(until_epoch: float)` → `block(PEXELS_BLOCK_KEY, min(PEXELS_PAUSE_MAX_SECONDS, max(1, ceil(until_epoch - time.time()))))`.
  - `reserve_youtube(kind: str)` → unidades `YOUTUBE_UPLOAD_UNITS` si `kind == "upload"`, si no `YOUTUBE_METRICS_UNITS`; `youtube_windows(kind)`; `block_key=youtube_block_key()`.
  - `block_youtube_until_reset()` → `block(youtube_block_key(), seconds_until_pacific_midnight())`.
  - `reserve_youtube_user_upload(user_id: str, daily_cap: int)` → `reserve(1, [Window("youtube_user_uploads", f"quota:youtube:u:{user_id}:{pacific_day()}", max(1, daily_cap), seconds_until_pacific_midnight() + 60)])`, sin bloqueo.
- Los límites se leen con `getattr(config, nombre, default)` usando los defaults de `config.py`.

### `backend/src/config.py` — MODIFICAR
Tras `rate_limit_metrics_per_hour` (l.214-216): `self.provider_quotas_enabled = self._get_bool_env("PROVIDER_QUOTAS_ENABLED", True)` y nueve enteros `max(1, self._get_int_env(NOMBRE, default))`: `pexels_quota_per_hour` (`PEXELS_QUOTA_PER_HOUR`, 160), `pexels_quota_interactive_per_hour` (`PEXELS_QUOTA_INTERACTIVE_PER_HOUR`, 120), `pexels_quota_per_month` (`PEXELS_QUOTA_PER_MONTH`, 16000), `youtube_quota_units_per_day` (`YOUTUBE_QUOTA_UNITS_PER_DAY`, 8500), `youtube_quota_cron_metrics_units_per_day` (`YOUTUBE_QUOTA_CRON_METRICS_UNITS_PER_DAY`, 1000), `youtube_quota_manual_metrics_units_per_day` (`YOUTUBE_QUOTA_MANUAL_METRICS_UNITS_PER_DAY`, 500), `youtube_uploads_per_user_per_day_pro` (`YOUTUBE_UPLOADS_PER_USER_PER_DAY_PRO`, 3), `youtube_uploads_per_user_per_day_creator` (`YOUTUBE_UPLOADS_PER_USER_PER_DAY_CREATOR`, 6), `youtube_uploads_per_user_per_day_other` (`YOUTUBE_UPLOADS_PER_USER_PER_DAY_OTHER`, 1).

### `.env.example` (tras l.485) y `backend/.env.example` (tras l.113) — MODIFICAR
Línea en blanco, comentario `# Provider quotas (global, shared by every user)` y las 10 variables con su default (`PROVIDER_QUOTAS_ENABLED=true` y las nueve de arriba). Sin secretos.

### `backend/tests/conftest.py` — MODIFICAR
Junto a `_rate_limit_off` (l.89-91): fixture `autouse=True` `_provider_quotas_off(monkeypatch)` que hace `monkeypatch.setenv("PROVIDER_QUOTAS_ENABLED", "false")`. Motivo: el pool de `FakeQueueAdapter` solo tiene `ping`; sin esto los specs 016-019 fallarían cerrado en tests existentes. Los tests de cuotas lo encienden con `monkeypatch.setenv(..., "true")`.

### `backend/tests/unit/test_quota.py` — CREAR
Ver "Tests".

## Muestras reales

| Muestra | Fuente | Contenido (recortado, sin PII) |
|---|---|---|
| Reserva aceptada | script Lua de los pasos (1)-(3) con `pool.eval` (redis-py 5.3.1) contra `docker run --rm -p 127.0.0.1:16399:6379 redis:7-alpine` · 18/11/2026 | `[1, 0, 0]` |
| Rechazo por sub-techo (total 3, sub 2, tercera reserva) | `probe_quota.py` (mismo Redis desechable) · 18/11/2026 | `[0, 2, 50]`; después `GET` → `b'2' b'2'`, `TTL` → `100` y `50` (el rechazo no escribe) |
| Ventana inexistente con unidades > límite | `probe_quota.py` (mismo Redis desechable) · 18/11/2026 | `[0, 1, -2]` |
| Bloqueo activo | `await r.set("q:block", 1, ex=30)` y reserva · 18/11/2026 | `True`; reserva → `[0, 0, 30]` |
| `SET NX EX` dos veces y `TTL` | `r.set("cd:p1", 1, nx=True, ex=900)` ×2, `r.ttl` · 18/11/2026 | `True`, luego `None`; `TTL` → `900`; clave ausente → `-2` |
| Zona horaria en el contenedor | `docker exec supoclip-worker python -c "...datetime.now(ZoneInfo('America/Los_Angeles'))..."` · 18/11/2026 | `2026-11-18T16:20:05.994994-08:00` |

## Valores fijados

| Valor | medido / supuesto | Evidencia o riesgo |
|---|---|---|
| Pexels 160/h global, 120/h interactivo, 16.000/mes | supuesto | Decisión de Joshua (GATE 1, 18/11/2026): 80 % de 200/h y 20.000/mes. Ventana fija por hora UTC, riesgo aceptado por Joshua (ver Aclaraciones): hasta ~320 llamadas en pocos minutos alrededor del cambio de hora |
| YouTube 8.500 unidades/día, métricas cron 1.000, manual 500 | supuesto | Decisión de Joshua sobre 10.000/día por proyecto |
| `videos.insert` = 1.600 unidades, `videos.list` = 1 | supuesto | Tabla de cuotas de Google. Si `insert` costara menos, se reserva de más (lado seguro) |
| El día de YouTube cambia a las 00:00 `America/Los_Angeles` | supuesto | Documentación de Google; si fuera otra hora, el contador se reinicia desfasado hasta 24 h |
| `zoneinfo` resuelve `America/Los_Angeles` en los contenedores | medido | `docker exec supoclip-backend python -c "from zoneinfo import ZoneInfo; print(ZoneInfo('America/Los_Angeles'))"` → `America/Los_Angeles` |
| Día PT de 25 h el 01/11/2026 y de 23 h el 08/03/2026 | medido | `.venv/bin/python -I -c` con `zoneinfo` → `2026-11-01T07:00Z` da `90000.0`; `2026-03-08T08:00Z` da `82800.0` |
| Timeout de Redis 2,0 s | medido | `grep -n REDIS_TIMEOUT_SECONDS src/rate_limit.py` → `17:REDIS_TIMEOUT_SECONDS: float = 2.0` |
| Margen de TTL 60 s y tope de pausa Pexels 3.600 s | supuesto | Si `X-Ratelimit-Reset` fuera el reset mensual, sin tope la pausa global duraría semanas |
| Tope por usuario: Pro 3, Creator (`scale`) 6, resto 1 subidas/día PT | supuesto | Decisión de Joshua; se aplica en el spec 018 |

## Casos borde

| # | Caso | Se comprueba con |
|---|---|---|
| B1 | Si hay dos ventanas (límite 3 y 2) y se reserva 1 unidad tres veces, la tercera lanza `QuotaExhausted` con `window` = nombre de la segunda y los contadores quedan en 2 y 2 | `test_reserve_refuses_without_writing` (Redis real) |
| B2 | Si 50 reservas concurrentes (`asyncio.gather`) compiten por un límite de 20, pasan exactamente 20 | `test_concurrent_reserve_is_atomic` (Redis real) |
| B3 | Si las unidades superan el límite (1.600 contra 1.500), lanza `QuotaExhausted` y la clave no se crea | `test_units_over_limit` (Redis real) |
| B4 | Si la clave de bloqueo existe con TTL 30, lanza `QuotaExhausted(retry_after=30, window="blocked")` sin escribir | `test_block_key_refuses` (Redis real) y `test_canned_results` |
| B5 | Si `eval` devuelve `[0, 1, -2]`, `retry_after` es el `ttl` de la primera ventana | `test_canned_results` |
| B6 | Si `pool_factory` lanza `ConnectionError` o `eval` tarda más de 2 s, `reserve` y `claim_cooldown` lanzan `QuotaUnavailable` y `block` no lanza | `test_redis_errors_fail_closed` |
| B7 | Si `PROVIDER_QUOTAS_ENABLED=false` o la config no tiene el atributo, `reserve`, `block` y `claim_cooldown` no llaman `pool_factory` | `test_disabled_never_touches_redis` |
| B8 | Si `now` = `2026-11-18T07:59:59Z`, el día es `2026-11-17` y faltan `1` s; con `08:00:00Z` es `2026-11-18` y faltan `86400`; con `2026-11-01T07:00:00Z` faltan `90000` | `test_pacific_window` |
| B9 | Si `claim_cooldown` corre dos veces sobre la misma clave, la primera devuelve `None` y la segunda el TTL; con TTL 5000 y `seconds=900` devuelve `900` | `test_claim_cooldown` |
| B10 | Si `kind` es `"bogus"` o `units` es 0, lanza `ValueError` | `test_invalid_arguments` |
| B11 | Si `pause_pexels` recibe `time.time() + 99999`, bloquea 3600 s; con un instante pasado, 1 s | `test_pause_pexels_is_capped` |

## Lo que NO cambia

| Comportamiento que sigue igual | Se comprueba con |
|---|---|
| Límite por usuario de 013/014 | `cd backend && .venv/bin/pytest --no-cov tests/unit/test_rate_limit.py -q` → `24 passed`; `git diff --stat src/rate_limit.py` → vacío |
| B-roll, redes y proveedores (nadie llama `quota` aún) | `cd backend && .venv/bin/pytest --no-cov tests/unit/test_broll.py tests/unit/test_social_service.py tests/unit/test_social_providers.py -q` → `157 passed` |
| Resto de la suite: solo los 26 fallos base (caption_render_roundtrip 1, caption_width 3, clip_captions_no_space 1, editor_broll 9, editor_document 5, editor_reframe 2, editor_service 1, ffmpeg_filter_escaping 1, ffmpeg_sparse_inputs 1, overlap_framing 1, quality_editor_integration 1; ffmpeg sin libass) | `cd backend && .venv/bin/pytest --no-cov tests/unit -q 2>&1 \| tail -1` → `26 failed, ...`, mismos archivos y nombres que antes |

## Criterios de aceptación

| # | Tiene que cumplirse | Se comprueba con | Estado |
|---|---|---|---|
| 1 | Tests de cuotas sin Redis pasan; los de Redis real se saltan | `cd backend && .venv/bin/pytest --no-cov tests/unit/test_quota.py -q` → `passed` y `skipped`, sin `failed` | ❌ |
| 2 | El script Lua cumple B1-B4 contra Redis real | `docker run -d --rm --name quota-test-redis -p 127.0.0.1:16399:6379 redis:7-alpine && sleep 1 && cd backend && QUOTA_TEST_REDIS_URL=redis://127.0.0.1:16399/0 .venv/bin/pytest --no-cov tests/unit/test_quota.py -q; docker stop quota-test-redis` → solo `N passed` (sin `skipped` ni `failed`) | ❌ |
| 3 | Defaults de configuración | `cd backend && .venv/bin/python -c "from src.config import Config as C; c=C(); print(c.provider_quotas_enabled, c.pexels_quota_per_hour, c.pexels_quota_interactive_per_hour, c.pexels_quota_per_month, c.youtube_quota_units_per_day, c.youtube_quota_cron_metrics_units_per_day, c.youtube_quota_manual_metrics_units_per_day, c.youtube_uploads_per_user_per_day_pro, c.youtube_uploads_per_user_per_day_creator, c.youtube_uploads_per_user_per_day_other)"` → `True 160 120 16000 8500 1000 500 3 6 1` | ❌ |
| 4 | Variables documentadas (R5) | `grep -cE '^(PROVIDER_QUOTAS_ENABLED\|PEXELS_QUOTA_\|YOUTUBE_QUOTA_\|YOUTUBE_UPLOADS_PER_USER_)' .env.example backend/.env.example` → `.env.example:10` y `backend/.env.example:10` | ❌ |
| 5 | Nadie importa `quota` todavía | `cd backend && grep -rnE "import quota\|from \.+quota import" src` → vacío | ❌ |
| 6 | Sin regresión | los tres comandos de "Lo que NO cambia" → `24 passed` y diff vacío, `157 passed`, `26 failed` en los mismos archivos | ❌ |

## Tests

Obligatorios (seguridad y cuotas de dinero, §9). `test_quota.py`:
- Sin Redis: fake con `eval`/`set`/`ttl` asíncronos que devuelven respuestas enlatadas copiadas de "Muestras reales" (B4 enlatado, B5, B6 con `AsyncMock(side_effect=ConnectionError())` y con un `eval` que hace `await asyncio.sleep(3)`, B7, B9, B11 con `monkeypatch` de `quota.block`). B8 y B10 son funciones puras. Cada test que necesita cuotas encendidas hace `monkeypatch.setenv("PROVIDER_QUOTAS_ENABLED", "true")`.
- Redis real (B1-B4): `pytest.mark.skipif(not os.getenv("QUOTA_TEST_REDIS_URL"))`; cliente `redis.asyncio.Redis.from_url(url)` entregado con `pool_factory`; claves `f"quota-test:{uuid4().hex}:..."` construidas con `Window` a mano. Prohibido `FLUSHDB`/`FLUSHALL`.
- Fixture `autouse=True` del archivo: `monkeypatch.setattr(quota.JobQueue, "get_pool", AsyncMock(side_effect=AssertionError("no real Redis")))`. En esta máquina `127.0.0.1:6379` es el Redis de producción: ningún test de 015-019 puede llegar a `JobQueue.get_pool`.

## FUERA de alcance

- Llamar `quota` desde `broll.py`, `editor.py`, `social_service.py` o `social.py` (specs 016-019).
- `src/rate_limit.py`, `src/api/errors.py`, `src/main.py`, frontend, `.env`.
- TikTok, Instagram, `youtube_utils.py` (preflight con API key), descargas CDN de Pexels, caché Redis de búsquedas, límites por IP.

## Supuestos

- El trabajo aprobado como S1-S4 se partió en 015 (S1), 016 (S2), 017 y 018 (S3 en dos) y 019 (S4) porque un solo spec pasaba el tope de 150 líneas del lint.
- `PROVIDER_QUOTAS_ENABLED` imita a `RATE_LIMIT_ENABLED`: default `true`, existe para tests y self-host. Con `false` se apagan las protecciones de 015-019.
- Lua en vez de `MULTI/EXEC`: la reserva tiene que leer antes de escribir en varias claves a la vez; el Lua real se prueba contra Redis desechable (criterio 2) y el lado Python con respuestas enlatadas reales.

## Preguntas que bloquean

ninguna

## Aclaraciones de Joshua

- P1 (ventana horaria de Pexels) → Joshua, 18/11/2026: **opción A**. Ventana fija por hora UTC con techo 160/h (120/h interactivo); si Pexels responde 429, la pausa global en Redis del spec 016 frena a todos los contenedores. Riesgo **aceptado**: alrededor del cambio de hora se pueden gastar ~320 llamadas en pocos minutos frente al límite de 200/h de Pexels. Cambio en el spec: se quitó la pregunta y la fila de "Valores fijados" registra el riesgo aceptado; `pexels_windows` no cambia.
