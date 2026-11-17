# 001 — Mantenimiento global y por sección (solo UI)

Fecha: 17/11/2026 · Slice: S1-A · Estado: APROBADO (17/11/2026)

## Objetivo

El código de mantenimiento ya escrito (sin commit) cumple este contrato, con un test por cada caso borde de la tabla.

## Contexto mínimo

Next.js App Router en `frontend/src/app`. Next 15 solo carga el middleware desde `frontend/src/middleware.ts` (carpeta padre de `appDir`); el archivo vive hoy en `frontend/middleware.ts` y por eso nunca corre. Una vez movido, pone `x-pathname` en toda request; `src/app/template.tsx` (Server Component) lee ese header, consulta la tabla `site_maintenance` y muestra `<MaintenanceNotice>` en vez de la página. Los admins nunca ven el aviso. `/admin` tiene los switches, que llaman a `PATCH /api/admin/maintenance/[key]`. Trabajo de verificación: NO reescribas lo que ya cumple; agrega tests faltantes y corrige solo lo que falle. `pnpm` no está en el PATH: usa `./node_modules/.bin/vitest` y `./node_modules/.bin/tsc` desde `frontend/`.

## Cambios, archivo por archivo

### `frontend/middleware.ts` → `frontend/src/middleware.ts` — MOVER
`git mv frontend/middleware.ts frontend/src/middleware.ts`, contenido sin cambios salvo una línea: `config.matcher` pasa de `"/:path*"` a `"/((?!api/upload|api/fonts/upload).*)"` (esas dos rutas leen el body crudo de hasta 4 GB; con middleware Next lo clona y lo corta en 10 MB). En `frontend/src/middleware.test.ts` el import pasa de `../middleware` a `./middleware`; agregar los tests B14 y B15. Ningún otro archivo importa `middleware`.

### `frontend/src/lib/maintenance.ts` — MODIFICAR (solo si falla un caso)
Contrato: `MAINTENANCE_SECTION_KEYS` = create, live, library, social, analytics, agents, api, settings, editor (en ese orden); `MAINTENANCE_SETTING_KEYS` = `["global", ...secciones]`. `isMaintenanceBypassPath(p)` es `true` solo si `p` es exactamente `/sign-in`, `/forgot-password` o `/reset-password`. `getMaintenanceSections(p)`: `null` → `[]`; `/editor[/…]` o `/tasks/<id>/edit[/…]` → `["editor"]`; `/` o `/create[/…]` → `["create"]`; `/live` → `["live"]`; `/library`, `/list`, `/tasks` → `["library"]`; `/settings/social`, `/social` → `["social"]`; `/settings/api-keys` → `["api","agents"]`; `/api-keys` → `["api"]`; `/analytics` → `["analytics"]`; `/agents` → `["agents"]`; resto de `/settings` → `["settings"]`; cualquier otra ruta (incluida `/admin`) → `[]`. `shouldShowMaintenance({globalEnabled, sectionEnabled, pathname, isAdmin, isAuthenticated})` = `(globalEnabled || (sectionEnabled && !(pathname === "/" && !isAuthenticated))) && !isAdmin && !isMaintenanceBypassPath(pathname)`.

### `frontend/src/app/template.tsx` — MODIFICAR
Orden: (1) ruta bypass → `children` sin tocar BD; (2) `findMany` de `global` + secciones de la ruta; si lanza: `console.error` y `settings=[]`; (3) global activo = `process.env.MAINTENANCE_MODE === "true"` o fila `global` con `enabled`; sección activa = primera de `getMaintenanceSections` con fila `enabled`; (4) nada activo → `children` sin llamar a `getServerSession`; (5) si no, sesión y `shouldShowMaintenance`; si `getServerSession` lanza: `console.error`, sesión = `null` (anónimo, no admin) y se sigue con `shouldShowMaintenance` (cambio requerido, B13); (6) aviso con `section="global"` si global activo, si no la sección activa.

### `frontend/src/app/template.test.tsx`, `frontend/src/lib/maintenance.test.ts`, `frontend/src/app/api/admin/maintenance/[key]/route.test.ts` — MODIFICAR
Agregar un test por cada caso borde B1–B13 que hoy no tenga test. No borrar ni debilitar tests existentes.

### `frontend/src/app/api/admin/maintenance/[key]/route.ts` — MODIFICAR (solo si falla un caso)
`PATCH`: sin `session.user.id` → 401 `{error:"Unauthorized"}`; `is_admin` falso → 403; key fuera de `MAINTENANCE_SETTING_KEYS` → 404; body que no sea objeto JSON con exactamente la clave `enabled` booleana → 400; `updateMany({where:{key}, data:{enabled, updated_by: session.user.id}})` con `count === 0` → 404; éxito → 200 `{setting:{key,enabled}}`; cualquier excepción → 500 `{error:"Internal server error"}`. Validación 401/403/404 antes de leer el body.

## Muestras reales

no aplica: las únicas entradas son el header `x-pathname` que escribe nuestro propio `middleware.ts` y el body `{enabled:boolean}` que envía nuestro `maintenance-settings.tsx`; no hay datos de un sistema externo.

## Valores fijados

| Valor | medido / supuesto | Evidencia o riesgo |
|---|---|---|
| 10 claves sembradas, todas `false` | medido | `grep -c "', false)" frontend/prisma/migrations/20261113130000_add_site_maintenance/migration.sql` → `10` |
| `key VARCHAR(64)`, `updated_by VARCHAR(36)` FK a `users(id)` `ON DELETE SET NULL` | medido | `grep -n "VARCHAR\|REFERENCES" frontend/prisma/migrations/20261113130000_add_site_maintenance/migration.sql` → 2 líneas `VARCHAR`, 1 `REFERENCES "users"` |
| Migración idempotente | medido | `grep -c "IF NOT EXISTS\|ON CONFLICT" frontend/prisma/migrations/20261113130000_add_site_maintenance/migration.sql` → `3` |
| En `init.sql`, `CREATE TABLE users` (línea 8) va antes de `CREATE TABLE site_maintenance` (línea 403) | medido | `grep -n "CREATE TABLE users\|CREATE TABLE site_maintenance" init.sql` → `8:` y `403:` |
| Paridad de claves de `maintenance.json` (16) y `admin.json#maintenance` (18) en de, en, es, id, pt, zh | medido | comando del criterio 4 → `OK` |
| `NEXT_PUBLIC_LANDING_ONLY_MODE=false` en local: activar el middleware no enciende el modo landing-only | medido | `grep -n '^NEXT_PUBLIC_LANDING_ONLY_MODE' .env` → `189:…=false`; en producción no medido (riesgo: si vale `true` el sitio pasa a landing-only; se revisa en S5) |
| Línea base: 5 archivos de este spec → 31 passed; 10 archivos de test del S1 → 63 passed | medido | comandos de los criterios 1 y 5 al 17/11/2026 → `31 passed`, `63 passed` |

## Casos borde

| # | Caso | Se comprueba con |
|---|---|---|
| B1 | Si global está activo y la ruta es `/sign-in`, `/forgot-password` o `/reset-password`, se renderiza `children` y no se consulta la BD | `src/app/template.test.tsx` |
| B2 | Si `findMany` lanza, se registra con `console.error` y se renderiza `children` (falla en abierto) | `src/app/template.test.tsx` |
| B3 | Si `MAINTENANCE_MODE=true` y no hay filas activas, un no-admin ve el aviso con `section="global"` | `src/app/template.test.tsx` |
| B4 | Si global y la sección de la ruta están activos, el aviso lleva `section="global"` | `src/app/template.test.tsx` |
| B5 | Si solo la sección `create` está activa y la ruta es `/admin`, se renderiza `children`; si global está activo y la ruta es `/admin`, un no-admin ve el aviso | `src/app/template.test.tsx` |
| B6 | Si la ruta es `/` sin sesión y solo `create` está activa, se ve la landing; con sesión no-admin, se ve el aviso `create` | `src/lib/maintenance.test.ts` + `src/app/template.test.tsx` |
| B7 | Si la ruta es `/settings/api-keys` y solo `agents` está activa, el aviso lleva `section="agents"` | `src/app/template.test.tsx` |
| B8 | Si `library` está activa y la ruta es `/tasks/t1/edit`, se renderiza `children` (el editor solo lo bloquea `editor`) | `src/app/template.test.tsx` |
| B9 | Si `x-pathname` falta (`null`) y global está activo, un no-admin ve el aviso (falla en cerrado) | `src/lib/maintenance.test.ts` |
| B10 | Si no hay nada activo, `getServerSession` no se llama | `src/app/template.test.tsx` |
| B11 | Si el body del PATCH es JSON inválido o un array, responde 400 sin llamar a `updateMany` | `src/app/api/admin/maintenance/[key]/route.test.ts` |
| B12 | Si `updateMany` lanza, responde 500 `{error:"Internal server error"}` | `src/app/api/admin/maintenance/[key]/route.test.ts` |
| B14 | Si la request trae un header `x-pathname: /sign-in` falso hacia `/create`, el middleware lo sobrescribe con `/create` | `src/middleware.test.ts` |
| B15 | Si la request es a `/api/upload` o `/api/fonts/upload`, el middleware no corre: `config.matcher` las excluye `/api/upload` y `/api/fonts/upload` y sigue cubriendo `/create`, `/sign-in` y `/api/tasks` | `src/middleware.test.ts` (compara `config.matcher` con el string exacto) + criterio 7 |
| B13 | Si `getServerSession` lanza con global activo, se llama `console.error` y se ve el aviso `section="global"` (no `error.tsx`) | `src/app/template.test.tsx` |

## Lo que NO cambia

| Comportamiento que sigue igual | Se comprueba con |
|---|---|
| Landing-only mode sigue redirigiendo y dejando pasar el unsubscribe | `./node_modules/.bin/vitest run src/middleware.test.ts` → `5 passed` (los 3 existentes intactos + B14 + B15) |
| `MaintenanceSettings` muestra 10 switches y bloquea global si el entorno lo fuerza | `./node_modules/.bin/vitest run src/components/admin/maintenance-settings.test.tsx` → `3 passed` |
| Clave `users.presenceUnavailable` de `admin.json` (otro spec) intacta | `grep -c presenceUnavailable frontend/messages/*/admin.json` → `1` en cada uno de los 6 |
| `/api/*` no pasa por el aviso (mantenimiento solo de UI) | `grep -c "x-pathname" frontend/src/app/api/admin/maintenance/[key]/route.ts` → `0` |

## Criterios de aceptación

| # | Tiene que cumplirse | Se comprueba con | Estado |
|---|---|---|---|
| 1 | Los 5 archivos de test pasan con más tests que la línea base | desde `frontend/`: `./node_modules/.bin/vitest run src/lib/maintenance.test.ts src/app/template.test.tsx "src/app/api/admin/maintenance/[key]/route.test.ts" src/components/admin/maintenance-settings.test.tsx src/middleware.test.ts` → `5 passed`, tests > 31, 0 failed | ❌ |
| 2 | Cada caso B1–B15 tiene un test que lo nombra | `grep -ohE "\"B[0-9]+:" frontend/src/app/template.test.tsx frontend/src/lib/maintenance.test.ts "frontend/src/app/api/admin/maintenance/[key]/route.test.ts" frontend/src/middleware.test.ts \| sort -u \| wc -l` → `15` | ❌ |
| 3 | Tipos sin errores | desde `frontend/`: `./node_modules/.bin/tsc --noEmit` → exit 0 | ❌ |
| 4 | Paridad de claves en 6 idiomas | desde `frontend/`: `python3 -c "import json;k=lambda d,p='':sorted(sum([k(v,p+x+'.') if isinstance(v,dict) else [p+x] for x,v in d.items()],[]));L='de en es id pt zh'.split();m=[k(json.load(open(f'messages/{l}/maintenance.json'))) for l in L];a=[k(json.load(open(f'messages/{l}/admin.json'))['maintenance']) for l in L];print('OK' if all(x==m[0] for x in m) and all(x==a[0] for x in a) else 'FAIL')"` → `OK` | ❌ |
| 6 | Next registra el middleware en el build | desde `frontend/`: `./node_modules/.bin/next build` (exit 0) y luego `node -e "const m=require('./.next/server/middleware-manifest.json');console.log(Object.keys(m.middleware).length)"` → `1` | ❌ |
| 7 | El middleware compilado no corre en uploads | desde `frontend/`, tras el build: `node -e "const m=require('./.next/server/middleware-manifest.json');const r=new RegExp(Object.values(m.middleware)[0].matchers[0].regexp);console.log(['/api/upload','/api/fonts/upload','/create','/sign-in','/api/tasks'].map(x=>r.test(x)).join(','))"` → `false,false,true,true,true` | ❌ |
| 5 | Todos los archivos de test del S1 en el árbol de trabajo siguen verdes | desde `frontend/`: `./node_modules/.bin/vitest run $(git status --porcelain -uall \| grep -E '\.test\.tsx?$' \| awk '{print $2}' \| sed 's#^frontend/##')` → `10 passed (10)`, 0 failed | ❌ |

## Tests

Obligatorios (lógica de negocio + control de acceso admin): unitarios con Vitest para `maintenance.ts`, `template.tsx` y `route.ts`, con mocks de `next/headers`, `@/lib/prisma`, `@/server/session` y `@/server/prisma` igual que los tests existentes. Cada test nuevo lleva el id del caso en el nombre, por ejemplo `it("B4: global wins over section", …)`.

## FUERA de alcance

- Bloquear `/api/*` durante mantenimiento (deuda anotada, decisión de Joshua).
- Presencia de usuarios, `users.presenceUnavailable`, `admin-presence-provider.tsx`, `user-presence.ts`, `feature-tours`, `app-shell`, `editor/` y los demás `messages/*/{editor,shell,tours}.json`: son de los specs 002 y 003.
- Diseño visual de `maintenance-notice.tsx` y de `maintenance-settings.tsx`.
- Ejecutar migraciones, tocar la BD o Docker, hacer commit o push.
- Reescribir o refactorizar código que ya cumple el contrato.
- Cambiar la lógica del modo landing-only o el `matcher` más allá de la línea indicada. Allowlist de RevenueCat y `PUBLIC_FILE` en `/api` quedan para S5.

## Supuestos

- El bypass es por ruta exacta: no existen subrutas bajo `/sign-in`, `/forgot-password` ni `/reset-password` (`ls frontend/src/app/{sign-in,forgot-password,reset-password}` solo muestra `layout.tsx` y `page.tsx`), así que no hace falta prefijo.
- Falla en abierto ante error de BD es la decisión aprobada en GATE 1; no se cambia.
- `whileUnderMaintenance` existe en `maintenance.json` pero ningún componente lo usa hoy; se deja (paridad intacta, sin impacto).

## Preguntas que bloquean

ninguna

## Aclaraciones

- P1 (auth caída con mantenimiento activo) → Joshua 17/11/2026: A, capturar, tratar como anónimo y mostrar el aviso → cambió `template.tsx` paso (5) y B13.
- Revisión ronda 1 (17/11/2026): verifier CRÍTICO + security MEDIO, el middleware no se carga → Joshua: mover a `frontend/src/middleware.ts` → se agregó la sección MOVER, B14 y el criterio 6.
- Revisión ronda 2 (17/11/2026): security ALTO, uploads >10 MB truncados y 401 tardío con el middleware activo → Joshua: excluir solo `/api/upload` y `/api/fonts/upload` del matcher → B15 y criterio 7.
