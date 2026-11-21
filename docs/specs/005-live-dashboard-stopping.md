# 005 — Live: contador acotado en "stopping" y error de sesión legible

Fecha: 17/11/2026 · Slice: S3b-2 · Estado: APROBADO (18/11/2026)

## Objetivo

En `/live/<id>` una sesión `stopping` muestra un tiempo grabado fijo (no crece con el reloj), un botón de parar deshabilitado con texto "Stopping…" y una explicación, y una sesión con `error_message` lo muestra en una alerta con título e icono.

## Contexto mínimo

Next.js + React + next-intl + vitest (jsdom). El cambio completo está en `frontend/src/app/live/live-dashboard.tsx` (componente `LiveDashboard`), sus mensajes `frontend/messages/<locale>/live.json` (namespace `live`) y su test `frontend/src/app/live/page.test.tsx`. Caso real: sesión `stopping` sin `ended_at` mostró "101 horas grabando" porque `recordedSeconds` usa `clockNow`. El backend (spec 004, en paralelo, NO lo toques) cerrará sesiones huérfanas a `completed`/`cancelled`/`error` con `ended_at` y `error_message`; el detalle ya se re-consulta cada 4 s, así que la UI sale sola de `stopping` cuando el backend cambie el estado. `pnpm` no está en PATH: desde `frontend/` usa `./node_modules/.bin/vitest` y `./node_modules/.bin/tsc`. Sin commits.

## Cambios, archivo por archivo

### `frontend/src/app/live/live-dashboard.tsx` — MODIFICAR

1. **`recordedSeconds`** (useMemo, hoy líneas 253-265). Regla nueva, con `startedAt = Date.parse(selected.started_at ?? "")` y `endedAt = Date.parse(selected.ended_at ?? "")`:
   - `status === "recording"` y `startedAt` finito: `max(captured_seconds, floor(((endedAt finito ? endedAt : clockNow) - startedAt) / 1000))` (igual que hoy).
   - `status === "stopping"` y `startedAt` y `endedAt` finitos: `max(captured_seconds, floor((endedAt - startedAt) / 1000))`.
   - Cualquier otro caso (incluido `stopping` sin `ended_at`): `selected.captured_seconds`. `clockNow` NUNCA se usa fuera de `recording`.
2. **Reloj por segundo** (useEffect, hoy líneas 240-245). Agregar `const selectedIsRecording = selected?.status === "recording";` y hacer que el `setInterval` de 1000 ms dependa de `selectedIsRecording` en vez de `selectedIsActive`. `selectedIsActive` (basado en `ACTIVE_STATES`) se mantiene para mostrar el botón.
3. **Botón de parar** (hoy líneas 600-605). Sigue renderizándose cuando `selectedIsActive`. Con `const selectedIsStopping = selected?.status === "stopping";`:
   - `disabled={stopping || selectedIsStopping}`.
   - Icono `LoaderCircle animate-spin` y texto `t("stopping")` si `stopping || selectedIsStopping`; si no, `Square` y `t("stop")` (igual que hoy).
4. **Aviso de stopping**: dentro del bloque de cabecera (debajo del `<p>` con `recordingStartedAt`, antes del `<p>` de framing), si `selectedIsStopping` renderizar `<p data-testid="live-stopping-hint" className="text-sm text-muted-foreground">{t("stoppingHint")}</p>`.
5. **Alerta de `error_message` de la sesión** (hoy líneas 670-672). Sigue mostrándose cuando `selected.error_message` es truthy, para cualquier estado. Contenido nuevo: `<Alert variant="destructive" data-testid="live-session-error">` con `<AlertCircle className="size-4" />`, `<AlertTitle>{t("sessionErrorTitle")}</AlertTitle>` y `<AlertDescription className="whitespace-pre-line break-words">{selected.error_message}</AlertDescription>`. Importar `AlertTitle` desde `@/components/ui/alert` (ya lo exporta). El texto del backend se muestra tal cual, sin traducir.

### `frontend/messages/{de,en,es,id,pt,zh}/live.json` — MODIFICAR

Agregar dos claves de primer nivel en el namespace `live` en los 6 archivos (sin placeholders):

| Locale | `stoppingHint` | `sessionErrorTitle` |
|---|---|---|
| en | `Finishing the last interval. This can take a few minutes; if the stream is no longer reachable, the capture will be closed automatically.` | `Why this capture stopped` |
| es | `Terminando el último intervalo. Puede tardar unos minutos; si el directo ya no está disponible, la captura se cerrará automáticamente.` | `Por qué se detuvo esta captura` |
| pt | `Finalizando o último intervalo. Pode levar alguns minutos; se a transmissão não estiver mais disponível, a captura será encerrada automaticamente.` | `Por que esta captura parou` |
| de | `Das letzte Intervall wird abgeschlossen. Das kann einige Minuten dauern; ist der Stream nicht mehr erreichbar, wird die Aufnahme automatisch geschlossen.` | `Warum diese Aufnahme gestoppt wurde` |
| id | `Menyelesaikan interval terakhir. Ini bisa memakan waktu beberapa menit; jika siaran tidak lagi dapat dijangkau, rekaman akan ditutup otomatis.` | `Mengapa rekaman ini berhenti` |
| zh | `正在完成最后一个时间段。这可能需要几分钟；如果直播已无法访问，录制将自动关闭。` | `录制停止的原因` |

### `frontend/src/app/live/page.test.tsx` — MODIFICAR

Agregar los tests de "Tests". No cambiar los existentes, salvo añadir `stoppingHint` y `sessionErrorTitle` a las aserciones de `"has a stop label for every supported language"`.

## Muestras reales

| Muestra | Fuente | Contenido (recortado, sin PII) |
|---|---|---|
| Sesión `stopping` sin `ended_at` | `sed -n 46,64p frontend/src/app/live/live-dashboard.tsx` (forma del tipo `LiveSession`) + caso real reportado por el dueño (contador "101 horas") · 17/11/2026 | `{"status":"stopping","started_at":"<hace ~101 h>","ended_at":null,"captured_seconds":<n>}` |
| `error_message` de sesión cerrada | `docs/specs/004-*.md` (spec backend en paralelo; texto dado por el orquestador) · 17/11/2026 | `"The live capture stopped unexpectedly and was closed automatically."` |
| Labels actuales | `python3 -c` sobre `messages/<l>/live.json` · 17/11/2026 | en `stopping`=`Stopping…`, es `Deteniendo…`, es `stop`=`Detener` |

## Valores fijados

| Valor | medido / supuesto | Evidencia o riesgo |
|---|---|---|
| Reloj de 1000 ms, sondeo de detalle 4000 ms y de lista 5000 ms (sin cambios) | medido | `grep -n "setInterval" src/app/live/live-dashboard.tsx` → 4000, 5000, 1000 |
| Suite base verde: 14 tests en 2 archivos | medido | `./node_modules/.bin/vitest run src/app/live/page.test.tsx src/i18n/messages.test.ts` → `14 passed` |
| `AlertTitle` existe | medido | `grep -n export src/components/ui/alert.tsx` → `export { Alert, AlertTitle, AlertDescription }` |
| Texto exacto del `error_message` del backend | supuesto | Riesgo nulo: la UI lo muestra literal; el test usa la muestra pero no depende de su contenido |

## Casos borde

| # | Caso | Se comprueba con |
|---|---|---|
| B1 | Si la sesión está `stopping`, `started_at` hace 101 h, `ended_at` null y `captured_seconds=1800`, ambos contadores muestran `00:30:00` y siguen en `00:30:00` tras avanzar 5000 ms | test `"freezes the recorded time while a live is stopping"` |
| B2 | Si la sesión está `stopping` con `ended_at` válido, el contador usa `max(captured_seconds, ended_at - started_at)` | test `"uses ended_at for a stopping live when present"` |
| B3 | Si la sesión está `stopping`, el botón dice el label `stopping` del locale, está deshabilitado y se ve `stoppingHint` | test `"shows a disabled stopping state with an explanation"` |
| B4 | Si la sesión está `error` con `error_message`, se ve la alerta con `sessionErrorTitle` y el texto literal, y no hay botón de parar | test `"shows the session error message when a live closes with an error"` |
| B5 | Si la sesión está `recording`, el contador sigue avanzando cada segundo | test existente `"shows when recording started and updates elapsed time in real time"` |

## Lo que NO cambia

| Comportamiento que sigue igual | Se comprueba con |
|---|---|
| Contador en vivo durante `recording` y fecha de inicio | `./node_modules/.bin/vitest run src/app/live/page.test.tsx -t "updates elapsed time"` → passed |
| Botón "Detener" habilitado en `recording`, detalle y clips | `./node_modules/.bin/vitest run src/app/live/page.test.tsx -t "shows a selected Live"` → passed |
| Errores de intervalos con link a la tarea | `./node_modules/.bin/vitest run src/app/live/page.test.tsx -t "failed interval"` → passed |
| Paridad de claves y placeholders en los 6 idiomas | `./node_modules/.bin/vitest run src/i18n/messages.test.ts` → passed |

## Criterios de aceptación

| # | Tiene que cumplirse | Se comprueba con | Estado |
|---|---|---|---|
| 1 | Tests de B1-B4 nuevos y todos los previos pasan | `cd frontend && ./node_modules/.bin/vitest run src/app/live/page.test.tsx` → `0 failed`, 18+ tests passed | ❌ |
| 2 | Paridad i18n intacta con las 2 claves nuevas | `cd frontend && ./node_modules/.bin/vitest run src/i18n/messages.test.ts` → passed | ❌ |
| 3 | Tipos correctos | `cd frontend && ./node_modules/.bin/tsc --noEmit` → sin salida, exit 0 | ❌ |
| 4 | `clockNow` solo aparece en la rama `recording` de `recordedSeconds` | `grep -n "clockNow" frontend/src/app/live/live-dashboard.tsx` → declaración, `setClockNow` del effect, una sola referencia en `recordedSeconds` y su dependencia | ❌ |
| 5 | Las 2 claves existen en los 6 `live.json` | `for l in de en es id pt zh; do python3 -c "import json;d=json.load(open('frontend/messages/$l/live.json'));print('$l',bool(d['stoppingHint']),bool(d['sessionErrorTitle']))"; done` → 6 líneas `True True` | ❌ |

## Tests

Parser/lógica de presentación con riesgo real (bug en producción): tests unitarios obligatorios en `frontend/src/app/live/page.test.tsx`, renderizando `<LiveDashboard sessionId="session-1" />` dentro de `NextIntlClientProvider locale="es" messages={{ live: esLive, home: esHome }}` con `fetch` stubbeado como en los tests existentes:
- B1: `vi.useFakeTimers()`, `vi.setSystemTime` = `started_at + 101 h`; afirmar `live-player-timer` y `.text-2xl` = `00:30:00`; `act(() => vi.advanceTimersByTime(5000))`; siguen en `00:30:00`.
- B2: `started_at` T, `ended_at` T+3600 s, `captured_seconds` 1800 → `01:00:00`.
- B3: botón con nombre `Deteniendo…` y `toBeDisabled()`; texto `stoppingHint` de `esLive` presente.
- B4: `status:"error"`, `error_message` = la muestra; `getByTestId("live-session-error")` contiene `esLive.sessionErrorTitle` y la muestra; `queryByRole("button", { name: "Detener" })` es null.

## FUERA de alcance

- Backend, spec 004 y cualquier archivo fuera de los listados.
- Otras páginas, `ACTIVE_STATES`, intervalos de sondeo, la tabla/lista de historial (`statuses.*` ya existen).
- Traducir o mapear el `error_message` del backend.
- Cambiar textos existentes (`stop`, `stopping`, `statuses.*`).

## Supuestos

- El `error_message` se muestra en cualquier estado (como hoy), no solo en `error`: más información nunca oculta el estado y no cambia el flujo.
- `stoppingHint` promete cierre automático porque spec 004 lo implementa; si 004 no se mergea, el texto sigue siendo cierto en espíritu y el contador ya no crece.
- `stopping` con `ended_at` usa `ended_at`, conserva la precisión actual cuando el backend sí la da.

## Preguntas que bloquean

ninguna

## Aclaraciones

ninguna
