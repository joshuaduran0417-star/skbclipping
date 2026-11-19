# 013 — Límite por usuario en endpoints que gastan dinero (núcleo + email + API keys)

Fecha: 18/11/2026 · Slice: A-3a1 · Estado: APROBADO (18/11/2026)

## Objetivo

Existe un limitador fixed-window por usuario en Redis con 8 grupos configurables; los 5 endpoints de email SES/Discord (el de verificación con grupo propio) y `POST /api-keys/` ya lo usan y, al pasar el límite, responden 429 con `Retry-After`.

## Contexto mínimo

Backend FastAPI 0.136.1 (`backend/`, venv `backend/.venv`), redis-py 5.3.1, arq 0.28.0. El pool Redis sale de `request.app.state.queue_adapter.get_pool()` (devuelve `ArqRedis`, subclase de `redis.asyncio.Redis`; `create_app` fija `app.state.queue_adapter` en `src/main.py:92`). Identidad: `src/auth_headers.py` — `hash_api_key` l.27, `extract_api_key` l.32, `get_signed_user_id` l.60 (lanza `HTTPException` si falta o falla la firma HMAC). Nunca leer `x-supoclip-user-id` sin verificar firma. El cableado de los grupos `ai`, `publish` y `tasks` (`editor.py`, `social.py`, `tasks.py`) es el spec 014 (A-3a2), no este. Sin commits.

## Cambios, archivo por archivo

### `backend/src/rate_limit.py` — CREAR
- `REDIS_TIMEOUT_SECONDS: float = 2.0` y `GROUPS: dict[str, tuple[str, int, bool]]` = grupo → (atributo de `Config` con el límite, ventana en segundos, fail_open): `"email"`→(`rate_limit_email_per_hour`, 3600, False); `"password_reset"`→(`rate_limit_password_reset_per_hour`, 3600, False); `"verification"`→(`rate_limit_verification_per_hour`, 3600, False); `"ai"`→(`rate_limit_ai_per_minute`, 60, False); `"publish"`→(`rate_limit_publish_per_minute`, 60, False); `"tasks"`→(`rate_limit_tasks_per_minute`, 60, True); `"api_keys"`→(`rate_limit_api_keys_per_hour`, 3600, False); `"footage"`→(`rate_limit_footage_per_minute`, 60, True).
- `def rate_limit_bucket(request: Request, config) -> str | None`: primero llama `get_signed_user_id(request, config)`; si devuelve → `"u:" + user_id` (aunque también venga `x-api-key`/`Authorization`). Si lanza `HTTPException` y `extract_api_key(request)` devuelve clave → `"k:" + hash_api_key(raw)[:16]`; si no hay ninguna → `None`. No consulta BD ni llama `bind_request_user`.
- `def limit_user(group: str) -> Callable[[Request], Awaitable[None]]`: si `group not in GROUPS` lanza `ValueError` al llamarse. Devuelve una dependencia `async (request: Request) -> None` con atributo `rate_limit_group = group`. En orden:
  1. `config = get_config()` (de `.config`); si `config.rate_limit_enabled` es falso → retorna sin tocar Redis.
  2. `bucket = rate_limit_bucket(request, config)`; si `None` → retorna sin tocar Redis (el handler devuelve su 401).
  3. Clave Redis `f"rl:{group}:{bucket}"`. Dentro de `asyncio.wait_for(..., REDIS_TIMEOUT_SECONDS)`: obtener el pool y, con `async with pool.pipeline(transaction=True) as pipe:`, encolar exactamente `pipe.incr(key)`, `pipe.expire(key, window, nx=True)`, `pipe.ttl(key)` y `await pipe.execute()` → `[count, _, ttl]`.
  4. Cualquier `Exception` en el paso 3 (incluye `TimeoutError` y `AttributeError` si la app no tiene `queue_adapter`): si `fail_open` → `logger.warning("Rate limiter unavailable for group %s; allowing request", group, exc_info=True)` y retorna; si no → `logger.exception("Rate limiter unavailable for group %s", group)` y `raise HTTPException(503, RATE_LIMIT_UNAVAILABLE_DETAIL)`.
  5. Si `count > limit` (límite = `getattr(config, attr)`) → `logger.warning("Rate limit exceeded: group=%s bucket=%s", group, bucket)` y `raise HTTPException(status_code=429, detail=RATE_LIMIT_DETAIL, headers={"Retry-After": str(max(1, ttl))})`.
- Elección MULTI/EXEC + `EXPIRE NX` en vez de Lua: es atómico (EXEC aplica los tres comandos juntos o ninguno, así la clave nace con TTL), `EXPIRE NX` además repara una clave que existiera sin TTL, y el fake en memoria del test ejecuta exactamente la misma lógica (un script Lua no correría en el fake).

### `backend/src/api/errors.py` — MODIFICAR
Añadir dos constantes junto a las existentes: `RATE_LIMIT_DETAIL: str = "Too many requests. Wait before trying again."` y `RATE_LIMIT_UNAVAILABLE_DETAIL: str = "This action is temporarily unavailable. Try again in a minute."`.

### `backend/src/config.py` — MODIFICAR
Tras `auth_signature_ttl_seconds` (l.183): `self.rate_limit_enabled = self._get_bool_env("RATE_LIMIT_ENABLED", True)` y ocho enteros `max(1, self._get_int_env(NOMBRE, default))`: `rate_limit_email_per_hour` (`RATE_LIMIT_EMAIL_PER_HOUR`, 5), `rate_limit_password_reset_per_hour` (`RATE_LIMIT_PASSWORD_RESET_PER_HOUR`, 10), `rate_limit_verification_per_hour` (`RATE_LIMIT_VERIFICATION_PER_HOUR`, 10), `rate_limit_ai_per_minute` (`RATE_LIMIT_AI_PER_MINUTE`, 20), `rate_limit_publish_per_minute` (`RATE_LIMIT_PUBLISH_PER_MINUTE`, 10), `rate_limit_tasks_per_minute` (`RATE_LIMIT_TASKS_PER_MINUTE`, 10), `rate_limit_api_keys_per_hour` (`RATE_LIMIT_API_KEYS_PER_HOUR`, 5), `rate_limit_footage_per_minute` (`RATE_LIMIT_FOOTAGE_PER_MINUTE`, 300).

### `backend/src/main.py` — MODIFICAR
`http_exception_handler` (l.146-156) hoy descarta `exc.headers`. Cambiar solo el argumento `headers=` del `JSONResponse` a la unión de `exc.headers` (o `{}` si es `None`) con `{TRACE_HEADER: trace_id}`; `TRACE_HEADER` gana si chocan. Log, `status_code` y `content` sin cambios.

### Cableado (4 archivos) — MODIFICAR
Importar `from ...rate_limit import limit_user` y añadir `dependencies=[Depends(limit_user("<grupo>"))]` como argumento del decorador; nada más en el cuerpo ni en la firma del handler. `feedback.py` además añade `Depends` al import de `fastapi`.

| Archivo:línea | Ruta | Grupo |
|---|---|---|
| `src/api/routes/billing.py:29` | `POST /billing/subscription-email` | `email` |
| `src/api/routes/account.py:35` | `POST /account/password-reset-email` | `password_reset` |
| `src/api/routes/account.py:72` | `POST /account/verification-email` | `verification` |
| `src/api/routes/account.py:112` | `POST /account/affiliate-email` | `email` |
| `src/api/routes/feedback.py:45` | `POST /feedback` | `email` |
| `src/api/routes/api_keys.py:40` | `POST /api-keys/` | `api_keys` |

### `backend/tests/conftest.py` — MODIFICAR
- Fixture `autouse=True` nuevo `_rate_limit_off(monkeypatch)` que hace `monkeypatch.setenv("RATE_LIMIT_ENABLED", "false")` (cubre los tests que montan `FastAPI()` sin `queue_adapter` o `create_app(config=Config())`).
- En el fixture `app` (l.89), añadir `config.rate_limit_enabled = False` junto a los demás atributos.

### `backend/tests/unit/test_rate_limit.py` — CREAR
Ver "Tests".

## Muestras reales

| Muestra | Fuente | Contenido (recortado, sin PII) |
|---|---|---|
| Primer hit | redis-py 5.3.1 `async with pool.pipeline(transaction=True)` + `incr`/`expire(key, 60, nx=True)`/`ttl` + `execute()` contra `redis:7-alpine` desechable (`docker run --rm -p 127.0.0.1:16399:6379 redis:7-alpine`) · 18/11/2026 | `pipe.incr` devuelve `Pipeline`; `execute()` → `[1, True, 60]` |
| Segundo hit | misma pipeline, segunda vez, `execute()` · 18/11/2026 | `[2, False, 60]` |
| Clave previa sin TTL | `await pool.set(k, 5)`; `await pool.ttl(k)`; misma pipeline · 18/11/2026 | `TTL` → `-1`; tras la pipeline → `[6, True, 60]` |
| Redis caído con pool ya creado | `create_pool(...)`, `docker stop` del contenedor, misma pipeline · 18/11/2026 | `redis.exceptions.ConnectionError` en `0.0` s |

## Valores fijados

| Valor | medido / supuesto | Evidencia o riesgo |
|---|---|---|
| Límites email 5/h, password_reset 10/h, verification 10/h, ai 20/min, publish 10/min, tasks 10/min, api_keys 5/h, footage 300/min (fallo abierto) | supuesto | Aprobados por Joshua (reset y verificación: tope antibombardeo por destinatario). Riesgo: reintentos de webhooks Stripe dan 429 en `subscription-email`; el frontend lo trata best-effort (`frontend/src/app/api/billing/webhook/route.ts:20`). Se ajustan por env |
| Redis de producción soporta `EXPIRE ... NX` (≥7.0) | medido | `docker exec supoclip-redis redis-server --version` → `v=7.4.12` |
| `TTL` sin expiración = `-1`, clave ausente = `-2` | medido | `await pool.ttl(k)` tras `SET` → `-1`; `await pool.ttl('rl:t:none')` → `-2` (muestra 3) |
| `REDIS_TIMEOUT_SECONDS = 2.0` | supuesto | Riesgo: Redis lento con fallo cerrado da 503 en email/api-keys |
| Prefijo de 16 hex del hash SHA-256 de la API key | supuesto | 64 bits; colisión entre claves reales despreciable |
| Hoy el handler pierde `exc.headers` | medido | `sed -n 146,156p src/main.py` → `headers={TRACE_HEADER: trace_id}` |
| Producción no acepta auth sin firma | medido | `grep -h '^ALLOW_UNSIGNED' .env backend/.env` → `ALLOW_UNSIGNED_BACKEND_AUTH=false` |

## Casos borde

| # | Caso | Se comprueba con |
|---|---|---|
| B1 | Si un usuario HMAC hace 5 POST al grupo `email` en la ventana, el 6º responde 429 con `detail == RATE_LIMIT_DETAIL` y `Retry-After` entero entre 1 y 3600 | `test_email_limit_returns_429_with_retry_after` |
| B2 | Si el usuario A agotó su cupo, el usuario B (HMAC) recibe 200 | `test_buckets_are_per_user` |
| B3 | Si la API key 1 agotó su cupo, la API key 2 recibe 200; las claves Redis empiezan por `rl:email:k:` y las HMAC por `rl:email:u:` | `test_api_key_and_signed_buckets_are_separate` |
| B4 | Si la petición trae firma HMAC válida y `x-api-key`, cuenta en `u:<user_id>`; con la misma firma y 6 API keys distintas, la 6ª da 429 | `test_signed_identity_takes_precedence` |
| B5 | Si no hay credencial o la firma es inválida, responde el handler (200 en la ruta de test) y Redis no se toca (pool que lanza) | `test_no_credentials_not_limited` |
| B6 | Si Redis lanza `ConnectionError` en el grupo `email`, responde 503 con `RATE_LIMIT_UNAVAILABLE_DETAIL` y un log ERROR con `exc_info` | `test_redis_down_fails_closed` |
| B7 | Si Redis lanza en el grupo `tasks`, responde 200 y hay un log WARNING | `test_redis_down_tasks_fails_open` |
| B8 | Si `execute()` duerme 1 s y luego devuelve `[1, True, 60]` con `REDIS_TIMEOUT_SECONDS` parcheado a `0.05`, el grupo `email` responde 503 en menos de 0.5 s (sin `wait_for` daría 200) | `test_redis_timeout_fails_closed` |
| B9 | Si `rate_limit_enabled` es `False`, 7 POST seguidos dan 200 y Redis no se toca | `test_flag_off_does_not_limit` |
| B10 | Si existía la clave sin TTL, tras una petición tiene TTL > 0; tras B1-B4 ninguna clave del fake queda sin TTL | `test_no_bucket_without_ttl` |
| B11 | Si `execute()` devuelve TTL `0` con cupo pasado, `Retry-After` es `"1"` | `test_retry_after_minimum_one` |
| B12 | Si se llama `limit_user("bogus")`, lanza `ValueError` | `test_unknown_group_raises` |
| B13 | Si `rate_limit_group` de cada ruta de la tabla de cableado no coincide, el test falla | `test_cost_routes_are_wired` |
| B14 | Si llega una petición limitada, el fake registra `pipeline(transaction=True)` y `expire(..., nx=True)` | `test_pipeline_is_transactional` |
| B15 | Si `GROUPS` o los defaults de `Config()` (sin env `RATE_LIMIT_*`) difieren de la tabla de este spec, el test falla | `test_groups_match_spec` |
| B16 | Si el usuario agotó `email` (6º → 429), `verification` le da 10 × 200 y el 11º 429; `password_reset` igual con 10 | `test_verification_has_own_bucket` |

## Lo que NO cambia

| Comportamiento que sigue igual | Se comprueba con |
|---|---|
| Rutas de email, API keys, 5xx genéricos, `x-trace-id` en errores, docs y salud | `cd backend && .venv/bin/pytest --no-cov tests/unit/test_subscription_email.py tests/unit/test_password_reset_email.py tests/unit/test_verification_email.py tests/unit/test_affiliate_email.py tests/unit/test_api_key_verification.py tests/unit/test_feedback_webhook_logging.py tests/unit/test_internal_errors.py tests/unit/test_api_docs_toggle.py tests/unit/test_worker_health.py -q` → `52 passed` |
| Resto de la suite: solo los 26 fallos base (caption_render_roundtrip 1, caption_width 3, clip_captions_no_space 1, editor_broll 9, editor_document 5, editor_reframe 2, editor_service 1, ffmpeg_filter_escaping 1, ffmpeg_sparse_inputs 1, overlap_framing 1, quality_editor_integration 1) | `cd backend && .venv/bin/pytest --no-cov tests/unit -q 2>&1 \| tail -1` → `26 failed, ...` en esos archivos |

## Criterios de aceptación

| # | Tiene que cumplirse | Se comprueba con | Estado |
|---|---|---|---|
| 1 | Tests nuevos pasan | `cd backend && .venv/bin/pytest --no-cov tests/unit/test_rate_limit.py -q` → `0 failed` | ❌ |
| 2 | Las 6 rutas están cableadas | `cd backend && grep -c 'Depends(limit_user(' src/api/routes/billing.py src/api/routes/account.py src/api/routes/feedback.py src/api/routes/api_keys.py` → `1`, `3`, `1`, `1` | ❌ |
| 3 | El handler conserva headers | `cd backend && grep -c 'exc.headers' src/main.py` → `1` | ❌ |
| 4 | Flag por env | `cd backend && RATE_LIMIT_ENABLED=false .venv/bin/python -c "from src.config import Config; print(Config().rate_limit_enabled)"` → `False` | ❌ |
| 5 | Sin regresión | los dos comandos de "Lo que NO cambia" → `52 passed` y `26 failed` en los mismos archivos | ❌ |

## Tests

Obligatorios (seguridad, §9). `tests/unit/test_rate_limit.py`, async (`asyncio_mode = "auto"`):
- Fake en memoria `FakeRedis`: `store: dict[str, list]` clave → `[count, ttl | None]`; `pipeline(transaction=None)` guarda el argumento en `fake.transactions` y la pipeline en `fake.pipelines`, y devuelve un objeto con `__aenter__/__aexit__`, `incr(key)`, `expire(key, seconds, nx=False)` (con `nx` solo fija si `ttl is None`), `ttl(key)` (`-2` ausente, `-1` sin TTL) que encolan y devuelven `self`, y `async execute()` que aplica en orden y devuelve la lista de resultados. Adaptador: `SimpleNamespace(get_pool=AsyncMock(return_value=fake))`; caído: `AsyncMock(side_effect=redis.exceptions.ConnectionError("down"))`.
- App: `Config()` con `backend_auth_secret="test-secret"`, `allow_unsigned_backend_auth=False`, `rate_limit_enabled=True`; `create_app(config=config, queue_adapter=adapter)`; una ruta de test por grupo de `rate_limit.GROUPS`: `app.add_api_route(f"/_rl/{group}", ..., methods=["POST"], dependencies=[Depends(limit_user(group))])`, devuelven `{"ok": True}`. Firma HMAC igual que `tests/conftest.py:119`. `set_config_override(None)` al terminar.
- `test_cost_routes_are_wired`: recorre `create_app(config=Config(), queue_adapter=SimpleNamespace()).routes` y exige para cada fila de la tabla de cableado (método + `route.path`) una dependencia con `rate_limit_group` igual al grupo. `test_groups_match_spec` compara `GROUPS` con un dict literal de los 8 grupos (atributo, ventana, fail_open) y los defaults 5/10/10/20/10/10/5/300 tras `monkeypatch.delenv` de cada `RATE_LIMIT_*`. Más B1-B16.

## FUERA de alcance

- Cablear `editor.py`, `social.py` y `tasks.py` (grupos `ai`, `publish`, `tasks`): spec 014 / A-3a2.
- Límites por IP en backend, `CF-Connecting-IP` (A-3b); endpoints públicos y `/health` (A-3c); Cloudflare. Frontend (better-auth): spec `013b-auth-email-rate-limit-frontend.md`.
- Cambiar cómo autentican los handlers o `src/auth_headers.py`. Tocar `.env`.

## Supuestos

- Cuenta toda petición con credencial válida, aunque el handler luego responda 4xx (incluido body inválido): fixed-window estándar.
- Con firma HMAC válida manda `u:` aunque haya API key, así rotar claves no abre buckets nuevos. Si un handler que acepta API key (014) recibe HMAC de A y key de B, cobra a A y actúa como B; solo el frontend firma y no reenvía `authorization`/`x-api-key` (`frontend/src/server/backend-api.ts`). Claves basura sin HMAC: A-3b (IP).
- Con el handler arreglado, los 409 de `tasks.py:758` y `:1678` empiezan a enviar el `Retry-After: 1` que ya declaraban. Es el comportamiento que el código pretendía.
- El fixture autouse por env (además de `rate_limit_enabled=False` en `app`) es necesario: 13 archivos de `tests/unit` montan `FastAPI()` sin `queue_adapter` y leen `Config()` desde env.

## Preguntas que bloquean

ninguna

## Aclaraciones

- Revisión ronda 1 (18/11/2026): MEDIO DoS dirigido, la verificación compartía bucket `email` → grupo propio `verification` 10/h (`RATE_LIMIT_VERIFICATION_PER_HOUR`), `password_reset` 3/h → 10/h, `email` sigue 5/h; `account.py:72` pasa a `verification`.
- Revisión ronda 1 (18/11/2026): MEDIO por IP en better-auth y 429 silencioso en `sendVerificationEmail` → partido a `docs/specs/013b-auth-email-rate-limit-frontend.md` (2 archivos frontend; este spec ya rozaba 150 líneas y 10 archivos).
- Revisión ronda 1 (18/11/2026): BAJO prioridad de identidad, API key ganaba a la firma → HMAC válida gana (`u:`), `k:` solo sin HMAC válida; B4 reescrito.
- Revisión ronda 1 (18/11/2026): tests del verifier → B8 ahora falla sin `wait_for`; B14 (`transaction=True`, `nx=True`), B15 (`GROUPS` vs spec) y B16 (bucket de verificación y reset) nuevos.
- Pregunta del spec 014 (18/11/2026): `broll/footage` compartiendo `ai` (20/min) rompería la vista previa del editor (un `<video>` y peticiones Range por B-roll) → Joshua: grupo propio `footage`, 300/min, fallo abierto (sirve principalmente desde la caché; Pexels solo en caché fallida) → `GROUPS` y `Config` con 8 grupos; B15 lo cubre.
