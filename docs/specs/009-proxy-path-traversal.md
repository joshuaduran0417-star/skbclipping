# 009 — Bloquear path traversal en los proxies del frontend

Fecha: 17/11/2026 · Slice: A-1 · Estado: APROBADO (18/11/2026)

## Objetivo

Ningún proxy del frontend puede mandar al backend un path con segmentos `.`/`..` ni con `/` o `\` escondidos con codificación.

## Contexto mínimo

Next 15.5.28 App Router. Next decodifica cada segmento de un catch-all `[...path]`, así que `..%2Faccount%2Faffiliate-email` llega como `"../account/affiliate-email"`. `fetchBackend(path, init)` (`frontend/src/server/backend-api.ts`) arma la URL con `buildBackendUrl` y la firma con el HMAC del usuario; `fetch` normaliza `..` y hoy un usuario cualquiera llega a `/account/affiliate-email`. Ya hay un patrón probado en `frontend/src/app/api/share/[...path]/route.ts:5,12` (regex por segmento → 404 sin llamar al backend). `pnpm` no está en PATH: desde `frontend/` se usa `./node_modules/.bin/vitest`, `./node_modules/.bin/tsc` y `./node_modules/.bin/eslint`. Sin commits.

## Cambios, archivo por archivo

### `frontend/src/app/api/tasks/[...path]/route.ts` — MODIFICAR
- Agregar a nivel de módulo `const SAFE_PATH_SEGMENT = /^[A-Za-z0-9_-]+(\.[A-Za-z0-9]{1,8})?$/;` con un comentario de una línea: los ids y segmentos fijos son URL-safe; el sufijo opcional cubre `clean.mp4`, `layout.mp4`, `thumbnails.jpg` y `{w}x{h}.mp4`.
- En `proxyTaskRequest`, justo después de `const { path } = await params;` y ANTES de leer `request.url`, el cuerpo y `fetchBackend`: si `path.length === 0` o algún segmento no cumple `SAFE_PATH_SEGMENT.test(segment)`, devolver `NextResponse.json({ detail: "Not found" }, { status: 404 })`.
- La comprobación de sesión (401) sigue antes que esta. `incomingUrl.search` no se valida. El resto del archivo no cambia.

### `frontend/src/app/api/live/[...path]/route.ts` — MODIFICAR
- Agregar `const SAFE_PATH_SEGMENT = /^[A-Za-z0-9_-]+$/;`.
- En `proxyLiveRequest`, justo después de `const { path } = await params;`: si `path.length === 0` o algún segmento no cumple la regex, devolver `NextResponse.json({ detail: "Not found" }, { status: 404 })` sin leer el cuerpo ni llamar a `fetchBackend`. El 401 sigue primero.

### `frontend/src/server/backend-api.ts` — MODIFICAR
`export function buildBackendUrl(path: string): string` mantiene firma y salida para paths válidos. Antes de construir la URL:
1. Normalizar el `/` inicial como hoy.
2. Tomar `pathname` = la parte anterior al primer `?` (si no hay `?`, el string entero). Lo que va desde `?` no se valida.
3. `pathname.split("/")`; por cada segmento, `decodeURIComponent(segment)` dentro de `try/catch`.
4. Lanzar `new Error("Unsafe backend path")` si la decodificación lanza, o si el segmento decodificado es exactamente `.` o `..`, o contiene `/` o `\`.
5. Antes del paso 3, y también sobre cada segmento decodificado: lanzar el mismo `Error` si el pathname contiene un carácter de control `/[\u0000-\u001F\u007F]/` (el parser WHATWG de `fetch` borra tab/LF/CR y rearma `.\t.` como `..`).
Los segmentos vacíos (p. ej. `"/tasks/"` → `["", "tasks", ""]`) se aceptan. `fetchBackend` no cambia: el `Error` se propaga a quien lo llamó (en una ruta, Next responde 500). El mensaje del error no incluye el path.

### `frontend/src/app/api/tasks/[...path]/route.test.ts` — MODIFICAR
Agregar los tests de la sección Tests sin tocar los 5 existentes. Para los positivos, `vi.mocked(fetchBackend).mockResolvedValue(new Response("ok", { status: 200 }))` y comprobar el primer argumento de `fetchBackend`.

### `frontend/src/app/api/live/[...path]/route.test.ts` — CREAR
Mismo andamiaje de mocks que `tasks/[...path]/route.test.ts` (`vi.mock("@/server/session")`, `vi.mock("@/server/backend-api")` con `importActual` + `fetchBackend: vi.fn()`). Importa `GET` y `POST` de `./route`.

### `frontend/src/server/backend-api.test.ts` — MODIFICAR
Agregar `describe("backend path safety", ...)` que importa `buildBackendUrl` de `./backend-api` y prueba los casos de la sección Tests. Los 3 tests existentes no cambian.

## Muestras reales

| Muestra | Fuente | Contenido (recortado, sin PII) |
|---|---|---|
| Normalización de `..` y `%2e%2e` por `URL` | `node -e 'new URL("http://backend:8000"+p).pathname'` · 17/11/2026 | `/tasks/../account/x` → `/account/x`; `/tasks/%2e%2e/account/x` → `/account/x`; `/tasks/a\..\b` → `/tasks/b`; `/tasks/a%2Fb` → `/tasks/a%2Fb` |
| Segmentos decodificados que entrega Next | `frontend/src/app/api/share/[...path]/route.test.ts:62-70` · 17/11/2026 | URL `/api/share/%2e%2e/%2e%2e/api-keys` → `params.path = ["..", "..", "api-keys"]` |
| Segmentos legítimos con punto | `frontend/src/components/editor/export-panel.tsx:185`, `editor-workspace.tsx:343,374`, `frontend/src/lib/editor/document.ts:447` · 17/11/2026 | `editor/media/clean.mp4`, `editor/media/thumbnails.jpg`, `broll/footage/${footage.id}/${footage.width}x${footage.height}.mp4` con `id`, `width`, `height: number` (`document.ts:67-73`; fixture `broll.test.ts:15`: `id: 42, width: 1080, height: 1920`) |
| Paths de live usados por la web | `frontend/src/app/live/live-dashboard.tsx:113,161,225` · 17/11/2026 | `/api/live/sessions`, `/api/live/sessions/${encodeURIComponent(id)}`, `/api/live/sessions/${encodeURIComponent(id)}/stop` |
| Callers de `fetchBackend` | `grep -rn 'fetchBackend(' frontend/src --include='*.ts' --include='*.tsx'` · 17/11/2026 | Todos pasan paths fijos, ids de BD o `encodeURIComponent(id)`; ninguno pasa `..`, `%2F` legítimo ni `\`. `"/tasks/"` y `"/api-keys/"` llevan `/` final |

## Valores fijados

| Valor | medido / supuesto | Evidencia o riesgo |
|---|---|---|
| Regex de tasks `^[A-Za-z0-9_-]+(\.[A-Za-z0-9]{1,8})?$` | medido | Rutas del backend `grep -n '@router' backend/src/api/routes/{tasks,editor}.py`: solo `media/{asset}` y `footage/{video_id}/{size}` llevan punto |
| Regex de live `^[A-Za-z0-9_-]+$` | medido | `backend/src/api/routes/live.py:51,117,124,180`: `""`, `/{session_id}`, `/{session_id}/stop` |
| Next 15.5.28 | medido | `node -e 'console.log(require("next/package.json").version)'` → `15.5.28` |
| Ids de task/clip/session/job son URL-safe (UUID o similar) | supuesto | Si algún id tuviera `.` repetido, `%` u otro carácter, esa ruta da 404; los tests actuales usan `task-1`, `clip-1` |

## Casos borde

| # | Caso | Se comprueba con |
|---|---|---|
| B1 | Si tasks recibe `path = ["..", "account", "affiliate-email"]` (de `..%2Faccount%2Faffiliate-email`), responde 404 y `fetchBackend` no se llama | `./node_modules/.bin/vitest run "src/app/api/tasks/[...path]/route.test.ts" -t "rejects traversal"` |
| B2 | Si tasks recibe un segmento `"../account/affiliate-email"` (barra decodificada dentro de un segmento), 404 sin backend | `./node_modules/.bin/vitest run "src/app/api/tasks/[...path]/route.test.ts" -t "rejects encoded slashes"` |
| B3 | Si tasks o live reciben `path = []`, 404 sin backend | `./node_modules/.bin/vitest run "src/app/api/tasks/[...path]/route.test.ts" "src/app/api/live/[...path]/route.test.ts" -t "rejects an empty path"` |
| B4 | Si live recibe `["sessions", ".."]` o `["sessions", "a.b"]`, 404 sin backend | `./node_modules/.bin/vitest run "src/app/api/live/[...path]/route.test.ts" -t "rejects traversal"` |
| B5 | Si no hay sesión, tasks y live siguen respondiendo 401 antes de validar el path | `./node_modules/.bin/vitest run "src/app/api/tasks/[...path]/route.test.ts" "src/app/api/live/[...path]/route.test.ts" -t "requires authentication"` |
| B6 | Si `buildBackendUrl` recibe `/tasks/%zz`, lanza `Error` (decodificación inválida) | `./node_modules/.bin/vitest run src/server/backend-api.test.ts -t "rejects unsafe paths"` |
| B7 | Si `buildBackendUrl` recibe `/tasks/a%5Cb` (`\` codificada), lanza `Error` | `./node_modules/.bin/vitest run src/server/backend-api.test.ts -t "rejects unsafe paths"` |
| B8 | Si la query contiene `..` o `%2F` (`/tasks/x?next=..%2Fa`), `buildBackendUrl` no lanza | `./node_modules/.bin/vitest run src/server/backend-api.test.ts -t "accepts safe paths"` |
| B9 | Si el path trae tab, LF o CR crudos dentro de un segmento (`/tasks/.\t./account`, `/tasks/.\n./account`, `/tasks/%2e\r%2e/account`), `buildBackendUrl` lanza `Error("Unsafe backend path")` | `./node_modules/.bin/vitest run src/server/backend-api.test.ts -t "control"` |

## Lo que NO cambia

| Comportamiento que sigue igual | Se comprueba con |
|---|---|
| Los 5 tests actuales del proxy de tasks (media del editor, 401, redirects, 502) | `./node_modules/.bin/vitest run "src/app/api/tasks/[...path]/route.test.ts"` → los 5 originales pasan |
| Cancelación del stream en proxies de task y share | `./node_modules/.bin/vitest run src/server/media-proxy-cancellation.test.ts` → pasa |
| Redirects S3 y trace ids de `fetchBackend` | `./node_modules/.bin/vitest run src/server/backend-api.test.ts` → los 3 originales pasan |
| Proxy de share (ya valida) | `./node_modules/.bin/vitest run "src/app/api/share/[...path]/route.test.ts"` → los 4 pasan |
| Tipos y lint | `./node_modules/.bin/tsc --noEmit` → sin errores; `./node_modules/.bin/eslint src --max-warnings 0` → sin salida de errores |

## Criterios de aceptación

| # | Tiene que cumplirse | Se comprueba con | Estado |
|---|---|---|---|
| 1 | Tasks rechaza traversal, `%2e%2e` decodificado, barras dentro de segmento y path vacío con 404 sin llamar a `fetchBackend` | `./node_modules/.bin/vitest run "src/app/api/tasks/[...path]/route.test.ts"` → todos pasan | ❌ |
| 2 | Tasks reenvía `clips/zip/preflight`, `editor/media/thumbnails.jpg` y `broll/footage/42/1080x1920.mp4` intactos | `./node_modules/.bin/vitest run "src/app/api/tasks/[...path]/route.test.ts" -t "forwards"` → 3 pasan | ❌ |
| 3 | Live rechaza traversal y path vacío con 404 y reenvía `sessions/s-1/stop` (POST) como `/live/sessions/s-1/stop` | `./node_modules/.bin/vitest run "src/app/api/live/[...path]/route.test.ts"` → todos pasan | ❌ |
| 4 | `buildBackendUrl` lanza con `/tasks/../x`, `/tasks/%2e%2e/x`, `/tasks/a%2Fb`, `/tasks/a%5Cb`, `/tasks/%zz` y acepta `/tasks/`, `/tasks/abc/clips/zip`, `/tasks/x/editor/media/clean.mp4?range=1`, `/tasks/x?next=..%2Fa` | `./node_modules/.bin/vitest run src/server/backend-api.test.ts` → todos pasan | ❌ |
| 5 | Regresión completa verde | `./node_modules/.bin/vitest run "src/app/api/tasks/[...path]/route.test.ts" "src/app/api/live/[...path]/route.test.ts" "src/app/api/share/[...path]/route.test.ts" src/server/backend-api.test.ts src/server/media-proxy-cancellation.test.ts` → 0 fallos | ❌ |
| 6 | Tipos y lint limpios | `./node_modules/.bin/tsc --noEmit && ./node_modules/.bin/eslint src --max-warnings 0` → exit 0 | ❌ |

## Tests

Obligatorios (seguridad). Tasks, nuevos: `"rejects traversal segments without contacting the backend"` (`["..", "account", "affiliate-email"]` y `["..", ".."]`), `"rejects encoded slashes inside a segment"` (`["../account/affiliate-email"]` y `["a\\b"]`), `"rejects an empty path"`, `"forwards zip preflight"` (`["task-1", "clips", "zip", "preflight"]` → `fetchBackend` con `"/tasks/task-1/clips/zip/preflight"`), `"forwards editor thumbnails"` (`["task-1","clips","clip-1","editor","media","thumbnails.jpg"]`), `"forwards b-roll footage"` (`["task-1","clips","clip-1","editor","broll","footage","42","1080x1920.mp4"]`). Live, nuevos: `"requires authentication"`, `"rejects traversal segments without contacting the backend"` (`["sessions", ".."]`, `["..", "account", "affiliate-email"]`, `["sessions", "a.b"]`), `"rejects an empty path"`, `"forwards session stop"` (POST `["sessions","s-1","stop"]` → primer argumento `"/live/sessions/s-1/stop"`). `backend-api.test.ts`: `"rejects unsafe paths"` con `expect(() => buildBackendUrl(p)).toThrow()` para cada inválido del criterio 4, y `"accepts safe paths"` comprobando que `buildBackendUrl(p)` termina en `p`.

## FUERA de alcance

- Backend (incluido firmar el path en el HMAC: es otro slice).
- `frontend/src/app/api/fonts/[fontName]` y `frontend/src/app/api/upload/[action]` (usan `fetch` directo).
- Proxies de share y social: ya validan; no se tocan.
- Rate limiting y cualquier otro hallazgo de la auditoría.
- Cambiar el código de estado del `Error` de `buildBackendUrl` (sigue siendo 500 vía Next).

## Supuestos

- El cliente iOS (código fuera del repo) usa los mismos segmentos que la web. Seguro porque la web cubre todas las rutas del backend listadas en Valores fijados; si iOS usara otro segmento con caracteres raros recibiría 404, no una fuga.
- El 404 usa `{ detail: "Not found" }`, igual que social: ningún cliente lee ese cuerpo.
- Un `Error` en `buildBackendUrl` produce 500 en las rutas no validadas por regex (`api-keys/[id]`, `admin/...`, `social/media/[token]`, `social/{connect,callback}/[provider]`): solo pasa con entrada maliciosa.

## Preguntas que bloquean

ninguna

## Aclaraciones

- Revisión ronda 1 (18/11/2026): verifier y security, MEDIO: tab/LF/CR crudos saltan la capa central (`.\t.` → `..` tras el parser de `fetch`) → Joshua: cerrarlo en este slice → paso 5 en `buildBackendUrl` y caso B9.
