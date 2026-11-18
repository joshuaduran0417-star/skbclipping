# 010 — Docs de la API apagables y `?next=` sin salida del sitio

Fecha: 18/11/2026 · Slice: A-2a · Estado: APROBADO (18/11/2026)

## Objetivo

Con `ENABLE_API_DOCS=false` el backend responde 404 en `/docs`, `/redoc` y `/openapi.json` y `/` no anuncia `docs`; y `postAuthPath` nunca devuelve una ruta que el navegador resuelva fuera del sitio.

## Contexto mínimo

- Backend FastAPI: `create_app(config=...)` en `backend/src/main.py` construye la app; la config vive en `Config.__init__` (`backend/src/config.py`), que ya tiene `_get_bool_env(name, default)`.
- `SELF_HOST` controla monetización: NO se toca ni se reutiliza. No existe `ENVIRONMENT`/`APP_ENV`.
- Self-host documenta `/docs` (`README.md:94`, `docs/setup.md:119`), por eso el default es `true`. El `.env` real NO se edita en este slice.
- Frontend: `postAuthPath` (`frontend/src/lib/auth-redirect.ts`) lo consumen `components/auth/sign-in.tsx:54` (`router.push`) y `sign-up.tsx:49` (`window.location.href`); ninguno cambia.
- `pnpm` no está en PATH: usar `./node_modules/.bin/*` desde `frontend/`.

## Cambios, archivo por archivo

### `backend/src/config.py` — MODIFICAR
En `Config.__init__` añadir `self.enable_api_docs = self._get_bool_env("ENABLE_API_DOCS", True)` (tipo `bool`). Sin otros cambios.

### `backend/src/main.py` — MODIFICAR
- En `FastAPI(...)` (l.82) pasar `docs_url="/docs"`, `redoc_url="/redoc"`, `openapi_url="/openapi.json"` cuando `runtime_config.enable_api_docs` es `True`, y `None` en los tres cuando es `False`.
- `read_root` (l.210): si `runtime_config.enable_api_docs` es `False`, devolver el mismo dict sin la clave `"docs"`; si es `True`, el dict idéntico al actual.

### `backend/tests/unit/test_api_docs_toggle.py` — CREAR
Mismo patrón que `tests/unit/test_worker_health.py`: `adapter = SimpleNamespace(get_pool=AsyncMock())`, `create_app(config=Config(), queue_adapter=adapter)`, `httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test")`. El `Config()` se crea DESPUÉS de fijar el entorno con `monkeypatch`:
- `test_docs_disabled`: `monkeypatch.setenv("ENABLE_API_DOCS", "false")`; `/docs`, `/redoc`, `/openapi.json` → 404; `GET /` → 200 y `"docs" not in response.json()`.
- `test_docs_enabled_by_default`: `monkeypatch.delenv("ENABLE_API_DOCS", raising=False)`; los tres → 200; `GET /` → `response.json()["docs"] == "/docs"`.

### `docker-compose.yml` — MODIFICAR
Solo en el servicio `backend`, tras `- SELF_HOST=${SELF_HOST:-true}` (l.236) añadir `- ENABLE_API_DOCS=${ENABLE_API_DOCS:-true}`. El servicio `worker` (l.427) no sirve HTTP: no se toca.

### `.env.example` y `backend/.env.example` — MODIFICAR
Tras la línea `SELF_HOST=true` (raíz l.268, backend l.65) añadir exactamente:
```
# Interactive API docs (/docs, /redoc, /openapi.json). Set false on public deployments.
ENABLE_API_DOCS=true
```

### `HANDOFF.md` y `docs/live-deployment-runbook.md` — MODIFICAR
- `HANDOFF.md:688`: reemplazar `curl -fsS https://api.skbclipping.com/openapi.json` por nada (borrar la línea); el bloque conserva `/health` (l.687) y el `401` de `/live/sessions` (l.689-690).
- Runbook l.40-43: el párrafo es histórico, no se reescribe; añadir al final del párrafo la frase: "Desde el spec 010 `openapi.json` puede estar apagado (`ENABLE_API_DOCS=false`), así que la verificación usa `/health` y el código de `/live/sessions`."
- Runbook l.205-213 (sección 6, desde "En una terminal con conexión" hasta "...y rutas Live."): sustituir por la frase "En una terminal con conexión a Internet (puede ser la local), verifica que la API responde:", un bloque `sh` con `curl -fsS https://api.supoclip.com/health` y la frase "Debe imprimir `{"status":"healthy"}`.". La l.214 ("Luego comprueba el código...") y el check del 401 quedan igual.
- Runbook l.255: en la celda "Qué revisar" cambiar `` `openapi.json`, `` por `` `/health`, ``.

### `frontend/src/lib/auth-redirect.ts` — MODIFICAR
`postAuthPath(search: string): string` (firma igual). Reglas en este orden; la primera que aplica decide:
1. `next = new URLSearchParams(search).get("next")`; si es `null` o `""` → `"/create"`.
2. Si `next` no empieza por `"/"` → `"/create"`.
3. Si `next` matchea `/[\u0000-\u001F\u007F\\]/` (control o `\`) → `"/create"`.
4. `url = new URL(next, "http://x.invalid")` (si lanza → `"/create"`); si `url.origin !== "http://x.invalid"` → `"/create"`.
5. `out = url.pathname + url.search + url.hash`. Si `out` empieza por `"//"` → `"/create"` (el parser normaliza `/..//evil` a `//evil`, que el navegador trata como URL de otro host). Si no, devolver `out`.
Las comprobaciones actuales `startsWith("//")` y `startsWith("/\\")` se eliminan (las cubren 3 y 4). Actualizar el JSDoc: "Parsed against a dummy origin; anything that resolves off-site, or contains control characters or backslashes, falls back to /create." `signInPath` no cambia.

### `frontend/src/lib/auth-redirect.test.ts` — MODIFICAR
No tocar casos existentes. Añadir un `it.each` de rechazo construyendo `search` con `` `?${new URLSearchParams({ next })}` `` para `"/\t/evil.example"`, `"/\n/evil.example"`, `"/\r/evil.example"`, `"/\t/\t/evil"`, `"/a\\b"` → `"/create"`. Casos aceptados: `"/ /evil"` → `"/%20/evil"`; `"/%2F/evil"` → `"/%2F/evil"`; `"/settings/creator-program"` → igual. Round-trip con `signInPath("/tasks/abc/edit?clip=1#x")` → `"/tasks/abc/edit?clip=1#x"`.

## Muestras reales

| Muestra | Fuente | Contenido (recortado, sin PII) |
|---|---|---|
| `?next=` decodificado | `node -e 'new URLSearchParams("?next=/%09/evil.example").get("next")'` · 18/11/2026 | `"/\t/evil.example"` |
| Resolución actual del bug | `node -e 'new URL("/\t/evil.example","https://skbclipping.com").href'` · 18/11/2026 | `https://evil.example/` |
| Resoluciones con base `http://x.invalid` | `node -e` (Node v24.22.2) · 18/11/2026 | `"/\n/evil.example"`→origin `http://evil.example`; `"/ /evil"`→`/%20/evil`; `"/%2F/evil"`→`/%2F/evil`; `"/tasks/abc/edit?clip=1#x"`→igual |
| Respuesta de `/` hoy | `create_app` + `httpx.ASGITransport`, `GET /` · 18/11/2026 | `{"name":"SKUBI CLIPPING API","version":"0.2.0","status":"running","docs":"/docs","architecture":"job queue"}` |

## Valores fijados

| Valor | medido / supuesto | Evidencia o riesgo |
|---|---|---|
| Hoy `/docs`, `/redoc`, `/openapi.json` → 200; `/live/sessions` → 401 | medido | probe `create_app(config=Config())` → `200 200 200`, `401` |
| FastAPI 0.136.1 con los tres `None` → 404 también en `/docs/oauth2-redirect` | medido | `TestClient(FastAPI(docs_url=None,redoc_url=None,openapi_url=None))` → `404` x4 |
| Valor inválido de `ENABLE_API_DOCS` (p. ej. `flase`) cae al default `true` | medido | `_get_bool_env` (config.py:402) devuelve `default` si no reconoce; riesgo: un typo deja docs públicos |

## Casos borde

| # | Caso | Se comprueba con |
|---|---|---|
| B1 | Si `next` es `/\t/evil.example` (o `\n`, `\r`), devuelve `/create` | `./node_modules/.bin/vitest run src/lib/auth-redirect.test.ts` |
| B2 | Si `next` contiene `\`, devuelve `/create` | `cd frontend && ./node_modules/.bin/vitest run src/lib/auth-redirect.test.ts` |
| B3 | Si `next` es `/ /evil`, devuelve `/%20/evil` (mismo sitio) | `cd frontend && ./node_modules/.bin/vitest run src/lib/auth-redirect.test.ts` |
| B4 | Si `ENABLE_API_DOCS` no está definido, docs → 200 | `cd backend && .venv/bin/pytest --no-cov tests/unit/test_api_docs_toggle.py -q` |
| B5 | Si `ENABLE_API_DOCS=false`, `/` → 200 sin clave `docs` | `cd backend && .venv/bin/pytest --no-cov tests/unit/test_api_docs_toggle.py -q` |
| B6 | Si `next` tiene segmentos de punto antes de `//` (`/..//evil.example`, `/.//evil.example`, `/%2e%2e//evil.example`, `/x/..//evil.example`), devuelve `/create` | `cd frontend && ./node_modules/.bin/vitest run src/lib/auth-redirect.test.ts` |

## Lo que NO cambia

| Comportamiento que sigue igual | Se comprueba con |
|---|---|
| Casos existentes de `postAuthPath`/`signInPath` (incl. `?next=settings` → `/create`) | `./node_modules/.bin/vitest run src/lib/auth-redirect.test.ts` → todos pasan |
| `/health/worker` | `cd backend && .venv/bin/pytest --no-cov tests/unit/test_worker_health.py -q` → passed |
| Tipos y lint del frontend | `./node_modules/.bin/tsc --noEmit` → 0 errores; `./node_modules/.bin/eslint src/lib/auth-redirect.ts src/lib/auth-redirect.test.ts` → sin errores |

## Criterios de aceptación

| # | Tiene que cumplirse | Se comprueba con | Estado |
|---|---|---|---|
| 1 | Tests de toggle de docs pasan | `cd backend && .venv/bin/pytest --no-cov tests/unit/test_api_docs_toggle.py tests/unit/test_worker_health.py -q` → `passed`, 0 failed | ❌ |
| 2 | Tests de redirect pasan (nuevos y viejos) | desde `frontend/`: `./node_modules/.bin/vitest run src/lib/auth-redirect.test.ts` → 0 failed | ❌ |
| 3 | Compose pasa el flag al backend | `grep -n "ENABLE_API_DOCS" docker-compose.yml` → 1 línea, en el servicio `backend` | ❌ |
| 4 | Ambos `.env.example` documentan el flag | `grep -c "^ENABLE_API_DOCS=true" .env.example backend/.env.example` → `1` y `1` | ❌ |
| 5 | Ningún check de despliegue depende de `openapi.json` | `grep -n "curl.*openapi.json" HANDOFF.md docs/live-deployment-runbook.md` → sin salida | ❌ |
| 6 | tsc y eslint limpios | `./node_modules/.bin/tsc --noEmit && ./node_modules/.bin/eslint src/lib/auth-redirect.ts src/lib/auth-redirect.test.ts` → exit 0 | ❌ |
| 7 | El test nuevo no contamina la suite: con `test_api_docs_toggle.py` incluido, la suite unitaria falla en los mismos 26 tests preexistentes y ninguno de `test_apify_youtube_downloader.py` | `cd backend && .venv/bin/pytest --no-cov -q -p no:cacheprovider tests/unit/test_api_docs_toggle.py tests/unit/test_apify_youtube_downloader.py` → `13 passed`; y `.venv/bin/pytest --no-cov -q -p no:cacheprovider tests/unit` → `26 failed` (spec 011 suma tests; los nombres fallidos = base) | ❌ |

## Tests

Obligatorios (seguridad + parser): `backend/tests/unit/test_api_docs_toggle.py` (nuevo) y casos nuevos en `frontend/src/lib/auth-redirect.test.ts`.

## FUERA de alcance

- `.env` real (lo edita el orquestador con permiso de Joshua: `ENABLE_API_DOCS=false`).
- Los `str(e)` de los 500 (spec 011), rate limiting, reglas de Cloudflare, `callbackURL` de Better Auth.
- `SELF_HOST`, el servicio `worker` del compose, `README.md`, `docs/setup.md`.
- Menciones de `/docs` en `HANDOFF.md:92-94` y `:173` (registro de estado; el orquestador decide).
- `sign-in.tsx`, `sign-up.tsx`, `app/tasks/[id]/edit/page.tsx`.

## Supuestos

- Son ~10 archivos, por encima de ~5: se acepta porque 6 son una o dos líneas de config/docs; la lógica vive en 3 archivos y 2 tests.
- `/ /evil` se acepta normalizado a `/%20/evil`: resuelve al mismo origen, es seguro y da 404 de Next.
- Se borra la línea `openapi.json` de HANDOFF en vez de reemplazarla porque `/health` y el 401 ya están en el mismo bloque.

## Preguntas que bloquean

ninguna

## Aclaraciones

- Revisión ronda 1 (18/11/2026): verifier CRÍTICO, `/..//evil.com` → `//evil.com` → el navegador sale a `https://evil.com/` (regresión frente a HEAD) → regla 5 rechaza `out` que empiece por `//` y caso B6. Corregido en ronda 2.
- Revisión ronda 2 (18/11/2026): `test_api_docs_toggle.py` contamina el entorno (`create_app()` deja variables alteradas) y rompe 9 tests de `test_apify_youtube_downloader.py` al correr la suite completa → criterio 7.
