# 021 — Plan del módulo Gaming (cámara arriba, gameplay abajo, 9:16)

Fecha: 19/11/2026 · Slice: Plan (slices 1-9) · Estado: APROBADO (GATE 2, 19/11/2026)

## Objetivo

Que exista un diseño aprobado y único del módulo Gaming independiente, al que cada spec de slice (022 en adelante) se remita en vez de redefinirlo.

## Contexto mínimo

Diseño aprobado por Joshua en GATE 1 el 19/11/2026. Este documento no se implementa: cada slice tiene su propio spec, que cita `021-gaming-module-plan` en su "Contexto mínimo" y no puede contradecirlo sin pasar por GATE. Gaming salió de LIVE > Encuadre (specs 020 y 020b) para volver como módulo propio. El frontend de producción corre un build de producción: cada slice con frontend necesita `docker compose up -d --build frontend` al desplegar. Invariante de `CLAUDE.md`: highlights sin instrucciones es byte-idéntico.

## Cambios, archivo por archivo

Este spec no cambia archivos. El diseño que los slices aplican:

### Navegación y acceso
Módulo en `/gaming`, entrada de barra lateral justo debajo de "En vivo". Orden final: Crea, En vivo, Gaming, Biblioteca, Editor, Redes, Analíticas, Agente y API, Ajustes, Administrador. Detrás del feature flag `gaming` (`web_enabled=false`, `ios_enabled=false`, `admins_bypass=true`): solo admins lo ven mientras se construye. Cada ruta futura `/gaming/*` del backend llama `feature_flags.is_enabled(db, "gaming", platform=client_platform(request), user_id=...)` y responde 403 antes de cualquier otra cosa.

### Fuentes v1
Video subido y segmento grabado en LIVE. Internamente ambas son un archivo `upload://` más una task. Tabla `gaming_projects`: `user_id` sacado de la sesión autenticada (nunca del body ni de la URL), `task_id` o `live_session_id`, `status` en `pending|detecting|detected|needs_manual|error`, `config` JSONB validado por Pydantic `GamingLayoutConfig` con `schema_version`, `detection` JSONB, `game_title` y `game_confidence`.

### Geometría compartida
`GamingLayoutConfig` v1 en coordenadas normalizadas 0-1: `camera_rect`, `gameplay_rect`, `locked`, presets de proporción 20/80, 30/70 (por defecto) y 40/60, zoom de cámara 1.0-1.5, modo de gameplay `full|center`, relleno `blur|black`, `hud_margin`, `captions_y`. Función pura `compute_layout` en `backend/src/gaming/layout.py` y en `frontend/src/lib/gaming/layout.ts`, validadas por los mismos fixtures JSON. Píxeles enteros pares, contain más relleno, nunca estirar.

### Render
Por el pipeline existente: si la task trae config gaming, `task_service.process_task` inyecta `vertical_plan=(filter, "complex")` (crop + scale + pad/blur + vstack) en `render_reframed_clip_ffmpeg` (`backend/src/media/reframing.py`). Sin config gaming, el camino de highlights queda byte-idéntico. No se agrega valor a `output_format`: el CHECK de 5 valores se queda.

### Vista previa
`<video>` real (proxy 480p por un job ARQ en un slice posterior) más un canvas que dibuja la salida de `compute_layout`, como `drawEditorFrame` en `frontend/src/lib/editor/render.ts`. Endpoint de media con Range y filtrado por `user_id`.

### Detección
Reutiliza `YuNetFaceDetector` (`backend/src/media/face_detection.py`) y la idea de inset de reacción (`backend/src/media/reaction_layout.py`) sobre 8-12 frames muestreados, como job ARQ ligero. Umbral conservador; por debajo, `needs_manual`. Nunca inventa rectángulos.

### Decisiones de producto
- Cobro: mismo medidor de minutos que las tasks; no se cobra nada hasta generar clips. Planes iguales al resto de tasks.
- Editor: clips Gaming de solo lectura en v1. Abrirlos no ofrece un cambio de Encuadre que rompa el layout. Hacerlos editables es una fase posterior y no toca Watermark ni Encuadre del editor.
- Webcam encima del gameplay: el gameplay se muestra entero con contain más relleno borroso y un aviso visible.
- Sin webcam detectada: se detiene, explica el motivo y pide un rectángulo manual. Nunca una composición engañosa.
- Reconocimiento de juego y eventos: reutilizan `_game_title_from_info`/`game_title` (`backend/src/live_capture.py`) y `_build_gaming_activity_segments` (`backend/src/services/video_service.py`), reservados para este módulo. Lo que no esté implementado de verdad se muestra como "pendiente", sin botones falsos.

### Slices (cada uno con su spec)
| Slice | Contenido |
|---|---|
| 1 | Flag `gaming`, entrada de navegación y página `/gaming` honesta (spec 022) |
| 2 | Modelo `gaming_projects` y CRUD |
| 3 | Geometría compartida `compute_layout` (backend y frontend, fixtures JSON comunes) |
| 4 | Regiones manuales y vista previa real, más endpoint de media |
| 5 | Render por el pipeline existente |
| 6 | Job de detección automática |
| 7 | Botón de fuente LIVE y `game_title` |
| 8 | Seguimiento suave y margen de HUD |
| 9 | Reconocimiento de juego y eventos (marcado "pendiente" lo que no exista) |

Feature tour: se agrega cuando el flag se abra a no-admins, según `docs/feature-tours.md`.

## Muestras reales

no aplica: documento de diseño sin código; cada slice que lea datos externos (frames, metadatos de yt-dlp, respuestas de la API) captura sus muestras en su propio spec.

## Valores fijados

| Valor | medido / supuesto | Evidencia o riesgo |
|---|---|---|
| CHECK de `output_format` con 5 valores, sin `gaming` | medido | `grep -n "output_format IN" init.sql` → `CHECK (output_format IN ('vertical', 'vertical_fit', 'vertical_pan', 'vertical_split', 'original'))` |
| `render_reframed_clip_ffmpeg` acepta `vertical_plan` con modo `"complex"` | medido | `grep -n "vertical_plan: Optional" backend/src/media/reframing.py` → `1748:    vertical_plan: Optional[Tuple[str, str]] = None,` |
| Flag `gaming`: web `false`, iOS `false`, `admins_bypass` `true` | supuesto | Decisión de GATE 1. Riesgo: si `admins_bypass` quedara en `false`, nadie vería el módulo mientras se construye |
| Presets 20/80, 30/70 (defecto), 40/60; zoom 1.0-1.5 | supuesto | Decisión de GATE 1. Riesgo: si una cámara real no cabe, el slice 3 lo reporta como pregunta |
| 8-12 frames muestreados para detección | supuesto | Riesgo: pocos frames pueden caer en escenas sin cámara; el slice 6 mide y ajusta con evidencia |
| Proxy de vista previa a 480p | supuesto | Riesgo: carga de CPU del job; el slice 4 o el que lo construya mide el costo |

## Casos borde

| # | Caso | Se comprueba con |
|---|---|---|
| B1 | Si el flag `gaming` está apagado para el que llama, no ve la entrada ni el módulo, y cada ruta `/gaming/*` del backend responde 403 | slice 1: `frontend/src/app/gaming/gaming.test.tsx`; slices 2+: test de 403 de cada ruta |
| B2 | Si la detección queda bajo el umbral, el proyecto pasa a `needs_manual` sin rectángulos inventados | slice 6: `backend/tests/unit/test_gaming_detection.py` |
| B3 | Si la webcam tapa parte del gameplay, el gameplay sale entero con contain, relleno borroso y aviso visible | slices 3 y 5: fixtures de `compute_layout` y test de render |
| B4 | Si no hay webcam, el flujo se detiene con explicación y pide un rectángulo manual | slices 4 y 6: `backend/tests/unit/test_gaming_detection.py` y el test de UI de `/gaming` |
| B5 | Si una task no trae config gaming, el render de highlights es byte-idéntico al actual | slice 5: test de `process_task` sin config gaming |
| B6 | Si `compute_layout` recibe cualquier config válida, devuelve píxeles enteros pares y nunca estira | slice 3: `backend/tests/unit/test_gaming_layout.py` y `frontend/src/lib/gaming/layout.test.ts` sobre los mismos fixtures JSON |

## Lo que NO cambia

| Comportamiento que sigue igual | Se comprueba con |
|---|---|
| Los 5 encuadres de LIVE | `cd frontend && ./node_modules/.bin/vitest run src/app/live/page.test.tsx` → sin `failed` |
| Watermark y Encuadre del editor | `cd frontend && ./node_modules/.bin/vitest run src/components/editor` → sin `failed` |
| Invariante de highlights sin instrucciones | `cd backend && REDIS_HOST=127.0.0.1 REDIS_PORT=16397 .venv/bin/pytest --no-cov -q -p no:cacheprovider tests/unit/test_task_service.py` → sin `failed` |

## Criterios de aceptación

| # | Tiene que cumplirse | Se comprueba con | Estado |
|---|---|---|---|
| 1 | El slice 1 tiene su spec | `ls docs/specs/022-gaming-nav-flag.md` → `docs/specs/022-gaming-nav-flag.md` | ❌ |
| 2 | Cada uno de los 9 slices tiene su propio spec que cita este plan | `grep -l "021-gaming-module-plan" docs/specs/*.md \| grep -vc "021-gaming-module-plan.md"` → `9` | ❌ |

## Tests

sin tests unitarios — verificación en vivo: este documento no tiene código. Cada slice define sus tests según §9 (geometría, detección, multi-tenant de `gaming_projects` y render llevan tests obligatorios).

## FUERA de alcance

- Implementar cualquier slice desde este documento.
- Agregar `gaming` a `output_format` o a LIVE > Encuadre.
- Cambiar Watermark o Encuadre del editor, o el camino de highlights.
- Edición de clips Gaming en el editor (fase posterior a v1).

## Supuestos

- La numeración de los specs de slices 2-9 se asigna al escribirlos (siguiente número libre); el criterio 2 los encuentra por la cita a este plan, no por número.

## Preguntas que bloquean

ninguna

## Aclaraciones

ninguna
