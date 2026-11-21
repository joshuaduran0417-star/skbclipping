# 003 — Backoff de presencia y parada del heartbeat ante 401

Fecha: 17/11/2026 · Slice: S1-C · Estado: APROBADO (17/11/2026)

## Objetivo

El heartbeat `POST /api/presence` de `AppShell` y el polling admin `GET /api/admin/user-presence` reintentan con backoff exponencial (tope 60 s), y un 401 del heartbeat lo detiene sin reintentar ni loguear.

## Contexto mínimo

Next.js + React + next-intl + vitest (jsdom). El código de backoff YA está escrito sin commit en la rama `feat/s1-maintenance-editor-presence`: el trabajo es verificarlo, agregar el caso 401 y los tests de casos borde que faltan. `app-shell.tsx` y `admin.json` traen además cambios de otros specs (001 mantenimiento, 002 editor): no los toques. `pnpm` no está en el PATH: desde `frontend/` usa `./node_modules/.bin/vitest` y `./node_modules/.bin/tsc`. Sin Docker, sin BD, sin commits.

## Cambios, archivo por archivo

### `frontend/src/lib/user-presence.ts` — VERIFICAR (sin cambios esperados)
Contrato: `PRESENCE_RETRY_MAX_MS = 60_000`; `getPresenceRetryDelay(baseDelay: number, consecutiveFailures: number): number` devuelve `min(baseDelay * 2^e, 60_000)` con `e = min(max(0, consecutiveFailures), 10)`.

### `frontend/src/components/app/app-shell.tsx` — MODIFICAR (solo el `useEffect` del heartbeat, líneas ~88-133)
Regla actual que se mantiene: `setTimeout` encadenado; éxito → siguiente en `PRESENCE_HEARTBEAT_MS`; fallo (`!response.ok` o `fetch` rechaza) → `consecutiveFailures += 1`, siguiente en `getPresenceRetryDelay(PRESENCE_HEARTBEAT_MS, consecutiveFailures)`, un solo `console.warn("User presence tracking is unavailable; retrying", error)` por racha de fallos; éxito resetea contador y aviso. Pestaña oculta → `heartbeat` retorna sin programar; `visibilitychange` a `visible` limpia el timer y llama `heartbeat()`.
Cambio nuevo: agregar una bandera local `stopped` (inicia `false`). Si `response.status === 401`: poner `stopped = true`, no incrementar `consecutiveFailures`, no llamar `console.warn` ni `console.error`, y no programar otro timeout. Con `stopped === true`: `heartbeat` retorna de inmediato, `schedule` no programa nada y `onVisibilityChange` no hace nada. La bandera solo se reinicia cuando el efecto se vuelve a montar (cambio de `userId` o remount de `AppShell`).

### `frontend/src/components/app/app-shell.test.tsx` — MODIFICAR
Agregar los tests de B1-B7 al final del archivo, sin modificar los tests existentes.

### `frontend/src/lib/user-presence.test.ts` — MODIFICAR (archivo nuevo sin commit)
Agregar casos B10 y B11.

### `frontend/src/components/admin/admin-presence-provider.test.tsx` — MODIFICAR (archivo nuevo sin commit)
Agregar casos B8 y B9. `admin-presence-provider.tsx` queda como está (ver Pregunta 1).

## Muestras reales

| Muestra | Fuente | Contenido (recortado, sin PII) |
|---|---|---|
| 401 del heartbeat | `frontend/src/app/api/presence/route.ts` líneas 10-12 · 17/11/2026 | `NextResponse.json({ error: "Unauthorized" }, { status: 401 })` |
| Éxito del heartbeat | `frontend/src/app/api/presence/route.ts` línea 35 · 17/11/2026 | `{ active: true }` status 200 |
| Error del heartbeat | `frontend/src/app/api/presence/route.ts` línea 38 · 17/11/2026 | `{ error: "Unable to update presence" }` status 500 |
| Texto del status admin (en) | `frontend/messages/en/admin.json` línea 76 · 17/11/2026 | `"Live session times are temporarily unavailable. Retrying in the background."` |

## Valores fijados

| Valor | medido / supuesto | Evidencia o riesgo |
|---|---|---|
| Heartbeat base 10 000 ms, poll admin 5 000 ms, tope 60 000 ms | medido | `grep -n "_MS" frontend/src/lib/user-presence.ts` → `10_000`, `5_000`, `60_000` |
| Secuencia heartbeat tras fallos: 20 000, 40 000, 60 000, 60 000 ms | medido | derivado de la fórmula; `user-presence.test.ts` actual ya fija 1 → 20 000 |
| Solo `401` detiene; `403` y demás no-ok siguen con backoff | supuesto | Joshua dijo "401"; si quería cualquier 4xx, un 403 seguiría reintentando cada ≤60 s, impacto bajo |

## Casos borde

| # | Caso | Se comprueba con |
|---|---|---|
| B1 | Si `/api/presence` responde 401, no hay más `POST /api/presence` tras avanzar 120 000 ms y no se llama `console.warn` ni `console.error` | `app-shell.test.tsx` "stops the presence heartbeat after a 401" |
| B2 | Si tras un 401 la pestaña vuelve a `visible` (`visibilitychange`), no se envía otro heartbeat | `app-shell.test.tsx` "does not resume the heartbeat on visibility after a 401" |
| B3 | Si `/api/presence` responde 502 repetido, los reintentos ocurren a 20 000, 40 000 y 60 000 ms, y el siguiente también a 60 000 ms; `console.warn` se llama 1 vez | `app-shell.test.tsx` "backs off failed presence heartbeats up to 60 seconds" |
| B4 | Si tras dos fallos llega un 200, el siguiente heartbeat ocurre a 10 000 ms | `app-shell.test.tsx` "resets the heartbeat delay after a success" |
| B5 | Si 502 → 401, el heartbeat se detiene igual que en B1 | `app-shell.test.tsx` "stops after a 401 that follows failures" |
| B6 | Si `fetch` rechaza (error de red), cuenta como fallo con backoff igual que un 502 | `app-shell.test.tsx` "backs off when the presence request rejects" |
| B7 | Si se desmonta `AppShell`, no hay más `POST /api/presence` tras avanzar 120 000 ms | `app-shell.test.tsx` "stops the heartbeat on unmount" |
| B8 | Si el poll admin falla y luego responde 200 `{ presences: [] }`, el `<p role="status">` desaparece | `admin-presence-provider.test.tsx` "hides the status after presence recovers" |
| B9 | Si el poll admin falla 2 veces seguidas, el segundo reintento ocurre a 20 000 ms del segundo fallo | `admin-presence-provider.test.tsx` "backs off admin presence polling" |
| B10 | Si `consecutiveFailures` es negativo, `getPresenceRetryDelay` devuelve `baseDelay` | `user-presence.test.ts` |
| B11 | Si `consecutiveFailures` es 50, devuelve 60 000 sin overflow | `user-presence.test.ts` |

## Lo que NO cambia

| Comportamiento que sigue igual | Se comprueba con |
|---|---|
| Heartbeat inicial `POST /api/presence` con `cache: "no-store"` | `vitest run src/components/app/app-shell.test.tsx -t "sends a presence heartbeat"` → passed |
| 502 dispara `console.warn` y no `console.error` | `vitest run src/components/app/app-shell.test.tsx -t "retries failed presence heartbeats"` → passed |
| `pagehide` no envía `DELETE /api/presence` | `vitest run src/components/app/app-shell.test.tsx -t "keeps the active presence session"` → passed |
| Item NAV y palette `editor` (spec 002) | `vitest run src/components/app/app-shell.test.tsx -t "Editor destination"` → passed |
| Status admin con texto traducido y un solo warn | `vitest run src/components/admin/admin-presence-provider.test.tsx` → passed |
| Clave `users.presenceUnavailable` en los 6 idiomas | `grep -c presenceUnavailable frontend/messages/*/admin.json` → 6 líneas con `:1` |
| Endpoints `route.ts` de presencia sin tocar | `git diff --stat frontend/src/app/api/presence frontend/src/app/api/admin/user-presence` → vacío |

## Criterios de aceptación

| # | Tiene que cumplirse | Se comprueba con | Estado |
|---|---|---|---|
| 1 | Tests de presencia pasan, incluidos B1-B11 | `cd frontend && ./node_modules/.bin/vitest run src/lib/user-presence.test.ts src/components/admin/admin-presence-provider.test.tsx src/components/app/app-shell.test.tsx` → `3 passed`, ≥ 38 tests passed, 0 failed | ❌ |
| 2 | Tipos limpios | `cd frontend && ./node_modules/.bin/tsc --noEmit` → exit 0 | ❌ |
| 3 | El 401 detiene sin log | `cd frontend && ./node_modules/.bin/vitest run src/components/app/app-shell.test.tsx -t "401"` → 3 passed (B1, B2, B5) | ❌ |
| 4 | Los tests modificados en la rama no retroceden (línea base 17/11/2026: 10 archivos, 63 passed) | `cd frontend && ./node_modules/.bin/vitest run $(git status --porcelain --untracked-files=all \| awk '{print $2}' \| grep -E '\.test\.tsx?$' \| sed 's#^frontend/##')` → `10 passed`, ≥ 74 tests passed, 0 failed | ❌ |
| 5 | Sin cambios fuera del área | `git diff --name-only -- frontend/src/app/api frontend/messages frontend/src/lib/user-presence.ts` → idéntico a antes del slice (solo los `messages/*` ya modificados) | ❌ |

## Tests

Obligatorios (lógica de red con reintentos). Con fake timers de vitest: `vi.useFakeTimers()` antes de `render`, avanzar con `await act(() => vi.advanceTimersByTimeAsync(ms))`, no usar `findBy*`/`waitFor` con timers falsos, `vi.useRealTimers()` en `afterEach`. Contar llamadas con `vi.mocked(fetch).mock.calls.filter(([u]) => String(u) === "/api/presence")`. Simular visibilidad con `Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" })` + `document.dispatchEvent(new Event("visibilitychange"))`. Línea base actual de los 3 archivos: 27 passed.

## FUERA de alcance

- `admin-presence-provider.tsx` (lógica), salvo que la Pregunta 1 se responda distinto.
- NAV/palette `editor` en `app-shell.tsx` (spec 002) y bloque `maintenance` de `admin.json` (spec 001).
- Textos de `users.presenceUnavailable` en los 6 idiomas.
- Rutas API `/api/presence` y `/api/admin/user-presence`, redirección a login tras 401, `CHANGELOG.md`.

## Supuestos

- Tras un 401 el heartbeat no se reanuda al volver la pestaña visible: la sesión expirada no revive sola, y un login nuevo cambia `userId` o recarga la página, lo que remonta el efecto.
- El 401 no muestra ningún aviso al usuario: el heartbeat es invisible hoy y Joshua pidió "parar", no notificar.

## Preguntas que bloquean

ninguna

## Aclaraciones

- P1 (¿401 detiene también el polling admin?) → Joshua 17/11/2026: (a) no, solo el heartbeat de `AppShell` → sin cambios: `admin-presence-provider.tsx` queda FUERA de alcance.
