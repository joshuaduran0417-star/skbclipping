# Activar y comprobar Live en producción

Esta guía despliega la captura progresiva de Live en `skbclipping.com`. La
interfaz por sí sola no graba: el backend debe exponer `/live/sessions`, la
migración debe crear las tablas de sesiones y segmentos, y el servicio
`live-worker` debe consumir su cola de Redis.

## Antes de comenzar: dónde ejecutar los comandos

Vas a usar dos terminales:

1. **Terminal local:** la terminal integrada de VS Code en tu Mac, abierta en
   la carpeta del repositorio. Aquí se revisa el código y se ejecutan pruebas.
2. **Terminal del servidor:** una conexión SSH al servidor que ejecuta SKUBI
   CLIPPING. Los comandos `docker compose -p supoclip-main ...` de esta guía van
   aquí, no en la terminal local ni en la página web.

Para abrir la terminal local en VS Code, selecciona **Terminal → New Terminal**.
Ejecuta:

```sh
pwd
```

La ruta debe terminar en `SKBclipping-main` (o en el nombre de tu copia). Para
la terminal de producción, necesitas que el administrador te conecte por SSH y
te diga la carpeta exacta del proyecto. **No compartas contraseñas, claves SSH,
tokens ni el contenido de `.env` en el chat.** Si no tienes una terminal SSH
abierta, detente: la terminal local no puede reiniciar el servidor público.

## Alcance y estado confirmado

Live admite transmisiones públicas activas de YouTube Live, canales de Twitch
y canales de Kick. No admite TikTok ni Facebook. Graba intervalos de 5, 10, 15
o 30 minutos, busca hasta cinco clips por intervalo y limita cada sesión a 12
horas. Los intervalos consumen minutos del plan. La IA puede generar menos clips
que el máximo seleccionado. No se publican automáticamente.

En la comprobación realizada el 10 de noviembre de 2026, la especificación
pública de `https://api.supoclip.com/openapi.json` no incluía rutas Live y
`https://api.supoclip.com/live/sessions` devolvía 404. El código de Live de este
checkout aún no se había publicado. Por eso el sitio no puede iniciar capturas
hasta terminar estos pasos.

## 1. Preparar y publicar los cambios

En la **terminal local de VS Code**, en la raíz del repositorio, ejecuta:

```sh
git status --short
```

En esa lista, `M` significa archivo modificado y `??` archivo nuevo. En este
checkout también hay cambios de otras funciones además de Live. **No ejecutes
`git add .`, `git add -A` ni `git commit -a`**: podrían publicar cambios que no
pertenecen a Live. Si no sabes separar los cambios de Live de los demás, pídele
al responsable del repositorio que prepare una rama o revisión limpia antes de
continuar.

Incluye en la misma revisión las piezas que hacen funcionar el flujo completo:

- API, validación de fuentes, repositorio, migración SQL y `init.sql`.
- Worker de captura, configuración de cola, y conexión con el procesamiento de
  clips y facturación existentes.
- `live-worker` en `docker-compose.yml`.
- Página de historial y detalle, proxy autenticado, traducciones y pruebas.
- Documentación y changelog.

Primero confirma que Node.js y Corepack estén disponibles:

```sh
node --version
corepack --version
```

El proyecto fija `pnpm` en `10.27.0`; usa `corepack pnpm` para que se seleccione
esa versión aunque el comando global `pnpm` no exista. Si faltan dependencias,
instálalas desde la **raíz del repositorio**:

```sh
(cd frontend && corepack pnpm install --frozen-lockfile)
```

Después, desde la raíz, ejecuta las pruebas:

```sh
(cd frontend && corepack pnpm exec vitest run src/app/live/page.test.tsx src/lib/feature-tours.test.ts src/lib/changelog.test.ts)
(cd frontend && corepack pnpm run lint)
(cd frontend && corepack pnpm exec tsc --noEmit)
```

Las tres órdenes deben terminar sin errores. Luego ejecuta las pruebas del
backend, también desde la raíz:

```sh
cd backend
uv sync --frozen --all-groups
.venv/bin/pytest --no-cov tests/unit/test_live_capture.py tests/unit/test_live_routes.py tests/unit/test_task_service.py
```

Si una prueba falla, no sigas al despliegue. Cuando todas pasen, integra los
cambios de Live en la rama que se despliega a producción y espera a que CI
termine correctamente. El servidor no puede desplegar cambios que solo están
guardados en tu computadora.

## 2. Conectarse y confirmar que es el servidor correcto

Abre la terminal SSH de producción que te proporcionó el administrador. No
copies estos comandos en la terminal local. En el servidor, ejecuta:

```sh
pwd
git status --short
git branch --show-current
git log -1 --oneline
docker compose -p supoclip-main ps
```

Antes de continuar, el administrador debe confirmar que `pwd` muestra la carpeta
correcta, que el proyecto Compose se llama `supoclip-main` y que producción usa
el `.env` **que ya está en el servidor**. Si `git status --short` muestra cambios
locales en el servidor, detente y pide al administrador que los revise. No
reemplaces ni copies el `.env` local.

## 3. Comprobar trabajos y proteger la base de datos

En la **terminal local**, desde la raíz del repositorio y con el acceso de
operador configurado, ejecuta el monitor de solo lectura:

```sh
python3 scripts/monitor-production.py
```

Este monitor requiere el alias SSH `hetzner`. Si muestra
`production_error`, `container_check_error` o no puedes leer el estado, detente
y pide al administrador que verifique producción. Revisa las tareas `queued` y
`processing`; espera a que terminen antes de reiniciar los workers. Si siguen
llegando tareas, el administrador debe coordinar una ventana de mantenimiento.
No detengas ni canceles trabajos para acelerar el despliegue.

Luego, en la **terminal SSH del servidor**, vuelve a confirmar que no haya
trabajos de video activos usando el procedimiento de producción. Antes de
construir imágenes, crea un respaldo y guarda la lista de imágenes:

```sh
mkdir -p "$HOME/backups"
BACKUP="$HOME/backups/supoclip-before-live-$(date +%Y%m%d-%H%M%S).dump"
docker exec supoclip-postgres pg_dump -U supoclip -d supoclip -Fc > "$BACKUP"
test -s "$BACKUP" && echo "Respaldo creado: $BACKUP"
docker compose -p supoclip-main images
```

Si `pg_dump` da un error o no aparece `Respaldo creado`, no despliegues.
Conserva la lista de imágenes para facilitar una reversión. **No uses
`docker compose down -v`** ni borres volúmenes: podrías perder datos y archivos.

## 4. Actualizar el código en producción

Solo después de integrar la revisión probada en la rama de producción, en la
**terminal SSH del servidor** y dentro del checkout, ejecuta:

```sh
git pull --ff-only
git log -1 --oneline
docker compose -p supoclip-main config -q
```

La primera línea descarga cambios únicamente si se pueden adelantar sin
conflicto; si falla, detente y no fuerces el pull. Compara `git log` con el
commit que pasó las pruebas. `docker compose ... config -q` debe terminar sin
errores. La configuración de Live reutiliza variables y volúmenes existentes;
no hay que añadir secretos nuevos al `.env`.

## 5. Construir y desplegar frontend, API y workers

Solo después de confirmar de nuevo que no hay trabajos de video activos, ejecuta
en la **terminal SSH del servidor**:

```sh
docker compose -p supoclip-main up -d --build backend worker live-worker frontend
```

Este comando construye y actualiza los cuatro servicios necesarios. El backend
aplica las migraciones SQL pendientes al iniciar. No ejecutes el SQL a mano ni
borres/recrees la base. `live-worker` graba los intervalos; `worker` procesa cada
intervalo con el flujo habitual de clips; `frontend` sirve la interfaz.

Comprueba estado y logs:

```sh
docker compose -p supoclip-main ps backend worker live-worker frontend
docker compose -p supoclip-main logs --tail=100 backend worker live-worker frontend
docker compose -p supoclip-main exec -T live-worker \
  .venv/bin/arq --check src.workers.tasks.LiveWorkerSettings
```

Todos los servicios deben aparecer `Up` o `healthy`. Busca errores de migración,
PostgreSQL, Redis o arranque del worker. Si algo está detenido, reiniciándose,
`unhealthy` o `arq --check` falla, no pruebes un Live: guarda la hora y el error
y pide al administrador que lo revise. No reinicies PostgreSQL ni Redis para
resolver un error del worker.

## 6. Confirmar que la API Live está disponible en Internet

En una terminal con conexión a Internet (puede ser la local), verifica la
especificación:

```sh
curl -fsS https://api.supoclip.com/openapi.json | python3 -c \
  'import json,sys; p=json.load(sys.stdin)["paths"]; print("\n".join(sorted(x for x in p if x.startswith("/live")))); assert "/live/sessions" in p'
```

El comando debe terminar sin errores e imprimir `/live/sessions` y rutas Live.
Luego comprueba el código de respuesta sin iniciar sesión:

```sh
curl -sS -o /dev/null -w '%{http_code}\n' https://api.supoclip.com/live/sessions
```

Lo esperado es `401` (la ruta existe y pide autenticación), **no `404`**. Si el
primer comando no incluye Live o el segundo imprime `404`, el backend aún no
llegó al API público o el sitio apunta a otra dirección. No intentes iniciar
grabaciones; pide al administrador que revise el despliegue y la configuración
de la API.

## 7. Probar una transmisión autorizada

Usa una transmisión pública que esté **en vivo en ese momento** y que tengas
permiso para grabar. Haz la prueba con una cuenta autorizada y revisa primero
que tenga minutos disponibles. Para limitar el consumo, selecciona un intervalo
de 5 minutos y hasta 1 clip.

1. Inicia sesión en `https://skbclipping.com` y abre `/live`.
2. Pega el enlace de YouTube Live o el canal de Twitch/Kick.
3. Selecciona 5 minutos y 1 clip; pulsa **Empezar** una sola vez.
4. Comprueba que se abre `/live/{id}` y el estado cambia de “Preparando” a
   “Grabando”.
5. Espera al menos un intervalo y luego el procesamiento de IA. La primera
   generación puede tardar varios minutos adicionales.
6. Comprueba que aparece un intervalo, que su procesamiento termina y que el
   clip se reproduce y se puede revisar/exportar.
7. Vuelve a `/live` y confirma que la fila muestra la transmisión, estado, clips
   y fecha. Ábrela otra vez con **Ver** para confirmar que su detalle es estable.
8. Pulsa **Detener** en la página de detalle y espera a que el estado termine.
   No cierres la página antes de verificar la actualización.
9. Revisa que el consumo de minutos corresponda a la duración capturada.

No uses como prueba una transmisión que no esté activa ni dejes una sesión de
prueba grabando. Una sesión Live no publica el contenido automáticamente.

## 8. Diagnóstico si falla

| Resultado | Qué revisar |
|---|---|
| `404 Not Found` | `openapi.json`, URL de `NEXT_PUBLIC_API_URL`/`BACKEND_INTERNAL_URL` y despliegue del backend. La ruta debe existir en la API pública. |
| `401 Unauthorized` al probar sin sesión | Esperado para la API; inicia sesión en la web para probar la lista y crear sesiones. |
| `503` al iniciar | Estado y logs de `live-worker`, Redis y la cola `supoclip_live`. |
| `409` al iniciar | Ya existe una sesión activa para la cuenta; abre esa fila y detén o espera esa sesión. |
| `422` sobre enlace o directo | Usa YouTube Live/Twitch/Kick con transmisión pública activa; revisa los logs del `live-worker` para el extractor o el formato FFmpeg. |
| `402` o límite del plan | Revisa saldo de minutos y facturación; no repitas el inicio hasta confirmar el estado de la sesión. |
| Captura funciona, pero no salen clips | Revisa logs del `worker`, AssemblyAI/modelo configurado, almacenamiento compartido y estado de cada intervalo. |
| No reproduce o exporta | Revisa el almacenamiento de medios y los endpoints de archivo del backend. |

Para cualquier fallo, guarda la hora, el ID de sesión y los logs pertinentes; no
incluyas credenciales ni enlaces privados. Evita pulsar **Empezar** repetidamente:
puede crear trabajo o consumo adicional si la primera respuesta se perdió.

## Qué significa “funciona”

Una implementación de Live verificada requiere que todas estas comprobaciones
pasen: API desplegada, migración aplicada, `live-worker` saludable, inicio de
sesión aceptado, fragmentos apareciendo durante la transmisión, procesamiento de
IA completado, clip reproducible/exportable, historial persistente y detención
limpia. No se debe declarar lista basándose únicamente en que `/live` carga o en
que el formulario acepta un enlace.
