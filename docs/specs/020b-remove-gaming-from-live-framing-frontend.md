# 020b — Quitar Gaming de LIVE > Encuadre: frontend y docs

Fecha: 19/11/2026 · Slice: S2 de 2 (020 backend y datos, 020b frontend y docs) · Estado: APROBADO (GATE 2, 19/11/2026)

## Objetivo

`LIVE > Encuadre` muestra exactamente 5 modos en este orden (Auto 9:16, Imagen completa 9:16, Paneo del hablante, Pantalla dividida, Original), una sesión guardada con `output_format` `"gaming"` o desconocido se muestra como Auto 9:16 sin romper la UI, y el glifo y la vista previa Gaming siguen en `framing-preview.tsx` para el futuro módulo.

## Contexto mínimo

Next.js 15 + next-intl; binarios en `frontend/node_modules/.bin` (no hay `pnpm` en el PATH de esta máquina). `OUTPUT_FORMATS` (`src/lib/create-settings.ts:4`) ya tiene los 5 modos en el orden pedido y lo usa también el creador normal (`home-app.tsx:61`). Gaming entró en `fb6cb96a`: `LIVE_OUTPUT_FORMATS`, el tipo `OutputFormat` con `"gaming"`, el selector de `live-dashboard.tsx:441`, el bloque "juego detectado" (l.656-660), las claves `framingOptions.gaming` y `gamingDetectedGame` en 6 `home.json`, y el glifo y la vista previa en `framing-preview.tsx`. El spec 020 normaliza el backend; este spec no depende del orden de despliegue. Producción lee este árbol en vivo: prohibido `git stash`/`checkout`/`reset`. Sin commits. En las tablas, `\|` dentro de un comando es el escape Markdown de `|`.

## Cambios, archivo por archivo

### `frontend/src/lib/create-settings.ts` — MODIFICAR
- Se borra `LIVE_OUTPUT_FORMATS`. `export type OutputFormat = (typeof OUTPUT_FORMATS)[number];`.
- `isCreateOutputFormat` se queda. Nueva `export function normalizeOutputFormat(value: unknown): OutputFormat`: devuelve `value` si `isCreateOutputFormat(value)`; si no (`"gaming"`, `null`, `undefined`, otro tipo), `"vertical"`. `parseCreateSettings` no cambia.

### `frontend/src/components/framing-preview.tsx` — MODIFICAR
Nuevo `export type FramingKind = OutputFormat | "gaming";`. `FramingGlyph` y `FramingPreview` tipan `kind: FramingKind`. Las ramas `gaming` (glifo, capas `data-gaming-camera`/`data-gaming-gameplay`, `!gaming` del rostro, `bottom-[5%]`) se quedan sin cambios: nadie las usa hasta el módulo Gaming.

### `frontend/src/app/live/live-dashboard.tsx` — MODIFICAR
- Import: `OUTPUT_FORMATS` y `normalizeOutputFormat` en lugar de `LIVE_OUTPUT_FORMATS`. El radiogroup de Encuadre (l.441) recorre `OUTPUT_FORMATS`.
- `LiveSession.output_format?: string | null` (l.59). `game_title?: string | null` se queda en el tipo (el API lo sigue devolviendo).
- l.654: la etiqueta usa `tHome(\`framingOptions.${normalizeOutputFormat(selected.output_format)}.label\`)`.
- Se borra el bloque `selected.output_format === "gaming" && selected.game_title` (l.656-660). l.772 (`=== "original"`) no cambia.

### `frontend/messages/{de,en,es,id,pt,zh}/home.json` — MODIFICAR
En los 6: borrar el objeto `framingOptions.gaming` (l.78-81) y la clave `gamingDetectedGame` (l.87). Nada más.

### `docs/automatic-framing.md` (l.6-14) y `CHANGELOG.md` — MODIFICAR
- Doc: desde `MCP. Live \`gaming\` runs...` hasta `...ratio.` queda: `MCP. Live offers the same five formats; the retired \`gaming\` value, sent by older clients or stored on older sessions, is read as \`vertical\`. \`original\` still keeps the source aspect ratio.` (cortado a ~80 columnas como el resto).
- CHANGELOG: sección `## 2026-11-19` encima de `## 2026-11-18` con una línea: `- **Fixed:** Live framing offers exactly five modes again: Auto 9:16, Full frame 9:16, Speaker pan, Split-screen and Original. Gaming left this list while it is rebuilt as its own module; sessions saved with Gaming now use Auto 9:16. ([#2](https://github.com/joshuaduran0417-star/skbclipping/pull/2))`. Las entradas de 2026-11-18 no se tocan.

### Tests — MODIFICAR `src/app/live/page.test.tsx`, `src/lib/create-settings.test.ts`; CREAR `src/components/framing-preview.test.tsx`
Ver "Tests".

## Muestras reales

| Muestra | Fuente | Contenido (recortado, sin PII) |
|---|---|---|
| Claves de encuadre por idioma | `cd frontend && node -e '...require("./messages/"+l+"/home.json")...'` · 19/11/2026 | los 6: `vertical,vertical_fit,vertical_pan,vertical_split,gaming,original true` |
| Etiquetas en/es | `python3 -c` sobre `messages/{en,es}/home.json` · 19/11/2026 | en `Auto 9:16`, `Full frame 9:16`, `Speaker pan`, `Split-screen`, `Original`; es `Auto 9:16`, `Imagen completa 9:16`, `Paneo del hablante`, `Pantalla dividida`, `Original`; `framing` en/es `Framing`/`Encuadre`; `livePreview` en `Live preview` |
| Sesiones gaming guardadas en producción | `docs/specs/020-remove-gaming-from-live-framing.md` (Muestras reales, psql read-only) · 19/11/2026 | `gaming\|4` (ninguna activa) |

## Valores fijados

| Valor | medido / supuesto | Evidencia o riesgo |
|---|---|---|
| Baseline vitest 1105 tests, 137 archivos; tsc y eslint en 0 | medido | `./node_modules/.bin/vitest run` → `Tests  1105 passed (1105)`; `tsc --noEmit` → exit 0; `eslint src --max-warnings 0` → exit 0 |
| Link del CHANGELOG `#2` | supuesto | Mismo PR que todas las entradas de esta rama; `gh pr list --head feat/s1-maintenance-editor-presence` → `[]`. Si el PR sale con otro número, se corrige el link |

## Casos borde

| # | Caso | Se comprueba con |
|---|---|---|
| B1 | Si se abre Ajustes > Encuadre, hay 5 radios en el orden de `OUTPUT_FORMATS` y ninguno con nombre `/Gaming/` | `it("offers exactly the five framing modes in Live")` |
| B2 | Si el detalle carga una sesión con `output_format: "gaming"` y `game_title: "Apex Legends"`, muestra `Encuadre: Auto 9:16` y no muestra `Apex Legends` | `it("shows a legacy gaming session as Auto 9:16")` |
| B3 | Si el detalle carga cada uno de los 5 modos, muestra su etiqueta es sin cambios | `it.each` de 5 filas en `page.test.tsx` |
| B4 | Si `normalizeOutputFormat` recibe `"gaming"`, `null`, `undefined`, `3` o `"GAMING"`, devuelve `"vertical"`; con cada uno de los 5, el mismo valor | `create-settings.test.ts` |
| B5 | Si `FramingPreview` recibe `kind="gaming"`, sigue pintando `data-gaming-camera` y `data-gaming-gameplay`; con `"vertical_split"` no pinta `data-gaming-camera` | `framing-preview.test.tsx` |

## Lo que NO cambia

| Comportamiento que sigue igual | Se comprueba con |
|---|---|
| Creador normal: framing con los mismos 5 modos y su vista previa | `cd frontend && ./node_modules/.bin/vitest run src/components/home-app.test.tsx` → sin `failed` |
| `parseCreateSettings` sigue descartando `outputFormat: "gaming"` | `cd frontend && ./node_modules/.bin/vitest run src/lib/create-settings.test.ts` → sin `failed` |
| Idioma de subtítulos y estilos de LIVE | `cd frontend && ./node_modules/.bin/vitest run src/app/live/page.test.tsx -t "subtitle\|caption\|hook"` → sin `failed` |

## Criterios de aceptación

| # | Tiene que cumplirse | Se comprueba con | Estado |
|---|---|---|---|
| 1 | `"gaming"` solo queda en la vista previa reutilizable | `cd frontend && grep -rlE '"gaming"\|gamingDetectedGame\|LIVE_OUTPUT_FORMATS' src messages \| grep -v '\.test\.'` → `src/components/framing-preview.tsx` | ❌ |
| 2 | Las 6 traducciones tienen 5 encuadres y sin `gamingDetectedGame` | `cd frontend && node -e 'for (const l of ["de","en","es","id","pt","zh"]) { const m = require("./messages/"+l+"/home.json"); console.log(l, Object.keys(m.framingOptions).join(","), "gamingDetectedGame" in m) }'` → 6 líneas `vertical,vertical_fit,vertical_pan,vertical_split,original false` | ❌ |
| 3 | Suite frontend con los tests nuevos | `cd frontend && ./node_modules/.bin/vitest run 2>&1 \| grep -E "Test Files\|Tests "` → `138 passed (138)` y `1115 passed (1115)` | ❌ |
| 4 | Tipos y lint | `cd frontend && ./node_modules/.bin/tsc --noEmit; echo $?; ./node_modules/.bin/eslint src --max-warnings 0; echo $?` → `0` y `0` | ❌ |
| 5 | Docs al día | `grep -c "gaming" docs/automatic-framing.md; grep -c "^## 2026-11-19" CHANGELOG.md` → `1` y `1` | ❌ |
| 6 | En vivo: `/live` > Ajustes > Encuadre muestra 5 tarjetas sin Gaming y una sesión gaming vieja abre como Auto 9:16 | `docker-compose up -d --build frontend` y abrir `http://localhost:3107/live` → captura con las 5 tarjetas | ❌ |

## Tests

Obligatorios (lectura de datos guardados). Ninguna aserción se borra sin su equivalente:
- `page.test.tsx`: "previews and sends the selected framing format in Live" vuelve a lo previo a `fb6cb96a` (`/^Split-screen/`, `data-framing` `vertical_split`, `aria-label` `Live preview: Split-screen`, body `output_format: "vertical_split"`). Nuevo "offers exactly the five framing modes in Live": `within(getByRole("radiogroup", { name: "Framing" })).getAllByRole("radio")` tiene largo 5 y el `textContent` de cada uno empieza, en orden, con `Auto 9:16`, `Full frame 9:16`, `Speaker pan`, `Split-screen`, `Original`; `queryByRole("radio", { name: /Gaming/ })` es `null`. "shows the game name..." pasa a B2 (`findByText("Encuadre: Auto 9:16")`, `queryByText(/Apex Legends/)` `null`). Nuevo `it.each` B3 con `renderDetail` y `findByText("Encuadre: " + etiqueta es)`.
- `create-settings.test.ts`: `OUTPUT_FORMATS` igual a `["vertical", "vertical_fit", "vertical_pan", "vertical_split", "original"]`; B4.
- `framing-preview.test.tsx` (CREAR): `NextIntlClientProvider` `locale="en"` con `home` = `messages/en/home.json` más un `framingOptions.gaming` `{ label: "Gaming", hint: "Facecam above gameplay" }` definido solo en el test; caso `gaming` (`data-framing`, `aria-label` `Live preview: Gaming`, las dos capas, y `FramingGlyph kind="gaming"` monta) y caso `vertical_split` de B5.

## FUERA de alcance

- Backend, migraciones e `init.sql` (spec 020).
- Construir el módulo Gaming o su entrada en la barra lateral debajo de "En vivo"; mover o borrar el código Gaming de `framing-preview.tsx`.
- `home-app.tsx`, el editor (Framing presets, Watermark), `live.json`, `creator-guides.ts`, las entradas de 2026-11-18 del CHANGELOG, specs 016-019.

## Supuestos

- `gamingDetectedGame` se borra: tras quitar el bloque de l.656-660 no tiene usos, y el módulo Gaming tendrá sus textos propios (los 6 originales siguen en `git show fb6cb96a`).
- `normalizeOutputFormat` vive en `create-settings.ts` junto a `OUTPUT_FORMATS` para que LIVE y el creador compartan la misma lista.
- La vista previa Gaming no tiene etiqueta en `home.json`; su test aporta una propia. El módulo Gaming la añadirá al usarla.

## Preguntas que bloquean

ninguna

## Aclaraciones

ninguna
