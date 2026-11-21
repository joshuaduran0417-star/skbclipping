# 028 — Gaming: medición pura del layout (facecam y gameplay) sobre frames

Fecha: 19/11/2026 · Slice: S1 de 4 (detección fiable de gameplay/facecam, GATE 1 del 19/11/2026) · Estado: APROBADO (GATE 2, 19/11/2026)

## Objetivo

Existe `backend/src/gaming/layout_detect.py`, un módulo puro que, dados frames ya muestreados (arrays numpy) y las caras ya detectadas por frame, clasifica el layout (`overlay`, `stacked`, `side`, `none`, `ambiguous`) y devuelve `camera_rect`/`gameplay_rect` normalizados solo cuando la confianza es al menos 0.75; si no, `needs_manual` sin regiones.

## Contexto mínimo

Plan `021-gaming-module-plan` (sección Detección: umbral conservador, nunca inventar rectángulos). Hoy `backend/src/gaming/detection.py` (sin commitear, specs 026/027) sugiere una cámara como cara×3.2/×2.8 y deja el gameplay siempre manual; este slice NO lo toca: S2 conectará el módulo nuevo al worker, S3 lo valida con 5-8 clips reales de Joshua en `~/gaming-fixtures/` (no se commitean) y S4 lo muestra en la UI, donde una sugerencia nunca se aplica sola. Por eso cada umbral de este spec es PROVISIONAL y los tests son sintéticos. El esquema de salida es `Rect` de `backend/src/gaming/layout.py:32-44` (0..1, `x+width` hasta 1). `backend/src/media/*` es de LIVE: no se importa ni se modifica.

## Cambios, archivo por archivo

### `backend/src/gaming/layout_detect.py` — CREAR

Solo `numpy`, `cv2` y stdlib; sin IO de video, red, DB ni logging de datos. Exporta:
- `FaceBox = tuple[float, float, float, float, float]` — `(x, y, w, h, score)` en px del frame, mismo formato que `YuNetFaceDetector.detect`.
- `@dataclass(frozen=True) class LayoutMeasurement`: `status: Literal["detected","needs_manual"]`, `layout_type: Literal["overlay","stacked","side","none","ambiguous"]`, `camera_rect: dict | None`, `gameplay_rect: dict | None`, `confidence: float` (0..1, 3 decimales), `evidence: dict[str, float]`, `reason: str | None`; método `to_dict() -> dict` con esas 7 claves.
- `measure_layout(frames: Sequence[np.ndarray], faces: Sequence[Sequence[FaceBox]]) -> LayoutMeasurement`.
- Las constantes de "Valores fijados" como constantes de módulo con esos nombres exactos.

Errores de contrato (`ValueError`, son bugs del llamador): `len(faces) != len(frames)`; un frame que no es `uint8`; `ndim` distinto de 2, o 3 con canal distinto de 3; frames de tamaños distintos; ancho mayor que `MAX_FRAME_WIDTH`. Los frames de 3 canales se pasan a gris con `cv2.cvtColor(COLOR_BGR2GRAY)`; los cálculos van en `float32`. `W`, `H` = ancho y alto del frame; `n` = número de frames.

Algoritmo (en este orden; el primer paso que corta define el resultado):
1. Si `n` es menor que `MIN_FRAMES` → `needs_manual`, `none`, `too_few_frames`.
2. Caras válidas: `score` al menos `MIN_FACE_SCORE`, `w` y `h` al menos 2. Distancia entre caras = `hypot(dcx/W, dcy/H)` de sus centros. Para cada cara válida como ancla, su cluster toma en cada frame la cara más cercana a distancia hasta `FACE_CLUSTER_RADIUS` (máximo una por frame). Ancla elegida = mayor (frames del cluster, score medio); empate → la primera por (índice de frame, orden en la lista). `face_ratio` = frames del cluster / `n`. Si es menor que `MIN_FACE_RATIO` o no hay caras → `none`, `no_stable_face`. Si otra cara a más de `2×FACE_CLUSTER_RADIUS` del ancla tiene su propio cluster con ratio al menos `MIN_FACE_RATIO` → `ambiguous`, `multiple_stable_faces`. Cara de referencia `(fx, fy, fw, fh)` = mediana por componente de las cajas del cluster; centro `(cx, cy)`.
3. Perfil de línea (para bordes horizontales; los verticales son lo mismo traspuesto): por frame `D = G[1:, c0:c1] - G[:-1, c0:c1]`, columnas partidas en `S` trozos con `np.array_split`, `seg_t[y, s] = abs(media de D[y] en el trozo s)`; el índice `y` es el borde `b = y + 1` (filas `[0,b)` arriba, `[b,H)` abajo). `M = mediana temporal de seg_t` (eje frames).
4. Pico en la ventana de índices `[a, e)` recortada a `[0, len)`, solo si mide al menos 4: `T = max(MIN_PEAK, PEAK_RATIO × mediana(M[a:e]))`, `y* = argmax` (primero); se acepta si `M[y*]` es al menos `T`. `contrast = min(1, M[y*] / (2T))`; `agreement` = fracción de frames cuyo `max(seg_t[max(0,b-1-tol) : b+tol])` es al menos `T`, con `tol = max(2, round(0.01 × dimensión))`.
5. Candidato `overlay` (`S=1`): bordes verticales con banda de filas `[floor(fy), ceil(fy+fh))`; horizontales con banda de columnas `[floor(fx), ceil(fx+fw))`. Ventanas: izquierda `[floor(cx-BORDER_OUTER·fw), ceil(cx-BORDER_INNER·fw))`, derecha `[floor(cx+BORDER_INNER·fw), ceil(cx+BORDER_OUTER·fw))`, arriba y abajo igual con `cy`, `fh`. Lado sin pico: es el borde del frame (no medido) si su extremo exterior lo alcanza (izquierda: `cx-BORDER_OUTER·fw` como mucho 0; derecha: `cx+BORDER_OUTER·fw` al menos `W`; arriba y abajo igual con `cy`, `fh`, `H`); si no, no hay overlay. Exige al menos un borde medido vertical Y uno horizontal, área del rect hasta `MAX_OVERLAY_AREA` y `motion_ratio` al menos `MIN_MOTION_RATIO`, donde `motion(R)` = media sobre pares consecutivos de `mean(abs(G[t+1]-G[t]))` en los píxeles de `R` y `motion_ratio = motion(fuera) / max(motion(dentro), MOTION_FLOOR)`. `gameplay_rect = {0,0,1,1}`. Confianza = min(`face_ratio`, min `agreement`, min `contrast` de los bordes medidos).
6. Candidatos separados: `stacked` (bordes horizontales, banda `[0,W)`) y `side` (verticales, banda `[0,H)`), `S = SPLIT_SEGMENTS`, ventana `[floor(SPLIT_MIN·dim), ceil(SPLIT_MAX·dim))`. Por trozo `T_s = max(MIN_PEAK, PEAK_RATIO × mediana de M[ventana, s])`; una fila cruza si al menos `SPLIT_MIN_SEGMENTS` trozos cumplen `M[y,s]` al menos `T_s`; de esas filas gana la de mayor media de `M[y,:]`. Si la cara queda entera de un lado (en `stacked`: `fy+fh` hasta `b` o `fy` desde `b`; en `side` lo mismo con `fx+fw` y `fx`), cámara = ese panel y gameplay = el otro; si la cruza, no hay candidato. Exige `motion(gameplay)/max(motion(cámara), MOTION_FLOOR)` al menos `MIN_MOTION_RATIO`. `contrast = min(1, media M[b-1,:] / (2 × media T_s))`; `agreement` = fracción de frames con alguna fila `y` en `[max(0,b-1-tol), b+tol)` donde al menos `SPLIT_MIN_SEGMENTS` trozos cumplen `seg_t[y,s]` al menos `T_s`. Confianza = min(`face_ratio`, `agreement`, `contrast`).
7. Cero candidatos → `none`, `no_layout_borders`. Más de uno → `ambiguous`, `ambiguous_layout`. Uno → ese tipo; `detected` con `reason=None` si la confianza es al menos `DETECTED_CONFIDENCE`, si no `needs_manual`, `low_confidence`.
8. Regiones solo en `detected` (en cualquier otro caso ambas `None`). Normalizar en px enteros: `x = round(L/W, 4)`, `width = round(round(R/W, 4) - x, 4)`, igual en y. `confidence` = 0.0 en `none`/`ambiguous`/`too_few_frames`. `evidence` siempre con estas claves numéricas, redondeadas a 4 decimales: `frames` (`n`), `face_frames` y `face_ratio` (del cluster), `candidates` (cuántos pasaron el paso 5-6) y, solo con exactamente un candidato, `border_agreement`, `contrast`, `motion_ratio` y `measured_borders` (lados medidos: 2-4 en overlay, 1 en stacked/side) de ese candidato; lo no calculado vale 0.

### `backend/tests/unit/test_gaming_layout_detect.py` — CREAR

Tests sintéticos (ver "Tests"); el docstring del archivo dice "synthetic frames, not real captures".

## Muestras reales

No hay frames reales en S1 (llegan en S3); estos son los contratos reales que el módulo consume o imita:

| Muestra | Fuente | Contenido (recortado, sin PII) |
|---|---|---|
| Formato de caja YuNet | `backend/src/media/face_detection.py:29` · 19/11/2026 | `FaceBox = Tuple[float, float, float, float, float]  # (x, y, w, h, score) in px` |
| Esquema de salida | `backend/src/gaming/layout.py:32-44` · 19/11/2026 | `Rect`: `x,y` en `[0,1]`, `width,height` en `(0,1]`, `x + width must not exceed 1` (epsilon 1e-9) |
| Umbral de pico de LIVE (se copia, no se importa) | `backend/src/media/reaction_layout.py:67` · 19/11/2026 | `if region[index] < max(10., float(np.median(region)) * 2.5): return None` |
| Score mínimo actual de Gaming | `backend/src/gaming/detection.py:17` · 19/11/2026 | `MIN_FACE_SCORE = 0.65` |

## Valores fijados

| Valor | medido / supuesto | Evidencia o riesgo |
|---|---|---|
| `MIN_FRAMES=4`, `MAX_FRAME_WIDTH=960`, `MIN_FACE_SCORE=0.65`, `FACE_CLUSTER_RADIUS=0.05`, `MIN_FACE_RATIO=0.5` | supuesto | PROVISIONAL hasta S3. 960 = `YUNET_MAX_INPUT_WIDTH`; riesgo: S2 debe reducir antes de llamar |
| `BORDER_INNER=0.75`, `BORDER_OUTER=4.0`, `MIN_PEAK=10.0`, `PEAK_RATIO=2.5`, `MAX_OVERLAY_AREA=0.5` | supuesto | PROVISIONAL. Riesgo: insets mayores que 8 caras de ancho o sin contraste de tono con el gameplay quedan en manual |
| `SPLIT_SEGMENTS=10`, `SPLIT_MIN_SEGMENTS=9`, `SPLIT_MIN=0.15`, `SPLIT_MAX=0.85` | supuesto | PROVISIONAL. Riesgo: paneles menores que 15 % no se detectan |
| `MIN_MOTION_RATIO=1.5`, `MOTION_FLOOR=1.0` | supuesto | PROVISIONAL. Riesgo: gameplay en menú estático → manual (conservador) |
| `DETECTED_CONFIDENCE=0.75` | supuesto | Decisión de Joshua en GATE 1 |
| El algoritmo resuelve los escenarios 1-9 de "Tests" y el de 1 frame | medido | prototipo desechable `.venv/bin/python -I proto3.py 10` (scratchpad, fuera del repo) → 10 semillas: todos los esperados; confianza mínima de positivos `0.875`; error de rect `0` |
| cv2 y numpy disponibles, scipy no | medido | `.venv/bin/python -c "import cv2, numpy; print(cv2.__version__, numpy.__version__)"` → `4.13.0 2.4.4`; `import scipy` → `ModuleNotFoundError` |

## Casos borde

| # | Caso | Se comprueba con |
|---|---|---|
| B1 | Si el resultado es `detected`, ambos rects validan con `Rect(**rect)`, `GamingLayoutConfig(camera_rect=..., gameplay_rect=...)` construye y `compute_layout(1920, 1080, cfg)` no lanza | `test_detected_rects_are_valid_layout_inputs` sobre los escenarios 1-4 de Tests |
| B2 | Si es `overlay`, `gameplay_rect == {"x":0.0,"y":0.0,"width":1.0,"height":1.0}` | `test_overlay_corners` (los 12 casos) |
| B3 | Si es `stacked` o `side`, cámara y gameplay no se solapan y juntos cubren el frame (suma de alturas o anchos = 1.0 con tolerancia 1e-4) | `test_stacked_camera_top`, `test_side_camera_left` |
| B4 | Si el status es `needs_manual`, `camera_rect` y `gameplay_rect` son `None` | `test_no_face`, `test_face_without_borders`, `test_two_stable_faces`, `test_overlay_and_split_ambiguous`, `test_low_confidence` |
| B5 | Si el inset toca dos bordes del frame, los lados no medidos valen exactamente 0 o 1 | `test_overlay_touching_frame_edges` |
| B6 | Si los frames tienen tamaños distintos, `len(faces)` difiere, el dtype no es `uint8` o el ancho pasa de 960, lanza `ValueError` | `test_contract_errors` parametrizado con esos 4 casos |
| B7 | Si hay 1 o 3 frames, `needs_manual`/`too_few_frames`, `evidence["frames"]` igual a `n` y rects `None` | `test_too_few_frames` parametrizado con 1 y 3 |

## Lo que NO cambia

no aplica: el slice solo crea archivos; aun así `detection.py`, `layout.py` y `backend/src/media/` quedan intactos (criterios 3 y 4).

## Criterios de aceptación

| # | Tiene que cumplirse | Se comprueba con | Estado |
|---|---|---|---|
| 1 | Tests sintéticos del módulo pasan | `cd backend && REDIS_HOST=127.0.0.1 REDIS_PORT=16397 .venv/bin/pytest --no-cov -q -p no:cacheprovider tests/unit/test_gaming_layout_detect.py` → sin `failed`, al menos `25 passed` | ❌ |
| 2 | Tests gaming existentes siguen verdes | `cd backend && REDIS_HOST=127.0.0.1 REDIS_PORT=16397 .venv/bin/pytest --no-cov -q -p no:cacheprovider tests/unit/test_gaming_detection.py tests/unit/test_gaming_layout.py` → sin `failed`, al menos `48 passed` | ❌ |
| 3 | Módulos LIVE intactos (desde la raíz) | `git diff --stat -- backend/src/media` → salida vacía | ❌ |
| 4 | `detection.py` intacto (desde la raíz) | `shasum -a 256 backend/src/gaming/detection.py` → empieza por `3085ef304f07ce40` | ❌ |
| 5 | Compila y es puro | `cd backend && .venv/bin/python -m compileall -q src/gaming; echo $?` → `0`; `grep -c -e VideoCapture -e "import os" -e requests -e asyncpg -e "from ..media" src/gaming/layout_detect.py` → `0` | ❌ |

## Tests

Obligatorios (§9: parser de señal). Sintéticos, generados dentro del test con numpy/cv2, nunca presentados como capturas reales. Generador con `rng = np.random.default_rng(seed)` y `rs = np.random.default_rng(seed + 1000)`, 8 frames `uint8` 2D:
- Gameplay (nuevo por frame): `rng.integers(0,256,(h//16, w//16))` en float32 escalado a `(w,h)` con `INTER_LINEAR`, más `rng.normal(0,20,(h,w))`, recortado a 0..255.
- Cámara: tono estático `30 + rs.normal(0,6,(ch,cw))` fijo por clip, más `rng.normal(0,3)` por frame. Cara: elipse rellena valor 200 con semiejes `fw/2, fh/2` en la caja; caja inyectada `(fx+jx, fy+jy, fw, fh, 0.9)` con `jx, jy = rng.integers(-1, 2, 2)`.

Escenarios (tolerancia de rect 0.01; overlay en semillas 0, 1 y 2):
1. `test_overlay_corners` (4 esquinas × 3 semillas), 640×360, inset 192×108 a 19 px del borde lateral y 10 px del vertical, cara 40×40 centrada → `detected`, `overlay`, rect ≈ `(x/640, y/360, 0.3, 0.3)`, confianza al menos 0.75.
2. `test_overlay_touching_frame_edges`: arriba-derecha a 0 px → `y == 0.0` y `x + width == 1.0`.
3. `test_stacked_camera_top`, 360×640: panel cámara filas 0..224 a ancho completo, cara 60×60 en `(150, 82)` → cámara ≈ `(0,0,1,0.35)`, gameplay ≈ `(0,0.35,1,0.65)`.
4. `test_side_camera_left`, 640×360: panel cámara columnas 0..192, cara 50×50 en `(71,155)` → cámara ≈ `(0,0,0.3,1)`, gameplay ≈ `(0.3,0,0.7,1)`.
5. `test_no_face`: sin caras → `none`, `no_stable_face`, confianza 0.0. 6. `test_face_without_borders`: elipse 40×40 en `(300,160)` sobre gameplay sin inset → `none`, `no_layout_borders`.
7. `test_two_stable_faces`: dos insets 192×108 en `y=10`, `x=19` y `x=429`, cara en cada uno → `ambiguous`, `multiple_stable_faces`.
8. `test_overlay_and_split_ambiguous`: escenario 3 más `cv2.rectangle` valor 230, grosor 3, de `(90, 32)` a `(270, 192)` → `ambiguous`, `ambiguous_layout`, `evidence["candidates"] == 2`.
9. `test_low_confidence`: escenario 1 (arriba-izquierda, semilla 0) sin caras en los frames 5-7 → `needs_manual`, `overlay`, `low_confidence`, confianza 0.625.
10. `test_bgr_matches_gray`: escenario 1 en BGR (`GRAY2BGR`) da los mismos rects que en gris. 11. Los tests de B1, B6 y B7.

## FUERA de alcance

- Muestreo de video, worker, endpoint y guardado en `gaming_projects.detection` (S2); script de validación con clips reales (S3); UI y botón de aplicar sugerencia (S4).
- Cambios a `backend/src/gaming/detection.py`, `layout.py`, `render.py`, `backend/src/media/*`, esquemas, migraciones, `.env.example` y dependencias.
- Tracking, HUD, OCR, reconocimiento de juego o eventos.

## Supuestos

- La lógica de `_edge_peak` se copia (no se importa): es privada de LIVE y un cambio allá movería Gaming sin aviso.
- Frames de tamaños distintos son `ValueError` y no `needs_manual`: S2 controla el muestreo y un tamaño mixto es un bug suyo.
- Rects omitidos bajo el umbral: S4 solo muestra sugerencias `detected`; `layout_type` y `evidence` quedan para diagnóstico.

## Preguntas que bloquean

ninguna

## Aclaraciones

ninguna
