# 007 — API admin para eliminar la cuenta de un usuario

Fecha: 17/11/2026 · Slice: S3d-1 · Estado: APROBADO (18/11/2026)

## Objetivo

`DELETE /api/admin/users/[id]` deja borrado al usuario con el mismo efecto que su propio "borrar mi cuenta", después de cancelar su Stripe y su trabajo activo.

## Contexto mínimo

Next.js + Prisma + vitest; backend FastAPI. El borrado propio es Better Auth `deleteUser` → `beforeDelete` → `prepareAccountDeletion(user.id)` (`frontend/src/lib/auth.ts:57-62`) y luego el cascade de BD desde `users`. No hay plugin admin de Better Auth: el admin borra con `prisma.user.delete`. `fetchBackend(path, {userId})` firma la llamada como ese usuario. El spec 008 (UI) consume este contrato tal cual: no cambies códigos ni cuerpos. `pnpm` no está en PATH: desde `frontend/` usa `./node_modules/.bin/vitest` y `./node_modules/.bin/tsc`. Sin commits.

## Cambios, archivo por archivo

### `frontend/src/server/account-deletion.ts` — MODIFICAR
- Firma nueva: `prepareAccountDeletion(userId: string, options: { cancelStripe?: boolean } = {}): Promise<void>`.
- Sin opción o `cancelStripe` falso: comportamiento idéntico al actual (lanza `APIError` con `ACTIVE_STRIPE_SUBSCRIPTION_MESSAGE`).
- Con `cancelStripe: true` y la misma condición que hoy bloquea (monetización activa, `stripe_subscription_id`, proveedor ≠ `apple`, estado en `BILLABLE_STRIPE_STATUSES`, sin `subscription_cancel_at`): llamar `getStripeClient().subscriptions.cancel(stripe_subscription_id)` (import de `@/lib/stripe`). Si lanza un error cuyo `code === "resource_missing"`, seguir. Cualquier otro error: lanzar `new StripeCancelError()` antes de tocar afiliado, redes o `sources`.
- Exportar `class StripeCancelError extends Error` (mensaje `"STRIPE_CANCEL_FAILED"`).
- Exportar `cancelActiveWork(userId: string): Promise<void>`, solo para la ruta admin, best-effort (nunca lanza; cada falla → `console.error` sin email):
  1. `prisma.task.findMany({ where: { user_id: userId, status: { in: ["queued", "processing"] } }, select: { id: true } })`; por cada una `fetchBackend(`/tasks/${id}/cancel`, { method: "POST", userId })`.
  2. `fetchBackend("/live/sessions", { userId })`; de `sessions[]` las de `status` en `queued`/`recording`/`stopping` → `fetchBackend(`/live/sessions/${id}/stop`, { method: "POST", userId })`.
- `frontend/src/lib/auth.ts` NO se toca: sigue llamando `prepareAccountDeletion(user.id)`.

### `frontend/src/app/api/admin/users/[id]/route.ts` — CREAR
Exporta `DELETE(request: Request, { params }: { params: Promise<{ id: string }> })`. Patrón de `requireAdmin` igual a `../[id]/plan/route.ts` (`getServerSession`, `getPrismaClient`). Orden exacto:
1. Sin sesión → 401 `{error:"Unauthorized"}`; no admin → 403 `{error:"Forbidden"}`. Aún sin leer el body.
2. `id === session.user.id` → 400 `{error:"CANNOT_DELETE_SELF"}`.
3. `prisma.user.findUnique({ where: { id }, select: { email, is_admin, subscription_provider, subscription_status } })`; null → 404 `{error:"USER_NOT_FOUND"}`.
4. Body con `request.json().catch(() => null)`; si `confirmEmail` no es string, o `confirmEmail.trim().toLowerCase() !== email.trim().toLowerCase()` → 400 `{error:"EMAIL_MISMATCH"}`.
5. Si `is_admin` y `prisma.user.count({ where: { is_admin: true } }) <= 1` → 409 `{error:"LAST_ADMIN"}`.
6. `warnings: string[] = []`; si `subscription_provider === "apple"` y `subscription_status` ∈ {`active`,`trialing`,`past_due`,`unpaid`} → push `"APP_STORE_SUBSCRIPTION_ACTIVE"`.
7. `await prepareAccountDeletion(id, { cancelStripe: true })`; `StripeCancelError` → 502 `{error:"STRIPE_CANCEL_FAILED"}` sin borrar.
8. `await cancelActiveWork(id)`; luego `prisma.user.delete({ where: { id } })`.
9. `console.info("Admin deleted user", { adminId, targetId: id })` → 200 `{deleted:true, warnings}`.
Cualquier otra excepción → `console.error("Failed to delete user:", error)` y 500 `{error:"Internal server error"}`.

### `frontend/src/app/api/admin/users/[id]/route.test.ts` — CREAR
Mocks de `@/server/session`, `@/server/prisma`, `@/server/account-deletion` (patrón de `legacy-hd/route.test.ts`). Cubre B1-B9.

### `frontend/src/server/account-deletion.test.ts` — MODIFICAR
Agregar B10-B13 sin tocar los tests existentes.

### `backend/tests/unit/test_media_storage.py` — MODIFICAR
Agregar B14 con el fixture `storage` existente.

## Muestras reales

| Muestra | Fuente | Contenido (recortado, sin PII) |
|---|---|---|
| Cancelar tarea | `backend/src/api/routes/tasks.py:1504-1560` · 17/11/2026 | `{"message":"Task cancellation requested","status":"cancelled","cancelled":true}`; inactiva: `"cancelled": false` |
| Listar Live | `backend/src/api/routes/live.py:24,117-120` · 17/11/2026 | `GET /live/sessions` → `{"sessions":[{"id":"…","status":"recording",…}]}` |
| Parar Live | `backend/src/api/routes/live.py:180-193` · 17/11/2026 | `POST /live/sessions/{id}/stop` → la sesión con `status` `cancelled` (si estaba `queued`) o `stopping` |
| Stripe cancel | `frontend/node_modules/stripe/types/SubscriptionsResource.d.ts:2269` (stripe ^20.4.0) · 17/11/2026 | `subscriptions.cancel(id)`; sin captura de error real: tests con mock |

## Valores fijados

| Valor | medido / supuesto | Evidencia o riesgo |
|---|---|---|
| Estados de tarea a cancelar: `queued`, `processing` | supuesto | Decisión de Joshua; el backend también acepta `pending`: una tarea `pending` no se cancela y muere con el cascade |
| Estados Live activos: `queued`,`recording`,`stopping` | medido | `backend/src/migrations/sql/20261110_0001_live_stream_sessions.sql` (índice único de sesión activa) |
| `code === "resource_missing"` = suscripción ya inexistente | supuesto | Si Stripe usa otro código, el admin ve 502 en una suscripción ya borrada |
| Gracia del barrido de huérfanos ≥ 86400 s | medido | `backend/src/config.py:155` → `max(86400, MEDIA_ORPHAN_GRACE_SECONDS)` |

## Casos borde

| # | Caso | Se comprueba con |
|---|---|---|
| B1 | Si no hay sesión, 401 `{error:"Unauthorized"}` y `request.json` no se llama | `./node_modules/.bin/vitest run "src/app/api/admin/users/[id]/route.test.ts"` |
| B2 | Si la sesión no es admin, 403 y nada se borra | `./node_modules/.bin/vitest run "src/app/api/admin/users/[id]/route.test.ts"` |
| B3 | Si `id` es el admin actual, 400 `CANNOT_DELETE_SELF` | `./node_modules/.bin/vitest run "src/app/api/admin/users/[id]/route.test.ts"` |
| B4 | Si el usuario no existe, 404 `USER_NOT_FOUND` | `./node_modules/.bin/vitest run "src/app/api/admin/users/[id]/route.test.ts"` |
| B5 | Si `confirmEmail` falta o difiere, 400 `EMAIL_MISMATCH`; `"  A@B.com "` contra `a@b.com` pasa | `./node_modules/.bin/vitest run "src/app/api/admin/users/[id]/route.test.ts"` |
| B6 | Si el objetivo es admin y `count` = 1, 409 `LAST_ADMIN` | `./node_modules/.bin/vitest run "src/app/api/admin/users/[id]/route.test.ts"` |
| B7 | Si `prepareAccountDeletion` lanza `StripeCancelError`, 502 y no se llaman `cancelActiveWork` ni `user.delete` | `./node_modules/.bin/vitest run "src/app/api/admin/users/[id]/route.test.ts"` |
| B8 | Si el usuario es `apple` + `active`, 200 con `warnings:["APP_STORE_SUBSCRIPTION_ACTIVE"]` | `./node_modules/.bin/vitest run "src/app/api/admin/users/[id]/route.test.ts"` |
| B9 | Si la petición es válida, se llaman en orden `prepareAccountDeletion(id,{cancelStripe:true})`, `cancelActiveWork(id)`, `user.delete`, se loguea `{adminId,targetId}` sin email y responde 200 | `./node_modules/.bin/vitest run "src/app/api/admin/users/[id]/route.test.ts"` |
| B10 | Si llega `cancelStripe:true` y suscripción facturable, se llama `subscriptions.cancel("sub_123")` y se borran `sources` | `./node_modules/.bin/vitest run src/server/account-deletion.test.ts` |
| B11 | Si Stripe lanza un error que no es `resource_missing`, lanza `StripeCancelError` y `source.deleteMany` no se llama | `./node_modules/.bin/vitest run src/server/account-deletion.test.ts` |
| B12 | Si hay una tarea `processing` y una sesión Live `recording`, `cancelActiveWork` hace POST a `/tasks/t1/cancel` y `/live/sessions/l1/stop` firmados con `userId`, y no a la sesión `completed` | `./node_modules/.bin/vitest run src/server/account-deletion.test.ts` |
| B13 | Si `fetchBackend` rechaza, `cancelActiveWork` resuelve igual | `./node_modules/.bin/vitest run src/server/account-deletion.test.ts` |
| B14 | Si el usuario ya se borró, un objeto `clips/…/clip.mp4` y uno `sources/…/video.mp4` con más de 2 días salen de `orphan_candidates` y `referenced(..., index=<índice vacío>)` da `False` | `.venv/bin/pytest --no-cov tests/unit/test_media_storage.py -k deleted_user` |

## Lo que NO cambia

| Comportamiento que sigue igual | Se comprueba con |
|---|---|
| Borrado propio con Stripe facturable sigue bloqueado con `ACTIVE_STRIPE_SUBSCRIPTION_MESSAGE` | `./node_modules/.bin/vitest run src/server/account-deletion.test.ts` → tests existentes en verde |
| Flujo de auth que mockea el borrado | `./node_modules/.bin/vitest run src/lib/auth-verification.integration.test.ts` → verde |
| Rutas admin hermanas | `./node_modules/.bin/vitest run "src/app/api/admin/users/[id]"` → verde |
| Barrido de huérfanos actual | `.venv/bin/pytest --no-cov tests/unit/test_media_storage.py` → verde |

## Criterios de aceptación

| # | Tiene que cumplirse | Se comprueba con | Estado |
|---|---|---|---|
| 1 | B1-B9 pasan | desde `frontend/`: `./node_modules/.bin/vitest run "src/app/api/admin/users/[id]/route.test.ts"` → all passed | ❌ |
| 2 | B10-B13 y los tests previos pasan | `./node_modules/.bin/vitest run src/server/account-deletion.test.ts` → all passed | ❌ |
| 3 | Tipos correctos | `./node_modules/.bin/tsc --noEmit` → sin errores | ❌ |
| 4 | B14 pasa | desde `backend/`: `.venv/bin/pytest --no-cov tests/unit/test_media_storage.py` → passed | ❌ |
| 5 | Ningún log del borrado contiene email | `grep -n "email" "frontend/src/app/api/admin/users/[id]/route.ts"` → solo en select/comparación, no en `console.*` | ❌ |

## Tests

Obligatorios (seguridad + lógica de negocio): ruta admin (B1-B9), `account-deletion` (B10-B13) y barrido de archivos (B14). Stripe, backend y BD van mockeados; sin red real.

## FUERA de alcance

- UI en `/admin` (spec 008).
- `frontend/src/lib/auth.ts` y el flujo de borrado propio.
- Cambios en backend de producción (rutas de tareas/Live, `media_cleanup.py`).
- Cancelar la suscripción de App Store (imposible desde servidor; solo aviso).
- Emails al usuario borrado o auditoría persistente.

## Supuestos

- Se borra con `prisma.user.delete` en vez de Better Auth: `deleteUser` exige la sesión del propio usuario y el cascade de BD borra sesiones y cuentas igual.
- Una suscripción Stripe ya programada para cancelar (`subscription_cancel_at`) no se toca, igual que en el borrado propio.
- Las fallas al cancelar trabajo activo no bloquean ni agregan warnings: el cascade borra las filas igual y el contrato de 008 solo conoce `APP_STORE_SUBSCRIPTION_ACTIVE`.
- La tarea se cancela firmada como su dueño (`userId` objetivo): la ruta backend ya autoriza al dueño, no hace falta firma admin.
- `LAST_ADMIN` es defensivo: con un admin actuando que no es el objetivo, solo salta si la sesión dice admin pero la BD no.

## Preguntas que bloquean

ninguna

## Aclaraciones

- P1 (exports `exports/*.mp4` en S3 no los recoge `sweep_orphaned_media`) → Joshua 18/11/2026: A, seguir con 007 y slice aparte después → sin cambios en este spec; anotado como deuda en PROGRESO.md.
