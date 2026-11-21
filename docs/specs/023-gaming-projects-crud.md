# 023 — Gaming: tabla `gaming_projects` y CRUD `/gaming/*`

Fecha: 19/11/2026 · Slice: S2 de 9 del plan `021-gaming-module-plan` · Estado: PROPUESTO (GATE 2)

## Objetivo

Existe la tabla `gaming_projects` (una fila por proyecto Gaming: fuente task o sesión LIVE, estado, `config` y `detection` JSONB) y el CRUD `/gaming/*` del backend, íntegramente detrás del flag `gaming` ya sembrado por el spec 022.

## Contexto mínimo

Diseño en `docs/specs/021-gaming-module-plan.md` (tabla y estados en "Fuentes v1"; cada ruta `/gaming/*` responde 403 con el flag apagado). Flag `gaming` sembrado por `backend/src/migrations/sql/20261119_0002_gaming_flag.sql` (`web=false`, `ios=false`, `admins_bypass=true`) y evaluado con `feature_flags.is_enabled(db, feature_flags.GAMING, platform=feature_flags.client_platform(request), user_id=...)` (`backend/src/feature_flags.py:122`). Auth de sesión firmada con `get_authenticated_user_id` (`backend/src/auth_headers.py:87`); `resolve_authenticated_user_id` acepta API keys y queda fuera en v1. `init_db` parte cada migración con `sql.split(";")` sin awareness de comillas (`backend/src/database.py:136`): ningún `;` dentro de literales ni comentarios. `num_nonnulls` existe en Postgres 15 (servidor medido 15.19). JSONB por `text()` puede volver como str: copiar `_json_value` de `backend/src/repositories/social_repository.py:101`. Timestamps `isoformat()` y `updated_at = NOW()` manual en UPDATEs, patrón de `backend/src/repositories/live_session_repository.py`.

## Cambios, archivo por archivo

### `backend/src/migrations/sql/20261119_0003_gaming_projects.sql` — CREAR

```sql
-- Gaming module projects: one row per uploaded video or LIVE segment that
-- will be turned into 9:16 clips with the facecam on top (plan 021).
CREATE TABLE IF NOT EXISTS gaming_projects (
    id VARCHAR(36) PRIMARY KEY,
    user_id VARCHAR(36) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    task_id VARCHAR(36) REFERENCES tasks(id) ON DELETE CASCADE,
    live_session_id VARCHAR(32) REFERENCES live_stream_sessions(id) ON DELETE CASCADE,
    status VARCHAR(20) NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'detecting', 'detected', 'needs_manual', 'error')),
    config JSONB NOT NULL DEFAULT '{}'::jsonb,
    detection JSONB NOT NULL DEFAULT '{}'::jsonb,
    game_title VARCHAR(120),
    game_confidence INTEGER CHECK (game_confidence BETWEEN 0 AND 100),
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CHECK (num_nonnulls(task_id, live_session_id) = 1)
);

CREATE INDEX IF NOT EXISTS ix_gaming_projects_user_created
    ON gaming_projects (user_id, created_at DESC);
```

`id` lo genera Python (`str(uuid4())`), sin DEFAULT. `detection` es `NOT NULL DEFAULT '{}'` (el estado ya dice si corrió; nunca se serializa `None`). `game_confidence` es `INTEGER 0-100`, coherente con `generated_clips.virality_score INTEGER` (`init.sql:116`). Sin `;` en comentarios ni literales.

### `init.sql` — MODIFICAR

El mismo DDL tras el bloque de `live_stream_segments` (después de `ix_live_stream_segments_session`, ~l.178), con el mismo comentario de una línea que las demás tablas.

### `backend/src/repositories/gaming_project_repository.py` — CREAR

Clase `GamingProjectRepository` con métodos `async` estáticos (como `ApiKeyRepository`), `db: AsyncSession` primero:
- `_serialize(row)` → dict con todos los campos; `created_at`/`updated_at` en `isoformat()`; `config`/`detection` por `_json_value` (copiado de `social_repository.py:101`).
- `create(db, *, user_id, task_id, live_session_id)` → INSERT con `str(uuid4())`, `RETURNING *`, `db.commit()`; `list_for_user(db, user_id, limit=100)` → `WHERE user_id = :user ORDER BY created_at DESC LIMIT :limit`.
- `get(db, project_id, user_id)` → `WHERE id = :id AND user_id = :user` (el 404 cross-user sale gratis); `update(db, project_id, user_id, **fields)` → UPDATE solo de las claves presentes, `updated_at = NOW()`, `RETURNING *`; `delete(db, project_id, user_id)` → DELETE con el mismo filtro. Los tres devuelven `None`/`False` si no existe o es ajeno.
- `source_exists(db, user_id, task_id=None, live_session_id=None)` → `SELECT 1` en `tasks` o `live_stream_sessions` filtrando por `user_id`.

### `backend/src/api/routes/gaming.py` — CREAR

`router = APIRouter(prefix="/gaming", tags=["gaming"])`. Modelos Pydantic en el archivo: `CreateGamingProjectRequest` con `task_id`/`live_session_id` `Optional[str]` (`max_length` 36/32) + `model_validator(mode="after")` que exige exactamente uno (ambos o ninguno → 422); `UpdateGamingProjectRequest` con `config: Optional[dict]`, `game_title` (`max_length=120`), `game_confidence` (`ge=0, le=100`), sin `status` (no editable en este slice), `model_validator` que exige ≥1 campo en `model_fields_set` y `exclude_unset` para permitir `null` que limpia `game_title`/`game_confidence`.

Cada handler recibe `request: Request` y `db: AsyncSession = Depends(get_db)`; el cuerpo se lee con `await request.json()` + `Model.model_validate` (`ValidationError` → `HTTPException(422)`) DESPUÉS del gate, así el 403 llega antes de parsear nada. Helper privado:

```python
async def _require_gaming(db, request, user_id) -> None:
    if not await feature_flags.is_enabled(
        db, feature_flags.GAMING,
        platform=feature_flags.client_platform(request), user_id=user_id,
    ):
        raise HTTPException(status_code=403, detail="Gaming module is not available")
```

Secuencia de cada ruta: `get_authenticated_user_id(request, get_config())` → `_require_gaming` → parsear body (POST/PATCH) → repo. Endpoints: `POST /gaming/projects` → `source_exists` (404 "Source not found" si no existe o es de otro usuario) → `create` → 201; `GET /gaming/projects` → `{"projects": [...]}` con `limit=100` (los proyectos son pocos por usuario; el índice `(user_id, created_at DESC)` cubre el ORDER BY); `GET /gaming/projects/{project_id}` → 404 "Gaming project not found" si `get` da `None`; `PATCH /gaming/projects/{project_id}` → `update` con `exclude_unset`, `None` → 404; `DELETE /gaming/projects/{project_id}` → `delete` falso → 404, éxito `{"deleted": true}`.

### `backend/src/main.py` — MODIFICAR

`from .api.routes import gaming` junto a los demás imports de rutas (l.27-28) y `app.include_router(gaming.router)` tras `app.include_router(live.router)` (l.188).

## Muestras reales

| Muestra | Fuente | Contenido (recortado, sin PII) |
|---|---|---|
| Última migración y versión de Postgres | `ls backend/src/migrations/sql \| tail -1` y `docker exec supoclip-postgres psql -U supoclip -d supoclip -tAc "SHOW server_version"` · 19/11/2026 | `20261119_0002_gaming_flag.sql` (el nuevo es `0003`) y `15.19` → `num_nonnulls` disponible (PG ≥ 14) |
| Fila del flag en producción | `docker exec supoclip-postgres psql -U supoclip -d supoclip -tAc "SELECT key, web_enabled, ios_enabled, admins_bypass FROM feature_flags WHERE key='gaming'"` · 19/11/2026 | `gaming\|t\|f\|t` (un admin ya lo encendió en web) |
| Patrón `split(";")` | `backend/src/database.py:136` | `for statement in sql.split(";"):` — sin awareness de comillas |

## Valores fijados

| Valor | medido / supuesto | Evidencia o riesgo |
|---|---|---|
| Migración `20261119_0003_gaming_projects.sql` | medido | `ls backend/src/migrations/sql \| tail -1` → `20261119_0002_gaming_flag.sql` |
| Postgres 15.19 soporta `num_nonnulls` | medido | `SHOW server_version` → `15.19` (función desde PG 14) |
| `game_confidence INTEGER 0-100` | supuesto | Coherente con `generated_clips.virality_score INTEGER` (`init.sql:116`); el detector del slice 6 decidirá la escala real y ajustará si hace falta |
| `detection JSONB NOT NULL DEFAULT '{}'` | supuesto | El plan permite nullable o default; `NOT NULL` evita `None` en la API y el estado ya distingue si corrió |
| Límite de lista 100 | supuesto | Un usuario acumula pocos proyectos; riesgo bajo, paginar si aparece el caso |
| Solo sesión firmada, sin API keys | supuesto | Decisión de diseño del encargo; el plan dice "user_id sacado de la sesión autenticada" |

## Casos borde

| # | Caso | Se comprueba con |
|---|---|---|
| B1 | Si el flag `gaming` está apagado para el que llama (web no-admin), las 5 rutas responden 403 antes de tocar la tabla | `test_gaming_projects.py`: `pytest.mark.parametrize` sobre los 5 endpoints con flag off |
| B2 | Si el POST trae `task_id` y `live_session_id` a la vez, o ninguno, responde 422 sin crear nada; un PATCH vacío también responde 422 | `test_gaming_projects.py`: tests XOR y PATCH vacío |
| B3 | Si la fuente no existe o es de otro usuario, POST responde 404; GET/PATCH/DELETE de proyecto ajeno responden el mismo 404 que uno inexistente | `test_gaming_projects.py`: tests de aislamiento user-1/user-2 |
| B4 | Si PATCH manda `status`, el modelo no lo tiene y la columna no cambia; `game_confidence=101` o `config` no-dict responde 422 | `test_gaming_projects.py`: test de PATCH |
| B5 | Si la fuente (task o sesión) o el usuario se borran, el proyecto cae por `ON DELETE CASCADE` | `test_gaming_projects.py`: test de cascade (opcional pero recomendado) |
| B6 | Si la migración trae `;` dentro de un literal o comentario, `init_db` la rompe | ya cubierto por `test_migrations_survive_the_split_semicolon_runner` (`tests/unit/test_feature_flag_evaluation.py:159`) |

## Lo que NO cambia

| Comportamiento que sigue igual | Se comprueba con |
|---|---|
| Flags existentes (`workflows`, `tiktok_publishing`, `gaming`) | `cd backend && REDIS_HOST=127.0.0.1 REDIS_PORT=16397 .venv/bin/pytest --no-cov -q -p no:cacheprovider tests/unit/test_feature_flag_evaluation.py tests/integration/test_feature_flags.py` → sin `failed` |
| Rutas `/tasks/*`, `/live/*`, `/api-keys/*` | `cd backend && REDIS_HOST=127.0.0.1 REDIS_PORT=16397 .venv/bin/pytest --no-cov -q -p no:cacheprovider tests/integration` → sin `failed` nuevos |
| Frontend `/gaming` (sigue honesta, sin llamadas al backend) | `cd frontend && ./node_modules/.bin/vitest run src/app/gaming` → sin `failed` |

## Criterios de aceptación

| # | Tiene que cumplirse | Se comprueba con | Estado |
|---|---|---|---|
| 1 | Migración creada y es la última; mismo DDL en `init.sql`; CHECK de fuente única | `ls backend/src/migrations/sql \| tail -1` → `20261119_0003_gaming_projects.sql`; `grep -c "CREATE TABLE IF NOT EXISTS gaming_projects\|num_nonnulls(task_id, live_session_id)" backend/src/migrations/sql/20261119_0003_gaming_projects.sql init.sql` → `2` en cada archivo | ❌ |
| 2 | Router registrado | `grep -n "gaming" backend/src/main.py` → import + `include_router` | ❌ |
| 3 | Tests nuevos pasan | `cd backend && REDIS_HOST=127.0.0.1 REDIS_PORT=16397 .venv/bin/pytest --no-cov -q -p no:cacheprovider tests/integration/test_gaming_projects.py` → `passed`, sin `failed` | ❌ |
| 4 | Migración sin `;` en literales | `cd backend && .venv/bin/pytest --no-cov -q -p no:cacheprovider tests/unit/test_feature_flag_evaluation.py -k split_semicolon` → `passed` | ❌ |
| 5 | En vivo tras `docker compose restart backend`: tabla existe | `docker exec supoclip-postgres psql -U supoclip -d supoclip -tAc "SELECT column_name FROM information_schema.columns WHERE table_name='gaming_projects' ORDER BY ordinal_position"` → `id,user_id,task_id,live_session_id,status,config,detection,game_title,game_confidence,created_at,updated_at` | ❌ |

## Tests

Obligatorios (§9 multi-tenant + flag) en `backend/tests/integration/test_gaming_projects.py`, con `create_user`/`create_source`/`create_task` de `tests/fixtures/factories.py`, el fixture `feature_flag` y un helper `headers_for(user_id)` local (mismo que `test_feature_flags.py:21`; `auth_headers` solo firma `user-1`).
- Flag off (sin `feature_flag` o `web_enabled=False` y user no admin): las 5 rutas → 403 (B1).
- Flag on (`await feature_flag("gaming", web_enabled=True)`): POST con `task_id` → 201 `status='pending'`, `config={}`, `detection={}`; GET lista lo incluye primero; GET por id → 200; PATCH `config`+`game_title`+`game_confidence` persiste y GET lo devuelve; DELETE → `{"deleted": true}` y GET posterior → 404.
- XOR y validación: ambos → 422; ninguno → 422; PATCH `{}` → 422; `game_confidence=101` → 422; `config` no-dict → 422.
- Fuente: `task_id` inexistente → 404; task de user-2 → 404; `live_session_id` válido (fila mínima por SQL o `LiveSessionRepository.create`) → 201.
- Aislamiento: user-2 GET/PATCH/DELETE sobre proyecto de user-1 → 404 idéntico a inexistente.

## FUERA de alcance

- Geometría `compute_layout`, `GamingLayoutConfig` con `schema_version` (slice 3): aquí `config` es un dict JSON validado solo como objeto.
- Detección, jobs ARQ, transiciones de `status` (`detecting`, `detected`, `needs_manual`, `error`), vista previa, render, fuente LIVE en UI (slices 4-9); API keys como autenticación, frontend, migración Prisma, feature tour.

## Supuestos

- `PATCH` reemplaza `config` entero (no merge): el layout completo lo definirá el slice 3 y un merge parcial dejaría configs a medias.
- Se permite más de un proyecto por la misma fuente (sin UNIQUE): re-procesar o re-detectar es legítimo; si el slice 6 necesita idempotencia lo decide ahí. Respuesta 403 con `detail` string simple; el frontend no consume aún estas rutas.

## Preguntas que bloquean

ninguna

## Aclaraciones

ninguna
