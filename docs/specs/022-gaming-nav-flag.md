# 022 — Gaming: flag, navegación y página `/gaming`

Fecha: 19/11/2026 · Slice: S1 de 9 del plan `021-gaming-module-plan` · Estado: APROBADO (GATE 2, 19/11/2026)

## Objetivo

El flag `gaming` existe sembrado (web `false`, iOS `false`, admins pasan), sale en /admin > Feature Flags, y solo quien lo tiene encendido ve "Gaming" debajo de "En vivo" (barra lateral y ⌘K) y la página `/gaming`; los demás reciben "Page not found".

## Contexto mínimo

Diseño en `docs/specs/021-gaming-module-plan.md`. Flags: `backend/src/feature_flags.py` (`DEFAULT_FLAGS`, `is_enabled`, `evaluated_flags`, cache 15 s); `GET /feature-flags` devuelve `{"platform", "flags": {key: bool}}`, proxied en `frontend/src/app/api/feature-flags/route.ts` (401 sin sesión); hoy ningún componente lo consume. Las migraciones `backend/src/migrations/sql/*.sql` se aplican en orden al arrancar el API. /admin lista las filas de `feature_flags` con `prisma.featureFlag.findMany` (sin lista fija): sembrar la fila basta. Binarios en `frontend/node_modules/.bin` (sin `pnpm` en el PATH). Producción lee este árbol: prohibido `git stash`/`checkout`/`reset`; sin commits. `\|` en tablas es el escape de `|`.

## Cambios, archivo por archivo

### `backend/src/migrations/sql/20261119_0002_gaming_flag.sql` — CREAR
Comentario de 2 líneas (módulo en construcción, solo admins) y un `INSERT INTO feature_flags (key, description, web_enabled, ios_enabled, admins_bypass) VALUES ('gaming', '<desc>', false, false, true) ON CONFLICT (key) DO NOTHING;` con el formato de `20261107_0001_tiktok_publishing_flag.sql`. `<desc>` exacto: `Gaming module at /gaming: facecam on top, gameplay below, 9:16. Admins only while it is built. Turn on per platform when it opens to users.`

### `init.sql` — MODIFICAR
Tras el INSERT de `tiktok_publishing` (l.395-402), el mismo INSERT de `gaming` sin `ON CONFLICT`, con comentario de una línea.

### `backend/src/feature_flags.py` — MODIFICAR
`GAMING = "gaming"` junto a `TIKTOK_PUBLISHING`; en `DEFAULT_FLAGS`, `GAMING: FeatureFlag(GAMING)` (apagado, `admins_bypass=True`). Sin cambios de lógica. Sin ruta nueva: cada ruta futura `/gaming/*` llama `is_enabled(db, GAMING, platform=client_platform(request), user_id=<id de la sesión>)` y devuelve 403 antes de leer el body o tocar la BD.

### `frontend/src/lib/feature-flags.ts` — CREAR (sin `"use client"`, lo importa el servidor)
- `export type FeatureFlags = Record<string, boolean>;`
- `export function parseFeatureFlags(data: unknown): FeatureFlags` — si `data.flags` es objeto plano, copia solo las claves cuyo valor es booleano; cualquier otra forma devuelve `{}`.
- `export function isFeatureOn(flags: FeatureFlags | null | undefined, key: string): boolean` — `true` solo si `flags?.[key] === true`.

### `frontend/src/hooks/use-feature-flags.ts` — CREAR (`"use client"`)
- `export function useFeatureFlags(enabled = true): FeatureFlags | null` — `null` mientras carga o con `enabled` falso. Promesa a nivel de módulo, como `use-social-access.ts`: `fetch("/api/feature-flags", { cache: "no-store" })`. Respuesta OK → `parseFeatureFlags(json)`, cacheada para la carga de página. No-OK, JSON inválido o rechazo → `{}` y se descarta la promesa (el siguiente montaje reintenta).
- `export function resetFeatureFlagsCache(): void` — vacía la promesa (para tests).

### `frontend/src/components/app/app-shell.tsx` — MODIFICAR
- Import `Gamepad2` de `lucide-react`; `useFeatureFlags` e `isFeatureOn`.
- `NavItem`: `labelKey` suma `"gaming"`; campo nuevo `flag?: "gaming"` con comentario de una línea.
- `NAV`: tras `/live`, `{ href: "/gaming", labelKey: "gaming", icon: Gamepad2, match: (p) => p.startsWith("/gaming"), flag: "gaming" }` (sin `mobile: false`: aparece también en la barra inferior móvil, decisión de Joshua en GATE 2).
- `AppShell`: `const flags = useFeatureFlags(Boolean(user));`; el filtro de `nav` (l.144) queda `(!item.social || socialAccess === true) && (!item.flag || isFeatureOn(flags, item.flag))`.
- `CommandPalette`: `const flags = useFeatureFlags(open);`; tras la entrada `live` (l.584), `...(isFeatureOn(flags, "gaming") ? [{ id: "gaming", label: t("nav.gaming"), hint: t("palette.gamingHint"), href: "/gaming", icon: Gamepad2 }] : [])`; `flags` entra en las dependencias del `useMemo`.

### `frontend/src/app/gaming/layout.tsx` y `page.tsx` — CREAR (componentes de servidor)
- `layout.tsx`: `export const metadata = noIndexMetadata;`. `async` default: `getServerSession()`; sin usuario → `notFound()`. Con usuario: `fetchBackend("/feature-flags", { method: "GET", userId, cache: "no-store" })`; permitido solo si `response.ok` y `isFeatureOn(parseFeatureFlags(await response.json()), "gaming")`. Error de sesión, red o JSON → no permitido. `notFound()` se llama fuera de cualquier `try` (calcular `allowed` dentro, decidir fuera). Permitido → `<AppShell>{children}</AppShell>`. El gate en el layout cubre cada página futura `/gaming/*`.
- `page.tsx`: `getTranslations("shell")`; `<main className="mx-auto max-w-3xl px-4 py-10">` con `<h1 className="font-display text-3xl font-bold tracking-tight">{t("nav.gaming")}</h1>` y `<p className="mt-3 text-sm text-muted-foreground">{t("gaming.intro")}</p>`. Sin botones, enlaces, inputs ni controles. No es placeholder en sentido R4: no simula funcionar y dice que está en construcción.

### `frontend/messages/{de,en,es,id,pt,zh}/shell.json` — MODIFICAR
`nav.gaming` tras `nav.live`, `palette.gamingHint` tras `palette.liveHint`, objeto nuevo `gaming.intro`. Textos exactos:

| Locale | `nav.gaming` | `palette.gamingHint` | `gaming.intro` |
|---|---|---|---|
| en | Gaming | Facecam above gameplay in 9:16 · in development | This module will turn gameplay recordings into 9:16 clips with the facecam on top and the gameplay below. It is being built, and only admins can see it for now. There is nothing to use here yet. |
| es | Gaming | Cámara arriba y gameplay abajo en 9:16 · en desarrollo | Este módulo convertirá grabaciones de juego en clips 9:16 con la cámara arriba y el gameplay abajo. Está en construcción y por ahora solo lo ven los administradores. Aún no hay nada que usar aquí. |
| de | Gaming | Facecam über dem Gameplay in 9:16 · in Entwicklung | Dieses Modul macht aus Gameplay-Aufnahmen 9:16-Clips mit der Facecam oben und dem Gameplay unten. Es befindet sich im Aufbau und ist vorerst nur für Admins sichtbar. Hier gibt es noch nichts zu bedienen. |
| pt | Gaming | Facecam acima do gameplay em 9:16 · em desenvolvimento | Este módulo vai transformar gravações de gameplay em clipes 9:16 com a facecam em cima e o gameplay embaixo. Ele está em construção e, por enquanto, só administradores o veem. Ainda não há nada para usar aqui. |
| id | Gaming | Facecam di atas gameplay dalam 9:16 · dalam pengembangan | Modul ini akan mengubah rekaman gameplay menjadi klip 9:16 dengan facecam di atas dan gameplay di bawah. Modul ini sedang dibangun dan untuk sementara hanya terlihat oleh admin. Belum ada yang bisa digunakan di sini. |
| zh | 游戏 | 摄像头在上、游戏画面在下的 9:16 · 开发中 | 该模块将把游戏录像制作成摄像头在上、游戏画面在下的 9:16 片段。它正在开发中，目前仅管理员可见。这里暂时还没有可用的功能。 |

### Tests — MODIFICAR `backend/tests/unit/test_feature_flag_evaluation.py`, `backend/tests/integration/test_feature_flags.py`, `frontend/src/components/app/app-shell.test.tsx`; CREAR `frontend/src/lib/feature-flags.test.ts`, `frontend/src/app/gaming/gaming.test.tsx`
Ver "Tests".

## Muestras reales

| Muestra | Fuente | Contenido (recortado, sin PII) |
|---|---|---|
| Proxy sin sesión | `curl -s -w '%{http_code}' http://localhost:3107/api/feature-flags` · 19/11/2026 | `{"error":"Unauthorized"}401` |
| Forma de `GET /feature-flags` (ruta real contra Postgres) | `backend/tests/integration/test_feature_flags.py:179` y `backend/src/api/routes/feature_flags.py` · 19/11/2026 | `{"platform": "web", "flags": {"tiktok_publishing": False, "workflows": False}}` |
| Ruta inexistente hoy en producción | `curl -s -w '%{http_code}' http://localhost:3107/no-such-page-xyz` · 19/11/2026 | HTTP `200` con `Page not found` y marcador `NEXT_HTTP_ERROR_FALLBACK;404` (igual para `/gaming` hoy) |

## Valores fijados

| Valor | medido / supuesto | Evidencia o riesgo |
|---|---|---|
| Cache de flags en backend 15 s | medido | `grep -n "CACHE_TTL_SECONDS =" backend/src/feature_flags.py` → `CACHE_TTL_SECONDS = 15.0` |
| Icono `Gamepad2` disponible (lucide-react 0.532.0) | medido | `ls frontend/node_modules/lucide-react/dist/esm/icons \| grep gamepad` → `gamepad-2.js`, `gamepad.js` |
| Siguiente migración `20261119_0002` | medido | `ls backend/src/migrations/sql \| tail -1` → `20261119_0001_live_remove_gaming_output_format.sql` |
| Baselines: backend unit `24 failed, 2748 passed, 4 skipped`; vitest `1115 passed`, 138 archivos; tsc 0; eslint 0 | medido | Medido por el orquestador el 19/11/2026; hoy `pytest ... tests/unit/test_feature_flag_evaluation.py` → `21 passed`; `vitest run app-shell.test.tsx messages.test.ts use-social-access.test.ts` → `35 passed` |
| Flag web `false`, iOS `false`, `admins_bypass` `true` | supuesto | Decisión de GATE 1. Riesgo: con `admins_bypass=false` nadie vería el módulo |

## Casos borde

| # | Caso | Se comprueba con |
|---|---|---|
| B1 | Si `/api/feature-flags` responde `{gaming: false}`, 500, rechaza o no ha resuelto, la barra lateral y ⌘K no muestran Gaming | `app-shell.test.tsx`: `it.each` "hides Gaming when flags are off, failing or loading" |
| B2 | Si el flag llega encendido, el enlace `/gaming` va justo después de `/live` en "Main navigation" y también justo después de `/live` en "Mobile navigation" | `it("shows Gaming right below Live when the flag is on")` |
| B3 | Si `flags.gaming` es `"true"` (string), `1` o falta `flags`, `isFeatureOn` da `false` | `feature-flags.test.ts` |
| B4 | Si no hay sesión, el layout llama `notFound()` sin llamar a `fetchBackend` | `gaming.test.tsx` |
| B5 | Si el backend da no-OK, lanza error, o `gaming` es `false`, el layout llama `notFound()` | `gaming.test.tsx` (`it.each`) |
| B6 | Si `gaming` es `true`, el layout envuelve en `AppShell` y la página muestra el h1 "Gaming", el texto `gaming.intro` y cero botones, enlaces o inputs | `gaming.test.tsx` |
| B7 | Si la tabla no se puede leer o falta la fila, `gaming` queda apagado salvo para admins | `test_feature_flag_evaluation.py`: `test_gaming_defaults_to_off_with_the_admin_bypass` |

## Lo que NO cambia

| Comportamiento que sigue igual | Se comprueba con |
|---|---|
| Evaluación de `workflows` y `tiktok_publishing` | `cd backend && REDIS_HOST=127.0.0.1 REDIS_PORT=16397 .venv/bin/pytest --no-cov -q -p no:cacheprovider tests/unit/test_feature_flag_evaluation.py tests/unit/test_social_service.py` → sin `failed` |
| Resto de la barra lateral, ⌘K, aviso de Live y presencia | `cd frontend && ./node_modules/.bin/vitest run src/components/app/app-shell.test.tsx` → sin `failed` |
| Panel y API de flags en /admin | `cd frontend && ./node_modules/.bin/vitest run src/components/admin/feature-flag-switch.test.tsx src/app/api/admin/feature-flags` → sin `failed` |
| Mantenimiento por área (sin clave `gaming`) | `cd frontend && ./node_modules/.bin/vitest run src/lib/maintenance.test.ts src/app/template.test.tsx` → sin `failed` |

## Criterios de aceptación

| # | Tiene que cumplirse | Se comprueba con | Estado |
|---|---|---|---|
| 1 | Tests de flags pasan | `cd backend && REDIS_HOST=127.0.0.1 REDIS_PORT=16397 .venv/bin/pytest --no-cov -q -p no:cacheprovider tests/unit/test_feature_flag_evaluation.py` → `passed` ≥ 23, sin `failed` | ❌ |
| 2 | Suite unit backend sin fallos nuevos | `cd backend && REDIS_HOST=127.0.0.1 REDIS_PORT=16397 .venv/bin/pytest --no-cov -q -p no:cacheprovider tests/unit 2>&1 \| tail -1` → `24 failed`, `passed` ≥ 2750, mismos 24 nombres que el baseline | ❌ |
| 3 | La fila se siembra igual en migración e `init.sql` | `grep -c "'gaming'," backend/src/migrations/sql/20261119_0002_gaming_flag.sql init.sql` → `backend/src/migrations/sql/20261119_0002_gaming_flag.sql:1` y `init.sql:1` | ❌ |
| 4 | Integración actualizada con `gaming` | `grep -c '"gaming": False' backend/tests/integration/test_feature_flags.py` → `2` | ❌ |
| 5 | Suite frontend | `cd frontend && ./node_modules/.bin/vitest run 2>&1 \| grep -E "Test Files\|Tests "` → sin `failed`; archivos ≥ 140, tests ≥ 1115 | ❌ |
| 6 | Tipos y lint | `cd frontend && ./node_modules/.bin/tsc --noEmit; echo $?; ./node_modules/.bin/eslint src --max-warnings 0; echo $?` → `0` y `0` | ❌ |
| 7 | Paridad i18n | `cd frontend && ./node_modules/.bin/vitest run src/i18n/messages.test.ts` → sin `failed` | ❌ |
| 8 | En vivo tras desplegar (`docker compose restart backend`, `docker compose up -d --build frontend`): fila sembrada | `docker exec supoclip-postgres psql -U supoclip -d supoclip -tAc "SELECT key, web_enabled, ios_enabled, admins_bypass FROM feature_flags WHERE key='gaming'"` → `gaming\|f\|f\|t` | ❌ |
| 9 | En vivo: sin sesión, `/gaming` no muestra el módulo | `curl -s http://localhost:3107/gaming \| grep -c "Page not found"` → ≥ `1`; con `grep -c "being built"` → `0` | ❌ |
| 10 | En vivo como admin: Gaming bajo En vivo, página honesta, fila `gaming` en /admin > Feature Flags | Abrir `http://localhost:3107/gaming` y `/admin` con cuenta admin → capturas | ❌ |

## Tests

Obligatorios (gate de acceso = seguridad). Ninguna aserción existente se borra.
- `test_feature_flag_evaluation.py`: nuevo `test_gaming_defaults_to_off_with_the_admin_bypass` (`DEFAULT_FLAGS["gaming"] == FeatureFlag("gaming", False, False, True)`; con `FakeDb(fail=True, admins={"boss"})`, `is_enabled(..., "gaming", ...)` es `False` para `"u"` y `True` para `"boss"`). Nuevo `test_gaming_seed_matches_in_migration_and_init_sql`: en ambos archivos, regex `VALUES\s*\(\s*'gaming',\s*'[^']+',\s*false,\s*false,\s*true\s*\)`; en la migración, además `ON CONFLICT (key) DO NOTHING`. En `test_evaluated_flags_looks_up_the_user_once` el dict esperado suma `"gaming": True`.
- `test_feature_flags.py` (integración): los dicts de l.179 y l.181 suman `"gaming": False`.
- `feature-flags.test.ts`: `parseFeatureFlags` con `{flags:{gaming:true, x:"y"}}` → `{gaming:true}`; con `null`, `[]`, `{flags:[]}` → `{}`; B3.
- `app-shell.test.tsx`: en `beforeEach`, `resetFeatureFlagsCache()` y rama del mock de `fetch` para `/api/feature-flags` controlada por variables del test (por defecto `{ platform: "web", flags: { gaming: false } }`). B1 (4 filas: off, 500, rechazo, promesa sin resolver). B2: hrefs de "Main navigation" igual a `["/create", "/live", "/gaming", "/library", "/editor", "/settings/api-keys", "/settings"]`. ⌘K: con flag, la opción `/Gaming/` y Enter → `router.push("/gaming")`; sin flag, `queryByRole("option", { name: /Gaming/ })` es `null`.
- `gaming.test.tsx`: patrón de `src/app/template.test.tsx` (`vi.hoisted` + `vi.mock` de `@/server/session`, `@/server/backend-api`, `next/navigation` con `notFound` que lanza `Error("NEXT_NOT_FOUND")`, `@/components/app/app-shell` como contenedor `data-testid="shell"`, `next-intl/server` con `messages/en/shell.json`). B4, B5, B6.

## FUERA de alcance

- Rutas o tablas `/gaming/*` del backend, `gaming_projects`, geometría, render, detección (slices 2-9).
- Feature tour: se agrega cuando el flag se abra a no-admins (`CLAUDE.md` "Feature tours" y `docs/feature-tours.md`, que pide `releasedAt` del día de apertura).
- Clave de mantenimiento `gaming` en `src/lib/maintenance.ts`, migración Prisma, `CLAUDE.md`, LIVE, editor, iOS.

## Supuestos

- `notFound()` y no redirect: la ruta queda indistinguible de una inexistente (muestra 3) y se decide en servidor, antes de pintar nada.
- Sin clave de mantenimiento: los admins siempre saltan el mantenimiento (`shouldShowMaintenance`), así que mientras solo ellos ven Gaming una clave nunca se mostraría; se agrega al abrir el flag. El mantenimiento global sigue aplicando.
- Móvil (GATE 2, Joshua, 19/11/2026): Gaming aparece también en la barra inferior móvil, después de En vivo, solo cuando el flag está encendido. Con el flag apagado la barra móvil queda exactamente como hoy.
- Sin migración Prisma: `tiktok_publishing` tampoco la tiene; el backend aplica `migrations/sql` al arrancar.
- zh usa `游戏` (otras etiquetas zh de la barra son de 2 caracteres); el resto mantiene "Gaming", como la etiqueta previa de `fb6cb96a`.
- Son ~11 archivos más 6 locales: cada cambio es corto y mecánico. Si se prefiere, se parte en 022 (backend) y 022b (frontend).

## Preguntas que bloquean

ninguna

## Aclaraciones

ninguna

## Aclaración del orquestador (19/11/2026, ronda 2)

- El `<desc>` original tenía un `;` dentro del literal. `init_db` (`backend/src/database.py`) parte cada migración con `split(";")` sin mirar comillas, así que el API no arrancaba (verificado en Postgres desechable). El texto pasa a `... while it is built. Turn on per platform ...` en spec, migración e `init.sql`. Regla para toda migración futura: ningún `;` dentro de literales ni comentarios.
- Tests a añadir: (1) unit que pase cada `backend/src/migrations/sql/*.sql` por el mismo `split(";")` y falle si algún trozo deja un número impar de comillas simples; (2) en `gaming.test.tsx`, el caso no-OK devuelve status 500 con cuerpo `{"flags":{"gaming":true}}` y aun así da `notFound()`.
