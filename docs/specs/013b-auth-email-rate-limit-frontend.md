# 013b — Tope por IP y 429 silencioso en los correos de better-auth

Fecha: 18/11/2026 · Slice: A-3a1b · Estado: APROBADO (18/11/2026)

## Objetivo

better-auth limita `/request-password-reset` y `/send-verification-email` a 3 peticiones por IP cada 15 minutos, y ni un 429 del backend ni su 503 de limitador caído al enviar el correo de verificación se distinguen de un envío correcto.

## Contexto mínimo

Frontend Next.js (`frontend/`), better-auth 1.7.17, tests con vitest 4 (`npx vitest run <archivo>`). `frontend/src/lib/auth.ts` define `sendVerificationEmail` (l.31-43, hoy lanza si `!response.ok`) y `sendResetPassword` (l.91-96, ya no espera el envío y loguea el fallo). `betterAuth({...})` (l.52-106) no tiene clave `rateLimit`. El backend ya limita por usuario (spec 013: `verification` y `password_reset` a 10/h) y responde 429 con `detail` propio. Sin commits.

## Cambios, archivo por archivo

### `frontend/src/lib/auth.ts` — MODIFICAR
1. `sendVerificationEmail(userId: string, url: string)` (firma igual): si `response.status === 429`, llamar `console.warn("Verification email skipped: backend rate limit reached")` (texto fijo, sin `userId`, email, URL ni token) y retornar sin lanzar. Si `response.status === 503`, leer `await response.text()` y `JSON.parse` dentro de `try` (si falla, tratarlo como otro error); si el `detail` es exactamente la constante de módulo `RATE_LIMITER_UNAVAILABLE_DETAIL = "This action is temporarily unavailable. Try again in a minute."`, llamar `console.warn("Verification email skipped: backend rate limiter unavailable")` (texto fijo) y retornar sin lanzar. Cualquier otro `!response.ok` (incluido un 503 con otro `detail`) sigue lanzando `Error(\`Verification email delivery failed (${response.status})\`)` exactamente como hoy.
2. En el objeto de `betterAuth({...})`, añadir junto a `trustedOrigins` la clave `rateLimit: { customRules: { "/request-password-reset": { window: 900, max: 3 }, "/send-verification-email": { window: 900, max: 3 } } }`. No fijar `enabled`, `storage`, `window` ni `max` (quedan los defaults de better-auth).

### `frontend/src/lib/auth-verification.integration.test.ts` — MODIFICAR
Añadir tres tests al final, sin tocar los cuatro existentes:
- `treats a backend 429 as a silent success without logging the address`: `state.send.mockResolvedValue(new Response("{}", { status: 429 }))`, `vi.spyOn(console, "warn")`; llamar `auth.options.emailVerification!.sendVerificationEmail!({ user: {...igual que el test de 503, email "limited@example.com"}, url: "https://example.com/api/auth/verify-email?token=secret-token", token: "secret-token" })` y esperar `resolves.toBeUndefined()`; el spy se llamó una vez y `JSON.stringify(spy.mock.calls)` no contiene `limited@example.com`, `secret-token` ni `https://`.
- `treats the backend rate limiter 503 as a silent success without logging the address`: igual que el anterior con `new Response(JSON.stringify({ detail: "This action is temporarily unavailable. Try again in a minute.", trace_id: "t" }), { status: 503 })`; además, con `new Response(JSON.stringify({ detail: "Email delivery is temporarily unavailable. Contact support with the trace ID." }), { status: 503 })` espera `rejects.toThrow("Verification email delivery failed (503)")`.
- `caps password reset and verification email requests per IP`: `expect(auth.options.rateLimit?.customRules).toEqual({ "/request-password-reset": { window: 900, max: 3 }, "/send-verification-email": { window: 900, max: 3 } })`.

## Muestras reales

| Muestra | Fuente | Contenido (recortado, sin PII) |
|---|---|---|
| Defaults de `rateLimit` | `frontend/node_modules/better-auth/dist/context/create-context.mjs:170-175` · 18/11/2026 | `enabled: options.rateLimit?.enabled ?? isProduction`, `window: 10`, `max: 100`, `storage: ... "memory"` sin `secondaryStorage` |
| Regla especial actual de las dos rutas | `frontend/node_modules/better-auth/dist/api/rate-limiter/index.mjs` (`getDefaultSpecialRules`) · 18/11/2026 | `path === "/request-password-reset" \|\| path === "/send-verification-email"` → `window: 60, max: 3`; `customRules` se aplica después y la sustituye |
| Respuesta 429 de better-auth | mismo archivo, `rateLimitResponse` · 18/11/2026 | status `429`, header `X-Retry-After`, body `{"message":"Too many requests. Please try again later."}` |
| 503 del limitador en `POST /account/verification-email` | `create_app` con adaptador cuyo `get_pool` lanza `redis.exceptions.ConnectionError`, firma HMAC válida, `httpx.ASGITransport` · 18/11/2026 | `503 application/json {"detail":"This action is temporarily unavailable. Try again in a minute.","trace_id":"d7fb..."}` |
| 503 de SES en la misma ruta | `backend/src/api/routes/account.py:94` y `backend/src/api/errors.py:10` · 18/11/2026 | `detail` = `"Email delivery is temporarily unavailable. Contact support with the trace ID."` |
| Error del envío revela la cuenta | `frontend/node_modules/better-auth/dist/api/routes/email-verification.mjs` · 18/11/2026 | sin sesión: usuario inexistente o verificado → `{ status: true }`; usuario sin verificar con fallo de envío → `if (error) throw error;` |

## Valores fijados

| Valor | medido / supuesto | Evidencia o riesgo |
|---|---|---|
| 3 por 900 s por IP y ruta | supuesto | Propuesto por el coordinador. Riesgo: varios usuarios tras la misma IP (NAT de oficina) se bloquean 15 min entre sí |
| better-auth limita en producción | medido | `docker exec supoclip-frontend printenv NODE_ENV` → `production` |
| better-auth resuelve la IP en producción | medido | `docker logs supoclip-frontend 2>&1 \| grep -ci "could not determine a client IP"` → `0` |
| Hoy no hay clave `rateLimit` | medido | `grep -c rateLimit frontend/src/lib/auth.ts` → `0` |
| Se distingue por `detail` exacto, no por status | medido | `grep -n 'status_code=503' backend/src/api/routes/account.py` → l.62, 94, 150 (SES) además del 503 del limitador (muestra 5); solo el del limitador se silencia y el de SES sigue visible |
| Storage en memoria del proceso | medido | muestra 1: sin `secondaryStorage` → `"memory"` (un `Map` del módulo) |

## Casos borde

| # | Caso | Se comprueba con |
|---|---|---|
| B1 | Si el backend responde 429 al correo de verificación, `sendVerificationEmail` resuelve sin lanzar y loguea un warn sin email, URL ni token | `treats a backend 429 as a silent success without logging the address` |
| B2 | Si el backend responde 503 con cuerpo `{}`, o con el `detail` de SES, sigue lanzando `Verification email delivery failed (503)` | test existente `reports delivery failures from the configured sender without exposing tokens` y `treats the backend rate limiter 503 ...` |
| B5 | Si el backend responde 503 con `detail` del limitador, resuelve sin lanzar y el warn no contiene email, URL ni token | `treats the backend rate limiter 503 as a silent success without logging the address` |
| B3 | Si se lee la config de better-auth, las dos rutas tienen `{ window: 900, max: 3 }` | `caps password reset and verification email requests per IP` |
| B4 | Si el flujo normal envía 200, verificación, reset y cambio de email funcionan igual | `cd frontend && npx vitest run src/lib/auth-verification.integration.test.ts` (tests `verifies ownership...`, `revokes existing sessions...`, `keeps a changed email pending...`) |

## Lo que NO cambia

| Comportamiento que sigue igual | Se comprueba con |
|---|---|
| Alta, login, verificación, reset y cambio de email | `cd frontend && npx vitest run src/lib/auth-verification.integration.test.ts` → los 4 tests de hoy pasan (hoy `4 passed`) |
| `sendResetPassword` sigue sin esperar el envío | `grep -n "void sendPasswordResetEmail" frontend/src/lib/auth.ts` → 1 línea |
| Resto del frontend | `cd frontend && npx vitest run` → `137 passed` archivos, `1101 passed` tests (hoy `1100 passed`; +1 nuevo) |

## Criterios de aceptación

| # | Tiene que cumplirse | Se comprueba con | Estado |
|---|---|---|---|
| 1 | Tests del archivo pasan | `cd frontend && npx vitest run src/lib/auth-verification.integration.test.ts` → `7 passed` | ❌ |
| 2 | Las reglas están en `auth.ts` | `grep -c '"/request-password-reset": { window: 900, max: 3 }' frontend/src/lib/auth.ts` → `1` | ❌ |
| 3 | El 429 se trata aparte | `grep -c 'response.status === 429' frontend/src/lib/auth.ts` → `1` | ❌ |
| 4 | Tipos correctos | `cd frontend && npx tsc --noEmit -p .` → sin salida (hoy sin salida) | ❌ |
| 5 | El 503 se filtra por `detail` | `grep -c 'RATE_LIMITER_UNAVAILABLE_DETAIL' frontend/src/lib/auth.ts` → `2` (definición y comparación) | ❌ |

## Tests

Obligatorios (seguridad, §9): los tres de "Cambios" en vitest. La aplicación real del límite la hace better-auth y en test está desactivada (`isProduction` falso), por eso se comprueba la configuración y no el 429.

## FUERA de alcance

- Backend (spec 013 y 014). Cambiar `ipAddressHeaders`/`trustedProxies` o usar `CF-Connecting-IP` (A-3b).
- Mover el storage de better-auth a base de datos o Redis. Reglas para `/change-email`, `/sign-in` o `/sign-up`.
- `sendPasswordResetEmail` y su manejo de errores.

## Supuestos

- El storage en memoria no sobrevive a reinicios del contenedor `supoclip-frontend` ni se comparte entre réplicas: tras un deploy el contador vuelve a 0. Es aceptable porque el backend mantiene en Redis el tope por usuario (10/h).
- `sendChangeEmailConfirmation` reutiliza `sendVerificationEmail`: un 429 al cambiar email también queda silencioso; el backend igual frena el envío.
- La constante del frontend duplica `RATE_LIMIT_UNAVAILABLE_DETAIL` de `backend/src/api/errors.py:14`; si alguien cambia el texto del backend, el 503 vuelve a lanzar (falla visible, no silenciosa). Un 502 o el 503 de SES siguen distinguiendo cuentas sin verificar: es fallo operativo, no lo provoca el atacante a voluntad; queda como deuda.
- Si `x-forwarded-for` trae más de una IP, better-auth usa un bucket compartido `no-trusted-ip` por ruta; arreglar la cabecera de IP es A-3b.

## Preguntas que bloquean

ninguna

## Aclaraciones

- Revisión ronda 1 (18/11/2026): partido desde el spec 013 (hallazgos MEDIO de DoS dirigido y enumeración) → este spec cubre solo el frontend.
- Revisión ronda 2 (18/11/2026): BAJO de security, con Redis caído el grupo `verification` devuelve 503 y `sendVerificationEmail` lanzaba (enumeración) → ese 503 se trata como envío omitido silencioso, filtrado por `detail` exacto (no por status, porque la ruta también da 503 por SES); test vitest nuevo y criterio 5.
