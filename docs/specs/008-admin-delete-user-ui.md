# 008 — Botón "Eliminar cuenta" en el panel Users de /admin

Fecha: 17/11/2026 · Slice: S3d-2 · Estado: APROBADO (18/11/2026)

## Objetivo

Cada tarjeta del panel Users en `/admin` (salvo la del admin conectado) tiene un botón "Delete account" que abre un diálogo de confirmación por email y llama a `DELETE /api/admin/users/[id]`.

## Contexto mínimo

Next.js App Router + React client components + next-intl + vitest (jsdom). `src/test/setup.ts` envuelve cada `render` con `NextIntlClientProvider` y los mensajes reales de `messages/en`. El endpoint lo construye el spec 007 en paralelo: aquí NO se toca servidor; los tests mockean `fetch`. `<Toaster />` (sonner) ya está montado en `src/app/layout.tsx`. `pnpm` no está en PATH: desde `frontend/` usa `./node_modules/.bin/vitest` y `./node_modules/.bin/tsc`. Sin commits.

## Cambios, archivo por archivo

### `frontend/src/components/admin/admin-delete-user-button.tsx` — CREAR
`"use client"`. Exporta `function AdminDeleteUserButton({ userId, email }: { userId: string; email: string })`. Usa `useTranslations("admin")`, `useRouter()` de `next/navigation`, `toast` de `sonner`, y `Dialog*`, `Button`, `Input`, `Label`, `Alert` de `@/components/ui/*` (mismo patrón visual que `src/components/delete-account-section.tsx`, SIN campo de contraseña).
- Disparador: `<Button type="button" variant="destructive" size="sm">` con texto `users.delete.action`.
- Diálogo: título `users.delete.dialogTitle` (`{email}`), descripción `users.delete.dialogBody`, un `Alert` ámbar fijo con `users.delete.appStoreNote`, `Label htmlFor="admin-delete-user-<userId>"` con `users.delete.confirmLabel` (`{email}`) e `Input` con ese `id`, `autoComplete="off"`.
- `confirmed = confirmation.trim().toLowerCase() === email.trim().toLowerCase()`. Botón submit (`variant="destructive"`, texto `users.delete.confirm`) deshabilitado si `!confirmed || isDeleting`. Botón cancelar con `t("cancel")` (clave existente `admin.cancel`).
- Submit: `fetch(\`/api/admin/users/${encodeURIComponent(userId)}\`, { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ confirmEmail: confirmation.trim() }) })`.
- Mientras `isDeleting`: input y ambos botones deshabilitados, `onOpenChange` ignora el cierre, submit muestra `Loader2` + `users.delete.deleting`.
- Éxito (`response.ok`): leer JSON (si falla, `warnings = []`); cerrar diálogo, limpiar input y error; si `warnings` incluye `"APP_STORE_SUBSCRIPTION_ACTIVE"` llamar `toast.warning(t("users.delete.appStoreWarning", { email }))`, si no `toast.success(t("users.delete.deleted", { email }))`; luego `router.refresh()`.
- Error: el diálogo sigue abierto, `isDeleting = false`, se muestra `Alert` rojo con `role="alert"` y texto según la regla: status 401 o 403 → `users.delete.errors.FORBIDDEN`; si no, si `data.error` es uno de `CANNOT_DELETE_SELF`, `EMAIL_MISMATCH`, `USER_NOT_FOUND`, `LAST_ADMIN`, `STRIPE_CANCEL_FAILED` → `users.delete.errors.<código>`; en cualquier otro caso (código desconocido, cuerpo no JSON, `fetch` rechaza) → `users.delete.errors.generic`. Nunca se muestra el `error` crudo del servidor. No se llama `router.refresh()` en error.
- Cerrar el diálogo (cancelar o fuera) limpia input y error.

### `frontend/src/components/admin/admin-user-card.tsx` — MODIFICAR
En la sección `actions-category-${user.id}`, dentro del `div` de botones, después del botón "Save changes": `{!isCurrentUser && <AdminDeleteUserButton userId={user.id} email={user.email} />}`. Nada más cambia.

### `frontend/messages/{de,en,es,id,pt,zh}/admin.json` — MODIFICAR
Agregar `users.delete` con exactamente estas claves (mismos placeholders en los 6). Texto en `en`:
`action` "Delete account" · `dialogTitle` "Delete {email}?" · `dialogBody` "This permanently deletes the account with all its tasks, clips and social connections, cancels its Stripe subscription and stops its running jobs and Lives. This can't be undone." · `appStoreNote` "If this user pays through the App Store, the subscription stays active: only the user can cancel it in Apple's settings." · `confirmLabel` "Type {email} to confirm" · `confirm` "Delete permanently" · `deleting` "Deleting..." · `deleted` "{email} was deleted" · `appStoreWarning` "{email} was deleted, but their App Store subscription is still active. Only they can cancel it in Apple's settings." · `errors.CANNOT_DELETE_SELF` "You can't delete your own account from here." · `errors.EMAIL_MISMATCH` "The email you typed doesn't match this account." · `errors.USER_NOT_FOUND` "This user no longer exists. Refresh the page." · `errors.LAST_ADMIN` "You can't delete the last admin." · `errors.STRIPE_CANCEL_FAILED` "Couldn't cancel the Stripe subscription, so the account was not deleted. Try again." · `errors.FORBIDDEN` "You don't have permission to delete accounts." · `errors.generic` "Failed to delete the account."
`es`: traducción fiel (p. ej. `action` "Eliminar cuenta", `confirm` "Eliminar definitivamente"). `de`, `id`, `pt`, `zh`: traducción fiel del `en`.

### `frontend/src/components/admin/admin-delete-user-button.test.tsx` — CREAR
Tests de la sección Tests. Mockea `next/navigation` (`useRouter: () => ({ refresh })`), `sonner` (`toast: { success: vi.fn(), warning: vi.fn() }`) y `fetch` con `vi.stubGlobal`.

### `frontend/src/components/admin/admin-user-card.test.tsx` — MODIFICAR
Agregar `vi.mock("@/components/admin/admin-delete-user-button", () => ({ AdminDeleteUserButton: () => <button type="button">Delete account</button> }))` y un test llamado `"hides delete for the current user"`: con `isCurrentUser={false}` existe el botón "Delete account"; con `isCurrentUser={true}` no existe.

## Muestras reales

| Muestra | Fuente | Contenido (recortado, sin PII) |
|---|---|---|
| 401 de rutas admin | `frontend/src/app/api/admin/users/[id]/admin/route.ts:9` · 17/11/2026 | `{ "error": "Unauthorized" }` status 401 |
| 403 de rutas admin | `frontend/src/app/api/admin/users/[id]/admin/route.ts:15` · 17/11/2026 | `{ "error": "Forbidden" }` status 403 |
| Éxito y errores del DELETE | `docs/specs/007-*.md` (contrato fijado por el orquestador; el servidor aún no existe) · 17/11/2026 | `200 {"deleted":true,"warnings":["APP_STORE_SUBSCRIPTION_ACTIVE"]}`; `400 {"error":"EMAIL_MISMATCH"}`; `409 {"error":"LAST_ADMIN"}` |

## Valores fijados

| Valor | medido / supuesto | Evidencia o riesgo |
|---|---|---|
| Comparación del email: `trim` + `toLowerCase` | medido | `grep -n "confirmed =" frontend/src/components/delete-account-section.tsx` → misma regla |
| Body enviado `{"confirmEmail": confirmation.trim()}` | supuesto | Si 007 compara sensible a mayúsculas, un email con distinta capitalización da `EMAIL_MISMATCH` y se muestra su mensaje: no borra nada por error |
| Códigos de error y warning | supuesto | Fijados por spec 007; si 007 cambia un código cae en `errors.generic` |

## Casos borde

| # | Caso | Se comprueba con |
|---|---|---|
| B1 | Si el email escrito difiere, el submit está deshabilitado y `fetch` no se llama | `./node_modules/.bin/vitest run src/components/admin/admin-delete-user-button.test.tsx -t "keeps confirm disabled until the email matches"` |
| B2 | Si se escribe `"  Person@Example.com "` para `person@example.com`, el submit se habilita | `./node_modules/.bin/vitest run src/components/admin/admin-delete-user-button.test.tsx -t "keeps confirm disabled until the email matches"` |
| B3 | Si responde 200 con `warnings: ["APP_STORE_SUBSCRIPTION_ACTIVE"]`, se llama `toast.warning` y `refresh`, y el diálogo se cierra | `./node_modules/.bin/vitest run src/components/admin/admin-delete-user-button.test.tsx -t "warns about App Store subscriptions"` |
| B4 | Si responde 409 `LAST_ADMIN`, se ve el texto de `errors.LAST_ADMIN`, el diálogo sigue abierto y `refresh` no se llama | `./node_modules/.bin/vitest run src/components/admin/admin-delete-user-button.test.tsx -t "shows translated server errors"` |
| B5 | Si responde 403 `Forbidden`, se ve `errors.FORBIDDEN` | `./node_modules/.bin/vitest run src/components/admin/admin-delete-user-button.test.tsx -t "shows translated server errors"` |
| B6 | Si responde 500 sin JSON o `fetch` rechaza, se ve `errors.generic` | `./node_modules/.bin/vitest run src/components/admin/admin-delete-user-button.test.tsx -t "falls back to a generic error"` |
| B7 | Si la petición está pendiente, submit e input deshabilitados y se ve "Deleting..." | `./node_modules/.bin/vitest run src/components/admin/admin-delete-user-button.test.tsx -t "disables the form while deleting"` |
| B8 | Si `isCurrentUser`, la tarjeta no muestra el botón | `./node_modules/.bin/vitest run src/components/admin/admin-user-card.test.tsx -t "hides delete for the current user"` |
| B9 | Si responde 200 con `warnings: []`, se llama `toast.success` con `users.delete.deleted`, `refresh` una vez, el `fetch` lleva método y body exactos, y el diálogo se cierra | `./node_modules/.bin/vitest run src/components/admin/admin-delete-user-button.test.tsx -t "deletes the user and refreshes"` |

## Lo que NO cambia

| Comportamiento que sigue igual | Se comprueba con |
|---|---|
| Tarjeta: presencia, plan, toggles y guardado | `./node_modules/.bin/vitest run src/components/admin/admin-user-card.test.tsx` → todos pasan |
| Borrado de cuenta propia en Settings | `./node_modules/.bin/vitest run src/components/delete-account-section.test.tsx` → todos pasan |
| Paridad de mensajes en 6 idiomas | `./node_modules/.bin/vitest run src/i18n/messages.test.ts` → todos pasan |

## Criterios de aceptación

| # | Tiene que cumplirse | Se comprueba con | Estado |
|---|---|---|---|
| 1 | Tests del botón pasan (B1-B7 y B9) | `./node_modules/.bin/vitest run src/components/admin/admin-delete-user-button.test.tsx` → 0 failed | ❌ |
| 2 | Tests de la tarjeta pasan, incluido B8 | `./node_modules/.bin/vitest run src/components/admin/admin-user-card.test.tsx` → 0 failed | ❌ |
| 3 | Paridad i18n | `./node_modules/.bin/vitest run src/i18n/messages.test.ts` → 0 failed | ❌ |
| 4 | Tipos limpios | `./node_modules/.bin/tsc --noEmit` → sin salida, exit 0 | ❌ |
| 5 | Las 6 locales tienen `users.delete.errors.LAST_ADMIN` | `grep -l '"LAST_ADMIN"' messages/*/admin.json \| wc -l` → `6` | ❌ |

## Tests

Obligatorios (acción destructiva de admin, seguridad). En `admin-delete-user-button.test.tsx`: B1-B7 y B9, con los nombres de test exactos de la tabla de casos borde, verificando además que el `fetch` va a `/api/admin/users/user-1` con `method: "DELETE"` y body `{"confirmEmail":"person@example.com"}`. En `admin-user-card.test.tsx`: B8.

## FUERA de alcance

- Servidor: `frontend/src/app/api/admin/users/[id]/route.ts` y cualquier lógica de borrado (spec 007).
- `admin/page.tsx`, otras secciones de `/admin`, `AdminUserToggle`, `LegacyHdToggle`, `delete-account-section.tsx`.
- Specs 004-007 en paralelo y sus archivos.
- Commits.

## Supuestos

- Toast (sonner) para el resultado: la tarjeta desaparece tras `router.refresh()`, así que un mensaje dentro de ella no se vería; el `Toaster` ya está montado globalmente.
- El aviso de App Store se muestra siempre en el diálogo: la tarjeta no sabe con certeza si la suscripción de Apple sigue activa; el warning del servidor lo confirma después.
- Traducciones de de/id/pt/zh hechas por el implementador: textos de UI de admin, bajo impacto, la paridad la vigila `messages.test.ts`.

## Preguntas que bloquean

ninguna

## Aclaraciones

ninguna
