# 002 — Hub del editor (`/editor`)

Fecha: 17/11/2026 · Slice: S1-B · Estado: APROBADO (17/11/2026)

## Objetivo

El hub `/editor` ya escrito (sin commit) cumple este contrato y sus casos borde quedan cubiertos por tests que pasan.

## Contexto mínimo

Next.js + next-intl en `frontend/`. El hub lista las generaciones del usuario (`fetchGenerations()` → `GET /api/tasks/`) y abre el estudio existente `/tasks/{id}/edit`. El código ya existe: tu trabajo es verificarlo contra este contrato, agregar los tests de casos borde que faltan y corregir solo lo que no cumpla. `app-shell.tsx` tiene además cambios de heartbeat de presencia que pertenecen al spec 003: no los toques. `pnpm` no está en el PATH: desde `frontend/` usa `./node_modules/.bin/vitest` y `./node_modules/.bin/tsc`.

## Cambios, archivo por archivo

### `frontend/src/app/editor/layout.tsx` — CREAR (ya existe)
Exporta `metadata = noIndexMetadata` (de `@/lib/seo`) y un layout default que envuelve `children` en `<AppShell>`. Nada más.

### `frontend/src/app/editor/page.tsx` — CREAR (ya existe)
Client component, namespace `editor`. Reglas, en este orden de evaluación:
1. Mientras `useSession().isPending` o la carga está en curso → `<PageLoading />`.
2. Sin `session.user.id` → no llama a `fetchGenerations`; muestra `hub.title`, `hub.signInDescription` y un link `hub.signIn` con `href="/sign-in"`.
3. Si `fetchGenerations()` lanza → `<PageError>` con `message` = `error.message` si es `Error`, si no `t("errors.load")`; `retry` vuelve a llamar a `fetchGenerations()`.
4. Lista editable = generaciones con `status === "completed"` **y** `clips_count > 0`, en el orden recibido.
5. Lista vacía → bloque con `hub.emptyTitle`, `hub.emptyDescription` y link `hub.library` a `/library`.
6. Cada ítem: título `source_title`, o `editPage.untitled` si viene vacío o `null`; línea `hub.clipCount` + fecha `created_at` con `toLocaleDateString(locale)`; link `hub.open` con `href="/tasks/{id}/edit"`.
7. La `<section>` que contiene la lista (o el vacío) lleva `data-tour="editor-hub-list"`; se monta `<FeatureTourHost enabled busy={isLoading} onlyTours={["editor-hub"]} />`.

### `frontend/src/app/editor/page.test.tsx` — CREAR (ya existe, ampliar)
Conserva el test actual y agrega uno por cada caso B1–B6 de "Casos borde".

### `frontend/src/lib/feature-tours.ts` (+ `feature-tours.test.ts`) — MODIFICAR
Entrada `{ id: "editor-hub", releasedAt: "2026-11-13T00:00:00Z", steps: [{ target: "editor-hub-list", message: "choose", side: "top" }] }`, ubicada entre `live-streaming` y `workflows`. El test de orden incluye `editor-hub` entre `live-streaming` y `account-settings`.

### `frontend/messages/{de,en,es,id,pt,zh}/{editor,shell,tours}.json` — MODIFICAR
`editor.json`: objeto `hub` con `title, description, signInDescription, signIn, readyTitle, emptyTitle, emptyDescription, library, open, clipCount`. `shell.json`: `nav.editor` y `palette.editorHint`. `tours.json`: `editor-hub.choose.title` y `editor-hub.choose.body`. Mismas claves y mismos placeholders en los 6 idiomas. `hub.clipCount` pasa a plural ICU en los 6 idiomas (en: `"{count, plural, one {# clip} other {# clips}}"`; los demás con sus formas, igual que `analytics.json`/`billing.json`).

### `frontend/src/components/app/app-shell.tsx` (+ `app-shell.test.tsx`) — MODIFICAR (solo hunks del editor)
`NAV` incluye `{ href: "/editor", labelKey: "editor", icon: Scissors, match: (p) => p.startsWith("/editor"), mobile: false }` después de `library`; el tipo `labelKey` admite `"editor"`. La command palette incluye `{ id: "editor", label: t("nav.editor"), hint: t("palette.editorHint"), href: "/editor", icon: Scissors }` después de `library`. Test: link "Editor" con `href="/editor"`.

## Muestras reales

| Muestra | Fuente | Contenido (recortado, sin PII) |
|---|---|---|
| Ítem de `GET /api/tasks/` | `backend/src/repositories/task_repository.py:513-534` (serializador de `get_user_tasks`) · 17/11/2026 | `{"id","user_id","source_id","source_title","source_type","status","clips_count","created_at","updated_at", ...}` envuelto en `{"tasks": [...], "total": n}` (`backend/src/api/routes/tasks.py:494`) |
| `source_title` nulo | mismo archivo, línea 196: `s.title as source_title` (columna de `sources`, puede ser `NULL`) · 17/11/2026 | `"source_title": null` |
| Error HTTP | `frontend/src/lib/generations.ts:22` · 17/11/2026 | `throw new Error("Failed to fetch tasks: 500")` |

## Valores fijados

| Valor | medido / supuesto | Evidencia o riesgo |
|---|---|---|
| `releasedAt` del tour = `2026-11-13T00:00:00Z` | medido | `git diff frontend/src/lib/feature-tours.ts` → `releasedAt: "2026-11-13T00:00:00Z"` |
| Filtro editable: `status === "completed" && clips_count > 0` | medido | `grep -n 'status === "completed"' frontend/src/app/editor/page.tsx` → 1 línea |
| Línea base de los 10 archivos de test del S1 = 63 passed | medido | comando del criterio 6 → `Tests  63 passed (63)` (17/11/2026; el orquestador reportó 67 con otro set de archivos) |

## Casos borde

| # | Caso | Se comprueba con |
|---|---|---|
| B1 | Si `fetchGenerations` resuelve `[]` o solo generaciones no editables, se ve "No clips are ready yet" y un link "Go to library" a `/library`, sin ningún link "Open editor" | `vitest run src/app/editor/page.test.tsx` |
| B2 | Si `fetchGenerations` rechaza con `Error("Failed to fetch tasks: 500")`, se ve un `role="alert"` con ese texto; al pulsar el botón de reintento se llama de nuevo a `fetchGenerations` y, si resuelve, aparece la lista | `vitest run src/app/editor/page.test.tsx` |
| B3 | Si no hay sesión, no se llama a `fetchGenerations` y hay un link "Sign in" a `/sign-in` | `vitest run src/app/editor/page.test.tsx` |
| B4 | Si `source_title` es `null` o `""`, el ítem muestra "Untitled generation" | `vitest run src/app/editor/page.test.tsx` |
| B5 | Si la lista tiene ítems o está vacía, en ambos casos el DOM contiene un elemento con `data-tour="editor-hub-list"` | `vitest run src/app/editor/page.test.tsx` |
| B6 | Si `clips_count` es 1, el ítem muestra "1 clip" (no "1 clips"); con 3 muestra "3 clips" | `vitest run src/app/editor/page.test.tsx` |

## Lo que NO cambia

| Comportamiento que sigue igual | Se comprueba con |
|---|---|
| Heartbeat y backoff de presencia en `app-shell.tsx` (spec 003) | `vitest run src/components/app/app-shell.test.tsx` → passed |
| Orden y elegibilidad del resto de tours | `vitest run src/lib/feature-tours.test.ts` → passed |
| Paridad de catálogos de mensajes en todos los namespaces | `vitest run src/i18n/messages.test.ts` → 2 passed |
| Estudio `/tasks/{id}/edit` intacto | `git diff --stat -- frontend/src/app/tasks` → vacío |

## Criterios de aceptación

| # | Tiene que cumplirse | Se comprueba con | Estado |
|---|---|---|---|
| 1 | Tests del hub, tours, shell e i18n pasan | `cd frontend && ./node_modules/.bin/vitest run src/app/editor/page.test.tsx src/lib/feature-tours.test.ts src/components/app/app-shell.test.tsx src/i18n/messages.test.ts` → 0 failed | ❌ |
| 2 | `page.test.tsx` tiene al menos 7 tests (actual + B1–B6) | `grep -c '^it(' frontend/src/app/editor/page.test.tsx` → `>= 7` | ❌ |
| 3 | Layout es noindex | `grep -c 'metadata = noIndexMetadata' frontend/src/app/editor/layout.tsx` → `1` | ❌ |
| 4 | Link del ítem va al estudio | `grep -c 'href={`/tasks/${generation.id}/edit`}' frontend/src/app/editor/page.tsx` → `1` | ❌ |
| 5 | Tipos sin errores | `cd frontend && ./node_modules/.bin/tsc --noEmit; echo $?` → `0` | ❌ |
| 6 | Suite S1 sin regresiones | `cd frontend && ./node_modules/.bin/vitest run src/components/app/app-shell.test.tsx src/lib/feature-tours.test.ts src/lib/maintenance.test.ts src/middleware.test.ts src/app/api/admin/maintenance src/app/editor/page.test.tsx src/app/template.test.tsx src/components/admin/admin-presence-provider.test.tsx src/components/admin/maintenance-settings.test.tsx src/lib/user-presence.test.ts` → `>= 69 passed` (63 + B1–B6), 0 failed | ❌ |

## Tests

Componente de UI con lógica de filtrado (qué generaciones son editables) y control de acceso por sesión: tests unitarios en `frontend/src/app/editor/page.test.tsx` con `fetchGenerations` y `useSession` mockeados (patrón ya presente en el archivo), un test por caso B1–B6. Textos en inglés vienen de `messages/en` vía `src/test/setup.ts`.

## FUERA de alcance

- Los hunks de heartbeat/backoff/`getPresenceRetryDelay` en `app-shell.tsx` y `app-shell.test.tsx` (spec 003).
- Mantenimiento del sitio, `middleware.ts`, Prisma, `init.sql`, `api/admin/maintenance` (spec 001).
- El estudio `/tasks/{id}/edit` y `frontend/src/lib/generations.ts`.
- Paginación, búsqueda, miniaturas o ítem del editor en la barra móvil (`mobile: false` se queda).
- Traducir el mensaje técnico de error de `fetchGenerations`.
- Cualquier otra clave de texto distinta de `hub.clipCount`.
- Commits.

## Supuestos

- El texto de error crudo (`Failed to fetch tasks: 500`) se muestra tal cual: es el mismo patrón de `library/page.tsx`, que usa la misma función.
- Sin captura en vivo de `/api/tasks/`: la forma sale del serializador del backend, que ya consume `library` en producción; no hay Docker ni BD en este slice.
- `FeatureTourHost` se mockea en los tests de página: su lógica ya tiene tests propios.

## Preguntas que bloquean

ninguna

## Aclaraciones

- P1 ("1 clips") → Joshua 17/11/2026: A, plural ICU en 6 idiomas + test → cambió la sección `messages`, se agregó B6, criterios 2 y 6.
