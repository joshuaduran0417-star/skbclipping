# 024 — Gaming: `GamingLayoutConfig` v1 y `compute_layout` compartido

Fecha: 19/11/2026 · Slice: S3 de 9 del plan `021-gaming-module-plan` · Estado: APROBADO (GATE 2, 19/11/2026)

## Objetivo

Existe `GamingLayoutConfig` v1 (Pydantic, `schema_version`) y la función pura `compute_layout`, implementada dos veces — `backend/src/gaming/layout.py` y `frontend/src/lib/gaming/layout.ts` — y validada por los MISMOS fixtures JSON, de modo que ambos lados producen el mismo JSON para la misma entrada. Además `PATCH /gaming/projects` valida `config` con el modelo real (hoy acepta cualquier dict; el spec 023 lo dejó fuera de alcance).

## Contexto mínimo

Diseño en `docs/specs/021-gaming-module-plan.md`: "Geometría compartida" (config v1 en coords normalizadas 0-1, `compute_layout` pura backend+frontend sobre fixtures comunes, píxeles pares, contain + relleno, nunca estirar), "Render" (slice 5 convertirá el resultado a `filter_complex`; este slice NO genera ffmpeg) y "Decisiones de producto" (webcam-tapa-gameplay → gameplay entero con contain + relleno borroso + aviso; sin webcam se detiene antes, no es caso de `compute_layout`). B3 y B6 del plan se convierten en fixtures. `UpdateGamingProjectRequest.config: Optional[dict]` hoy (`backend/src/api/routes/gaming.py:38`); `_validate` da 422 con `exc.errors()` (l.69-73). El repo escribe `config = CAST(:config AS JSONB)` con `json.dumps(value)` (`gaming_project_repository.py` ~l.128): el valor debe ser dict, no modelo. Patrón `ConfigDict(extra="forbid", allow_inf_nan=False)` (`backend/src/editor_document.py:30-31`). El blur+vstack de `reaction_layout.py:191-271` y `reframing.py:1371-1446` es el patrón que slice 5 reproducirá; aquí solo se calcula geometría. `config` vuelve del repo como dict vía `_json_value`/`_serialize`. `shared/` no existe: se crea. Vitest corre con cwd `frontend/` e incluye `src/**/*.test.ts(x)` (`vitest.config.ts:11`); precedente de lectura cruzada: `readFileSync("../backend/src/migrations/sql/...")` en `frontend/src/server/clip-duration.integration.test.ts:8`.

## Cambios, archivo por archivo

### `shared/fixtures/gaming-layout/<caso>.json` — CREAR (10 fixtures)

Directorio nuevo en la raíz, un archivo por caso kebab-case. Forma exacta: `{"name": <caso>, "source": {"width": int, "height": int}, "config": {<GamingLayoutConfig completo>}, "expect": {<resultado exacto de compute_layout>}}`. `expect` lo calcula el implementador con el algoritmo de abajo y lo verifica contra los anclas de "Valores fijados". Casos (salvo indicación, config = caso 1 con el cambio dicho):

1. `default-split-webcam-corner` — src 1920×1080; `camera_rect` `{x:0.6,y:0.05,width:0.35,height:0.25}`, `gameplay_rect` `{x:0,y:0.3,width:1,height:0.7}`, resto por defecto.
2. `overlap-forces-contain-blur` — B3: src 1920×1080, `camera_rect` {x:0.6,y:0.05,width:0.35,height:0.25} (igual que el caso 1) y `gameplay_rect` {x:0,y:0.15,width:1,height:0.85} (solapan: intersección 0.35×0.15 normalizado); config pide `gameplay_mode:"center"`, `fill:"black"`, `camera_share:0.4` → el resultado ignora ambos y sale `full`+`blur`.
3. `center-mode-cover` — sin solape, `gameplay_mode:"center"` → `gameplay.image` == `gameplay.area`.
4. `black-fill` — `fill:"black"` sin solape → `fill:"black"`.
5. `camera-zoom-1-5` — `camera_zoom:1.5` → `camera.crop` más pequeño que con zoom 1.
6. `portrait-source-1080x1920` — fuente vertical; canvas sigue 1080×1920.
7. `odd-source-dimensions` — src 1919×1079 → toda salida par y dentro del canvas.
8. `hud-margin` — `hud_margin:0.1` → `gameplay.crop` es el `gameplay_rect` inset 10 % por lado.
9. `custom-captions-y` — `captions_y:0.7` → `caption_y` = 1344.
10. `share-20-80` — `camera_share:0.2` → `camera.area.height` = 384.

### `backend/src/gaming/__init__.py` y `backend/src/gaming/layout.py` — CREAR

`__init__.py` solo docstring. En `layout.py`:

- `class Rect(Model)` con el `Model` de `editor_document` o uno local idéntico (`extra="forbid"`, `allow_inf_nan=False`): `x,y,width,height: float = Field(ge=0, le=1)`, `width/height` además `gt=0`; `model_validator` exige `x+width<=1`, `y+height<=1` (epsilon 1e-9).
- `class GamingLayoutConfig(Model)`:
  - `schema_version: Literal[1] = 1` — ausente se asume v1 (no existen configs viejas; solo `1` pasa, otro valor → 422).
  - `camera_rect: Rect`, `gameplay_rect: Rect` — obligatorios, siempre explícitos en coords normalizadas (los presets de proporción son `camera_share`, no rects).
  - `camera_share: Literal[0.2, 0.3, 0.4] = 0.3` — presets 20/80, 30/70 (defecto), 40/60: fracción del alto del canvas para la cámara.
  - `camera_zoom: float = Field(default=1.0, ge=1.0, le=1.5)`.
  - `gameplay_mode: Literal["full", "center"] = "full"`; `fill: Literal["blur", "black"] = "blur"`.
  - `hud_margin: float = Field(default=0.0, ge=0.0, le=0.2)` — fracción del ancho/alto de `gameplay_rect` descontada por cada lado antes del fit.
  - `captions_y: float = Field(default=0.8, ge=0.0, le=1.0)` — fracción del alto del canvas.
  - `locked: bool = False` — lo consume la detección del slice 6; `compute_layout` no lo usa.
- `compute_layout(source_width: int, source_height: int, config: GamingLayoutConfig) -> dict` — pura, devuelve el dict de "Resultado" (abajo). `CANVAS_W=1080`, `CANVAS_H=1920`.

Algoritmo (fórmulas exactas; floats IEEE-754, mismo orden en ambos lenguajes):

1. `E(v) = floor(v/2)*2` para cada píxel de salida (`math.floor` / `Math.floor`). `camera_h = E(camera_share*1920)`; `camera.area = {0,0,1080,camera_h}`; `gameplay.area = {0,camera_h,1080,1920-camera_h}`.
2. Ventana de cámara en px fuente: `camera_rect` × dims fuente → zoom: dividir ancho y alto por `camera_zoom` alrededor del centro, clampar dentro de `[0,src_w]×[0,src_h]` → aspect-match "cover" al área (regla del paso 4 con `A = area_w/area_h`).
3. Ventana de gameplay: `gameplay_rect` inset por `hud_margin` (`x+=w*m`, `w*=1-2m`, igual en y) × dims fuente. Si `camera_rect` y `gameplay_rect` se solapan (intersección con ancho y alto ambos > 1e-9 en coords normalizadas; tocar solo el borde no es solape) → modo efectivo `full` y `fill="blur"` forzados, `overlap=true`; si no, modo y fill del config.
4. Aspect-match de una ventana `(wx,wy,ww,wh)` a aspecto `A`: si `ww/wh > A` → `ww' = wh*A` (encoger ancho); si no → `wh' = ww/A`. Recentrar sobre el centro. Snap: `w=E(ww')`, `h=E(wh')`; posición `px=E(clamp(cx-ww'/2, 0, src_w-ww'))`, `py` igual en y (E hacia abajo garantiza `px+w ≤ src_w`, valores pares).
5. `full` (contain): `s = min(area_w/cw, area_h/ch)` sobre la ventana ya snapeada; `iw=E(cw*s)`, `ih=E(ch*s)`; `image = {area.x+E((area_w-iw)/2), area.y+E((area_h-ih)/2), iw, ih}` (E fuerza offsets pares, imagen dentro del área; el resto lo cubre `fill`; aclaración del orquestador, ronda 2). `center` (cover): ventana aspect-matched al área (paso 4) y `image = area` exacto; desviación de aspecto por el snap ≤2 px.
6. `camera.image = camera.area` siempre (su ventana ya es cover del área). `caption_y = E(captions_y*1920)`. `overlap` = resultado del paso 3.

Resultado JSON (idéntico en ambos lados, enteros pares): `{"schema_version":1,"canvas":{"width":1080,"height":1920},"camera":{"area":R,"crop":R,"image":R},"gameplay":{"area":R,"crop":R,"image":R},"fill":"blur"|"black","caption_y":<int>,"overlap":<bool>}` con `R = {"x":int,"y":int,"width":int,"height":int}` en px. `crop` es la ventana en píxeles de la fuente; `area`/`image` están en coordenadas del canvas (`image` nunca sale del área: contain la centra dentro, center la iguala). `locked` no aparece en el resultado.

### `backend/src/api/routes/gaming.py` — MODIFICAR

- Import `from ...gaming.layout import GamingLayoutConfig`.
- `UpdateGamingProjectRequest.config: Optional[GamingLayoutConfig] = None` y en `_at_least_one_field` (o un segundo `model_validator`) rechazar `"config" in model_fields_set and config is None` → 422 (la columna es `NOT NULL`; `null` explícito no es "sin cambios").
- En el PATCH, `body.model_dump(exclude_unset=True, mode="json")` para que `config` llegue al repo como dict plano y `json.dumps` funcione.
- Nada más cambia: el 403 del flag sigue antes de parsear; `_validate` ya da 422 con detalle.

### `frontend/src/lib/gaming/layout.ts` — CREAR (sin `"use client"`)

- Tipos espejo: `GamingRect {x,y,width,height:number}`, `GamingLayoutConfig` (mismos campos, `schema_version` ausente o `1`), `GamingLayoutResult`.
- `parseGamingLayoutConfig(value: unknown): GamingLayoutConfig` — valida a mano (rangos, enums, rects dentro de 0-1, `schema_version===1`) y lanza `Error` con motivo; la UI del slice 4 la usará antes de pintar.
- `computeLayout(sourceWidth, sourceHeight, config): GamingLayoutResult` — mismo algoritmo, mismos `floor`/`min`/`max`/clamp (`Math.floor`, `Math.min`, `Math.max`).

## Muestras reales

| Muestra | Fuente | Contenido (recortado, sin PII) |
|---|---|---|
| `config` hoy es dict libre | `backend/src/api/routes/gaming.py:38` · 19/11/2026 | `config: Optional[dict] = None` |
| Escritura JSONB del repo | `backend/src/repositories/gaming_project_repository.py` ~l.128 | `config = CAST(:config AS JSONB)` y `params["config"] = json.dumps(value)` |
| Precedente lectura cruzada frontend→repo | `frontend/src/server/clip-duration.integration.test.ts:8` · 19/11/2026 | `readFileSync("../backend/src/migrations/sql/20261025_0004_default_clip_length.sql", "utf8")` |
| Include de vitest y cwd | `frontend/vitest.config.ts:11` · 19/11/2026 | `include: ["src/**/*.test.ts", "src/**/*.test.tsx"]`; rutas relativas a `frontend/` |
| Helpers de paridad | `backend/src/media/ffmpeg.py:27-36` · 19/11/2026 | `round_to_even`/`clamp_even` truncan a par (`value - value % 2`) |

## Valores fijados

| Valor | medido / supuesto | Evidencia o riesgo |
|---|---|---|
| Canvas fijo 1080×1920 | supuesto | Plan 021; el render del slice 5 ya produce 1080×1920 |
| `E(v)=floor(v/2)*2` (snap hacia abajo) | supuesto | `round_to_even` existente trunca igual; `math.floor`/`Math.floor` idénticos. Riesgo: sesgo ≤2 px, aceptado |
| `camera_share` `Literal[0.2,0.3,0.4]` default `0.3` | supuesto | Plan 021: presets 20/80, 30/70 por defecto, 40/60 |
| `schema_version` ausente → 1, otro valor → 422 | supuesto | No hay configs persistidas; `Literal[1]` con default versiona sin romper envíos mínimos |
| `config:null` en PATCH → 422 | supuesto | Columna `NOT NULL`; hoy `null` escribiría JSON `null` y GET devolvería `config: null` |
| Anclas `default-split-webcam-corner` (src 1920×1080): `camera.area={0,0,1080,576}`, `camera.crop={1234,54,506,270}`, `gameplay.area={0,576,1080,1344}`, `gameplay.crop={0,324,1920,756}`, `gameplay.image={0,1036,1080,424}`, `fill="blur"`, `caption_y=1536`, `overlap=false` | supuesto | Calculado a mano con el algoritmo; si difieren, el algoritmo o la cuenta están mal |
| Anclas `overlap-forces-contain-blur` (`camera_share:0.4`): `camera.area.height=768`, `camera.crop={1298,54,378,270}`, `gameplay.area={0,768,1080,1152}`, `gameplay.crop={0,162,1920,918}`, `gameplay.image={0,1086,1080,516}`, `fill="blur"`, `overlap=true` | supuesto | Calculado con script de referencia (19/11/2026) a partir de los rects del caso 2; prueban el override de B3 |
| `hud_margin` default `0.0` tope `0.2`; `captions_y` default `0.8` rango 0-1 | supuesto | Plan no fija defaults; `0.0` deja el gameplay literalmente entero (B3); `0.8` cae en el área de gameplay para los 3 presets y la UI del slice 4 acota el input |

## Casos borde

| # | Caso | Se comprueba con |
|---|---|---|
| B1 | Si `compute_layout` recibe cualquier config válida, toda coordenada y dimensión de salida es entera par, dentro del canvas, y ninguna imagen se estira (contain ⇒ `image` dentro de `area`; center ⇒ `image == area`) | `test_gaming_layout.py` y `layout.test.ts`: aserción programática sobre los 10 fixtures (B6 del plan) |
| B2 | Si `camera_rect` y `gameplay_rect` se solapan, el resultado fuerza contain+blur y `overlap=true` aunque el config pida `center`+`black` | fixture `overlap-forces-contain-blur` en ambos tests (B3 del plan) |
| B3 | Si la fuente tiene dimensiones impares o no-16:9, el snap `E` mantiene pares y clamps sin salirse de la fuente | fixtures `odd-source-dimensions` y `portrait-source-1080x1920` |
| B4 | Si el PATCH trae `config` con campo extra, `schema_version:2`, `camera_zoom:1.6`, rect fuera de 0-1 o `config:null`, responde 422 sin tocar la fila; con config válida responde 200 y GET devuelve el mismo dict | `test_gaming_projects.py` |
| B5 | Si una ventana snapeada (cámara o gameplay) o `iw`/`ih` queda con ancho o alto menor que 2 px (rect diminuto, fuente de 1-3 px), `compute_layout` lanza `GamingLayoutError(ValueError)` y `computeLayout` lanza `Error("gaming layout: window smaller than 2px")`: nunca ancho 0, NaN ni división por cero; `hud_margin` mayor que 0.2 → 422 (aclaración del orquestador, ronda 2) | tests unit en ambos lados: fuente 1×1 y `gameplay_rect.width=0.0005` lanzan; fixture `hud-margin` sigue sin lanzar |

## Lo que NO cambia

| Comportamiento que sigue igual | Se comprueba con |
|---|---|
| Render de highlights y tasks sin config gaming | `cd backend && REDIS_HOST=127.0.0.1 REDIS_PORT=16397 .venv/bin/pytest --no-cov -q -p no:cacheprovider tests/unit/test_task_service.py` → sin `failed` |
| CRUD `/gaming/*` salvo la validación de `config` | `cd backend && REDIS_HOST=127.0.0.1 REDIS_PORT=16397 .venv/bin/pytest --no-cov -q -p no:cacheprovider tests/integration/test_gaming_projects.py` → sin `failed` nuevos |
| Frontend `/gaming` y flags | `cd frontend && ./node_modules/.bin/vitest run src/app/gaming src/lib/feature-flags.test.ts` → sin `failed` |

## Criterios de aceptación

| # | Tiene que cumplirse | Se comprueba con | Estado |
|---|---|---|---|
| 1 | Los fixtures existen (10 originales más 2 de offset impar, ronda 2) | `ls shared/fixtures/gaming-layout/*.json \| wc -l` → `12` | ❌ |
| 2 | Backend: fixtures + validador Pydantic | `cd backend && REDIS_HOST=127.0.0.1 REDIS_PORT=16397 .venv/bin/pytest --no-cov -q -p no:cacheprovider tests/unit/test_gaming_layout.py` → `passed`, sin `failed` | ❌ |
| 3 | Frontend: los MISMOS fixtures | `cd frontend && ./node_modules/.bin/vitest run src/lib/gaming/layout.test.ts` → `passed`, sin `failed` | ❌ |
| 4 | PATCH valida con el modelo real | `grep -n "GamingLayoutConfig" backend/src/api/routes/gaming.py` → import + tipo del campo; `test_gaming_projects.py` 422/200 → `passed` | ❌ |
| 5 | Tipos y lint | `cd frontend && ./node_modules/.bin/tsc --noEmit` → `0`; `cd backend && .venv/bin/python -m compileall -q src/gaming src/api/routes/gaming.py; echo $?` → `0` (el entorno del backend no trae ruff ni otro linter) | ❌ |

## Tests

Obligatorios (§9: parsers y geometría compartida).
- `test_gaming_layout.py`: carga `shared/fixtures/gaming-layout/*.json` (`Path(__file__).resolve().parents[3] / "shared" / "fixtures" / "gaming-layout"`); por fixture: `GamingLayoutConfig.model_validate(config)` → `compute_layout(source.width, source.height, cfg)` == `expect` (dict exacto). Además aserción B1 programada: todos los ints pares, `0 ≤ x`, `x+width ≤ canvas`, `image` dentro de `area` o igual a `area`. Tests de rechazo: `schema_version=2`, campo extra, `camera_zoom=1.6`, rect `x+width>1`, `hud_margin=0.3`, `captions_y=1.5` → `ValidationError`.
- `layout.test.ts`: mismo bucle con `readFileSync(new URL("../../../../shared/fixtures/gaming-layout/<caso>.json", import.meta.url), "utf8")` (el test está en `src/lib/gaming/`); `parseGamingLayoutConfig` + `computeLayout` → `toEqual(expect)`; mismos casos de rechazo.
- `test_gaming_projects.py`: al test de PATCH — config válida (fixture 1) → 200 y GET devuelve el mismo dict; `config` con zoom 2 / campo extra / `null` → 422; `game_title` junto a `config` inválida sigue 422.

## FUERA de alcance

- Generar `filter_complex`/ffmpeg desde el resultado (slice 5), vista previa canvas y endpoint de media (slice 4), detección y uso de `locked` (slice 6), seguimiento suave y HUD real (slice 8), lectura de `gaming_projects.config` para render (slice 5).
- Merge parcial de `config` en PATCH (sigue reemplazo entero, supuesto del spec 023); migración Prisma, frontend de edición, iOS, API keys.

## Supuestos

- `compute_layout` recibe el modelo ya validado; quien tenga un dict crudo (repo, request) lo pasa por `GamingLayoutConfig.model_validate` primero — el dict guardado siempre fue válido al escribirse.
- `center` = cover con recorte centrado de la ventana (nunca stretch); `full` = contain con `fill` detrás. `overlap` fuerza `full`+`blur`: gameplay completo legible es la decisión de producto del plan.
- `camera.image` es siempre `camera.area`: la ventana `crop` ya viene cover-matched y con zoom.
- 10 fixtures cubren B3/B6 y los modos; si el implementador necesita uno más, se agrega al mismo directorio sin cambiar specs.

## Preguntas que bloquean

ninguna

## Aclaraciones

ninguna
