# Handoff para Claude: continuar Gaming en SKUBI CLIPPING

**Fecha:** 2026-11-19
**Repositorio:** `joshuaduran0417-star/skbclipping`
**Rama actual:** `feat/s1-maintenance-editor-presence`
**Estado:** trabajo local sin commit, push, PR ni despliegue.

## Instrucción inicial

Lee completo este handoff y también [`HANDOFF_COPILOT_GAMING_CONTINUACION.md`](../../Downloads/HANDOFF_COPILOT_GAMING_CONTINUACION.md) antes de editar. Después inspecciona `git status` y los cambios existentes: el MVP y la continuación de IA están en el worktree y deben conservarse. No hagas `reset`, `checkout` para descartar cambios, commit, push, PR ni despliegue sin autorización explícita.

Continúa en la página y ruta existentes `/gaming`. No crees otra sección, ruta ni entrada de navegación. **No cambies los cinco encuadres de LIVE** (Auto 9:16, Imagen completa 9:16, Paneo del hablante, Pantalla dividida, Original) ni abras el feature flag a usuarios normales.

## Objetivo del trabajo

Ya se implementó el MVP manual pedido: cargar una fuente propia, marcar cámara y gameplay, componer vertical 9:16, ajustar la distribución, revisar video real en preview y generar MP4 mediante el pipeline existente. La continuación de IA está parcialmente implementada; Claude debe seguir desde el estado real del repositorio, no rehacerlo ni asumir que toda la IA está terminada.

## Implementado en el worktree

### MVP de composición

- Selector de uploads del usuario en [`frontend/src/app/gaming/gaming-workspace.tsx`](frontend/src/app/gaming/gaming-workspace.tsx).
- Preview de video real con composición en canvas; selección manual de cámara y gameplay.
- Proporciones 20/30/40, zoom, relleno, composición compartida con el render y generación MP4 a través de la tarea normal.
- Proxy de media autenticado, con validación de propiedad y soporte de Range en `frontend/src/app/api/gaming/[...path]/`.
- Render FFmpeg en [`backend/src/gaming/render.py`](backend/src/gaming/render.py); la configuración se valida, se guarda en el proyecto y se copia como snapshot a la tarea.
- Proyectos y estados existentes definidos por la migración `gaming_projects`; no se modificaron las tablas ni el flujo de los cinco encuadres LIVE.

### IA / automatización parcial

- [`backend/src/gaming/detection.py`](backend/src/gaming/detection.py) usa YuNet y hasta 10 fotogramas para sugerir una región alrededor de una cara estable.
- El análisis se encola desde `POST /gaming/projects/{id}/detect`; el worker revalida usuario, tarea y upload y persiste el estado. La interfaz permite revisar/aplicar la sugerencia y volver a analizar.
- El detector **no confirma que la cara sea una facecam ni identifica el rectángulo de gameplay**. Gameplay sigue siendo selección manual. Si el detector no está disponible o no encuentra una cara estable, el proyecto queda en `needs_manual`; no se inventan regiones.
- La interfaz permite bloquear regiones, elegir gameplay completo o recorte central, y aplicar un margen HUD manual. No es detección automática del HUD ni seguimiento inteligente.
- Solo para tareas Gaming, los picos existentes de audio y actividad visual pueden incorporarse como candidatos de reserva al generador normal. Las selecciones de IA tienen prioridad y se descartan candidatos solapados. Esto **no clasifica** kills, victorias, fails u otros eventos.
- Especificación de esta continuación: [`docs/specs/027-gaming-ai-detection-activity.md`](docs/specs/027-gaming-ai-detection-activity.md). Spec del MVP: [`docs/specs/026-gaming-mvp-layout-preview-export.md`](docs/specs/026-gaming-mvp-layout-preview-export.md). Diseño aprobado: [`docs/specs/021-gaming-module-plan.md`](docs/specs/021-gaming-module-plan.md).

## Pendiente; no simular ni presentar como terminado

1. Detección confiable de gameplay y de facecam superpuesta frente a facecam separada; si no hay evidencia suficiente, dejar la selección manual.
2. Pruebas con videos reales: 16:9 con cámara separada, overlay, cámara/gameplay apilados, sin cámara, cámara que cambia de posición, HUD en esquinas, varias resoluciones y audio. No hay clips de prueba reales disponibles en este worktree.
3. Seguimiento facial y del personaje/acción, suavizado temporal y zoom inteligente. No añadir controles hasta conectarlos a un resultado real.
4. Protección HUD automática. El margen actual es manual y solo ajusta la geometría.
5. Reconocimiento del juego mediante metadatos/visión/OCR. No declarar un título reconocido; mantener `game_title` ausente o “no identificado” hasta tener señal fiable.
6. Eventos específicos de juego. Los picos audio/visuales actuales solo proponen momentos de actividad.
7. Controles de subtítulos/estilo y verificación de que no cubran rostro o HUD; actualmente se reutiliza el comportamiento del pipeline existente.
8. Revisión de regresión de preview y MP4, especialmente sincronía, fuente con overlay y proporciones/aspectos distintos.

Implementa en slices pequeños. Reutiliza el detector/modelos, geometría, cola, facturación, workers, render y servicios existentes antes de añadir infraestructura. No instales dependencias sin justificarlo. Actualiza el changelog en el PR correspondiente, con su enlace real; todavía no hay PR Gaming.

## Archivos principales

- UI y preview: `frontend/src/app/gaming/gaming-workspace.tsx`, `frontend/src/app/gaming/page.tsx`, `frontend/src/app/gaming/gaming.test.tsx`.
- API/media y queue: `backend/src/api/routes/gaming.py`, `backend/src/workers/tasks.py`, `backend/src/repositories/gaming_project_repository.py`.
- Render y task pipeline: `backend/src/gaming/render.py`, `backend/src/services/task_service.py`, `backend/src/services/video_service.py`, `backend/src/video_utils.py`.
- Tests nuevos: `backend/tests/unit/test_gaming_detection.py`, `test_gaming_render.py`, `test_gaming_media_route.py`, `test_gaming_task_config.py`; hay casos Gaming adicionales en `test_task_service.py` y `test_video_service.py`.
- Mensajes localizados en los seis catálogos `frontend/messages/*/shell.json`.

## Verificación ya ejecutada

Resultados de la última verificación:

```text
cd backend && .venv/bin/pytest --no-cov tests/unit/test_gaming_detection.py tests/unit/test_gaming_render.py tests/unit/test_gaming_media_route.py tests/unit/test_gaming_task_config.py tests/unit/test_task_service.py tests/unit/test_video_service.py
83 passed

cd frontend && ./node_modules/.bin/vitest run src/app/gaming/gaming.test.tsx src/app/api/gaming/[...path]/route.test.ts
14 passed

cd frontend && ./node_modules/.bin/tsc --noEmit
passed

cd frontend && ./node_modules/.bin/eslint src/app/gaming/gaming-workspace.tsx src/app/gaming/gaming.test.tsx
passed
```

También pasaron `compileall` para los módulos backend editados, validación JSON de catálogos y `git diff --check`. El modelo YuNet incluido existe y el detector carga. Las pruebas de detección usan detector simulado: **no equivalen a validar con una grabación real**.

## Cambios locales que hay que preservar

- El worktree contiene cambios sin commit correspondientes al MVP y a esta continuación; vuelve a revisar `git status` antes de actuar.
- [`.env.example`](.env.example) ya estaba modificado antes de este handoff. No lo incluyas en un commit; el archivo local puede contener valores sensibles y deben rotarse si son credenciales reales.
- No despliegues ni abras el flag. La página continúa bajo el gate existente; el flag no se modificó.
