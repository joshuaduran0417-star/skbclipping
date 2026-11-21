# 027 — Gaming: face suggestions and activity candidates

Contexto: Etapas 3–5 del handoff `HANDOFF_COPILOT_GAMING_CONTINUACION.md` y plan `021-gaming-module-plan`.

## Alcance implementado

- `POST /gaming/projects/{id}/detect` encola un análisis ligero del upload propio; el worker vuelve a verificar propietario y referencia antes de leer el archivo.
- YuNet muestrea hasta 10 fotogramas y solo propone un recorte alrededor de una cara con detecciones estables. El estado y la sugerencia se guardan en `gaming_projects.detection`.
- La interfaz muestra la sugerencia con borde discontinuo. El usuario decide aplicarla y todavía debe seleccionar gameplay manualmente. Un resultado sin rostro estable queda en `needs_manual`; el fallo de cola o análisis se comunica sin inventar regiones.
- La composición permite bloquear regiones, usar gameplay completo o recorte central, y añadir un margen de seguridad manual para HUD. Estas opciones usan la misma configuración para preview y render.
- Solo en tareas Gaming, los picos de audio y actividad visual pueden aportar candidatos de reserva al generador existente. Las selecciones de IA mantienen prioridad y los candidatos solapados se descartan.

## Límites deliberados

- Una cara estable no prueba por sí sola que sea una facecam: la región es una sugerencia para revisar, no una detección confirmada del overlay.
- No se detecta automáticamente el rectángulo de gameplay ni el HUD.
- Los picos de audio/movimiento no identifican kills, victorias u otros eventos concretos.
- No hay seguimiento facial o de acción, suavizado dinámico, zoom inteligente, OCR ni reconocimiento del título del juego.
- La configuración y el acceso de la página continúan detrás del flag actual. Los cinco encuadres de LIVE no cambian.

## Verificación focalizada

- `cd backend && .venv/bin/pytest --no-cov tests/unit/test_gaming_detection.py tests/unit/test_video_service.py tests/unit/test_task_service.py`
- `cd frontend && ./node_modules/.bin/vitest run src/app/gaming/gaming.test.tsx src/app/api/gaming/[...path]/route.test.ts`
- `cd frontend && ./node_modules/.bin/tsc --noEmit`
