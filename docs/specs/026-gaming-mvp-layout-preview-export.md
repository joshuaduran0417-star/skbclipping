# 026 — Gaming MVP: composición manual, vista previa y MP4

Fecha: 19/11/2026 · Slices: S4–S5 del plan `021-gaming-module-plan`

## Objetivo

Hacer funcional la página existente `/gaming` para que un administrador pueda elegir un video subido, marcar cámara y gameplay, ajustar la distribución vertical, previsualizar fotogramas reales y generar clips MP4 con la tubería existente.

## Límites

- No crear otra ruta, página, menú o módulo.
- No cambiar los cinco encuadres de LIVE ni su selector, lógica o salida.
- El flag `gaming` conserva su configuración actual; este trabajo no lo abre a usuarios normales.
- La fuente se elige de los uploads propios disponibles en la Biblioteca, incluidos los tasks creados a partir de segmentos Live. URLs públicas y sesiones Live completas no son fuentes del editor manual.
- Sin detección simulada, nueva cola, ni exportador paralelo: la selección de clips, facturación, workers, progreso, almacenamiento y descargas siguen usando las rutas actuales de tareas.
- El usuario debe guardar una configuración válida antes de generar. Se almacena una copia en los metadatos de la tarea para que la ejecución use exactamente la composición aprobada, incluso si el proyecto cambia después.

## Flujo

1. `/gaming` carga las tareas del usuario y los proyectos existentes; solo ofrece tareas cuyo origen es `upload://`.
2. Seleccionar una fuente crea o restaura su proyecto Gaming.
3. La media se sirve desde `GET /gaming/projects/{id}/media`, con verificación de propiedad y soporte de byte ranges. Los uploads S3 se transmiten por el proxy autenticado sin reenviar cookies ni credenciales al bucket.
4. El usuario dibuja cámara y gameplay sobre el video original. Una vista previa `canvas` compone el fotograma real a 1080×1920; no se generan regiones predeterminadas.
5. El usuario elige 20/30/40% de altura para la cámara, zoom y relleno; el solapamiento conserva el fallback seguro ya definido por la geometría compartida y se anuncia en la interfaz.
6. `PATCH /gaming/projects/{id}` guarda la configuración validada.
7. El botón MP4 llama a `POST /tasks/` con `gaming_project_id`. El backend verifica el flag, usuario, proyecto, tarea fuente y coincidencia exacta del upload antes de cobrar o encolar. El worker copia la configuración validada a metadatos y `create_optimized_clip` produce el layout 9:16 dentro del render MP4 existente. El resultado abre la página normal de la tarea.

## Implementación por capa

### Backend

- `gaming.py`: media de preview privada; uploads locales con byte ranges y S3 mediante URL firmada.
- `tasks.py`: acepta el opcional `gaming_project_id` solo para proyectos accesibles y fuentes coincidentes, fuerza salida vertical y guarda el snapshot validado.
- `TaskService` → `VideoService` → `video_utils`: propaga el layout solo a ese task y construye el filtro de composición dedicado. Las llamadas sin Gaming conservan su ruta anterior.
- `gaming/render.py`: transforma la geometría compartida en un filtro FFmpeg de cámara + gameplay + relleno. El encoder mantiene el audio original en el mismo timeline de render.

### Frontend

- `gaming-workspace.tsx`: selección de upload, marcado de regiones, ajustes, preview real, guardado y comienzo de generación.
- `app/api/gaming/[...path]`: proxy autenticado que propaga Range y valida redirecciones S3 antes de obtener media sin credenciales.
- `messages/*/shell.json`: texto del espacio de trabajo en los seis idiomas.

## Casos borde

| Caso | Resultado |
|---|---|
| Flag desactivado o proyecto/fuente ajenos | 403 por flag o 404 sin revelar recursos |
| Fuente no subida, no perteneciente al proyecto, ausente o eliminada | No hay preview ni exportación |
| Configuración `{}` o inválida | Mensaje recuperable; no se sustituye por un layout inventado |
| Ventana menor a 2 px | Preview/export deshabilitados y mensaje visible |
| Cámara y gameplay se superponen | Aviso; fallback de gameplay completo con relleno blur |
| URL S3 de preview malformada | 502; no se sigue ni se filtran encabezados de autenticación |
| Solicitud Range local/S3 | Se conserva el rango y el contenido parcial |
| Proyecto editado después de encolar | La tarea conserva su snapshot y el clip no cambia |

## Verificación y aceptación

- Tests unitarios de geometría/render, acceso a media, Range, propiedad y gating.
- Tests frontend de autenticación/proxy, selección de upload, guardado y generación.
- Ejecutar ESLint, TypeScript y los tests focalizados.
- Comprobar que los frames de LIVE no forman parte del diff.

La implementación posterior de detección automática, seguimiento/HUD, reconocimiento de juegos/eventos y mejoras de subtítulos queda en los siguientes slices del plan 021; no se representa como disponible en esta interfaz hasta conectarla a resultados reales.
