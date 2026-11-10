# Setup

This guide covers the recommended Docker setup, local development mode, and the checks to perform after first boot.

## Requirements

### Required software

- Docker Desktop or a Docker Engine installation with Compose support
- Git

### Cloud provider credentials

- `ASSEMBLY_AI_API_KEY` when using AssemblyAI transcription
- One LLM provider configuration:
  - `OPENAI_API_KEY` with `LLM=openai:...`
  - `GOOGLE_API_KEY` with `LLM=google-gla:...`
  - `ANTHROPIC_API_KEY` with `LLM=anthropic:...`
  - `OPENROUTER_API_KEY` with `LLM=openrouter:<vendor>/<model>`
  - `LLM=ollama:...` with an available Ollama server, optionally `OLLAMA_BASE_URL`

Cloud credentials are not required when using local Whisper and Ollama. Local
inference avoids per-request API charges but uses your computer's storage,
memory, CPU/GPU, and electricity. YouTube downloads still require internet and
may be affected by YouTube availability.

### Optional credentials

- `PEXELS_API_KEY` for AI B-roll sourcing
- `NEXT_PUBLIC_DATAFAST_WEBSITE_ID` and `NEXT_PUBLIC_DATAFAST_DOMAIN` for DataFast analytics
- `AWS_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, and `SES_FROM_EMAIL` for hosted billing emails
- Stripe keys if you are running with monetization enabled
- Discord webhook URLs for feedback forwarding

## Recommended Setup: Docker

Docker is the intended path for running SKUBI CLIPPING because it starts the frontend, backend, worker, PostgreSQL, and Redis together with the expected wiring.

### 1. Clone the repository

```bash
git clone <your-repo-url>
cd supoclip
```

### 2. Create a local environment file

```bash
cp .env.example .env
```

Then edit `.env` and set at least:

```env
ASSEMBLY_AI_API_KEY=your_assemblyai_key
LLM=google-gla:gemini-3-flash-preview
GOOGLE_API_KEY=your_google_key
BETTER_AUTH_SECRET=replace_this_for_real_use
BACKEND_AUTH_SECRET=replace_this_if_using_hosted_mode

# Optional: DataFast analytics
NEXT_PUBLIC_DATAFAST_WEBSITE_ID=dfid_xxxxx
NEXT_PUBLIC_DATAFAST_DOMAIN=your-domain.com
NEXT_PUBLIC_DATAFAST_ALLOW_LOCALHOST=false
```

### Local-only processing (no cloud AI credits)

Install Ollama on the machine running Docker, then configure `.env`:

```env
TRANSCRIPTION_PROVIDER=whisper
WHISPER_MODEL_SIZE=base
LLM=ollama:qwen3:4b
AI_EDIT_MODEL=ollama:qwen3:4b
OLLAMA_BASE_URL=http://host.docker.internal:11434/v1
```

Download the model once with `ollama pull qwen3:4b`. On Apple Silicon, use
`BACKEND_CPU_ONLY=true` and `BACKEND_PLATFORM=linux/arm64`. Local AI removes
cloud-provider charges; it does not make a public deployment's hosting or
compute capacity unlimited. Keep Ollama private and reachable only by the
backend.

### 3. Start the stack

Fastest option:

```bash
./start.sh
```

Manual equivalent:

```bash
docker-compose up -d --build
```

### 4. Wait for services to become healthy

```bash
docker-compose logs -f
docker-compose ps
```

You should see these services:

- `supoclip-frontend`
- `supoclip-backend`
- `supoclip-worker`
- `supoclip-ai-worker`
- `supoclip-postgres`
- `supoclip-redis`

### 5. Open the application

- Frontend: `http://localhost:3107`
- Backend API: `http://localhost:8000`
- FastAPI docs: `http://localhost:8000/docs`

The template sets `FRONTEND_PORT=3107`. Existing `.env` files without this
setting retain the legacy Docker host port `3001`; use `http://localhost:3001`
or add `FRONTEND_PORT=3107` and recreate the frontend. The container always
listens on `3107`.

The backend and PostgreSQL bind only to loopback. If another local service
already uses port `8000` or `5432`, set `BACKEND_PORT` or `POSTGRES_PORT` in
`.env` to an available port. When changing `BACKEND_PORT`, also set
`NEXT_PUBLIC_API_URL` to `http://localhost:<BACKEND_PORT>` so browser uploads
reach the backend.

For production, preserve the port your reverse proxy uses (for example,
`FRONTEND_PORT=3001`). Set `NEXT_PUBLIC_APP_URL` and `BETTER_AUTH_URL` to your
public web origin. Set `NEXT_PUBLIC_API_URL` to the backend's public URL when
the browser must reach the backend directly, and include the web origin in the
backend's `CORS_ORIGINS`. With the Cloudflare Tunnel setup below, the frontend
proxies backend requests over the private Compose network, so keep the backend
private. For local custom ports, keep URLs and origins matched to the local
port. Changing `NEXT_PUBLIC_*` values for a production image requires
rebuilding the frontend.

### Expose a local installation with Cloudflare Tunnel

This option makes the app running on your own computer reachable from the
internet without opening inbound router or firewall ports. It is not a hosted
server: the computer, Docker, the database, and the workers must stay online
for the site and processing to work.

1. Add your domain to Cloudflare and configure a named Tunnel with these public
   hostnames and private Compose services:
   - `skbclipping.com` → `http://frontend:3107`
   - `api.skbclipping.com` → `http://backend:8000`
   Do not change the registrar's nameservers until both hostnames are configured.
2. Save the Tunnel token as `CLOUDFLARE_TUNNEL_TOKEN` in `.env`. Never commit or
   share the token.
3. Set `NEXT_PUBLIC_APP_URL` and `BETTER_AUTH_URL` to
   `https://skbclipping.com`, set `NEXT_PUBLIC_API_URL` to
   `https://api.skbclipping.com`, and add `https://skbclipping.com` to
   `CORS_ORIGINS`. Keep any local origins you still use.
4. Recreate the frontend so it uses the public URLs, then start the optional
   tunnel connector:

   ```bash
   docker compose up -d --build frontend
   docker compose --profile public up -d cloudflared
   docker compose logs -f cloudflared
   ```

The `public` profile only starts the Tunnel connector; the default local stack
does not expose itself to the internet. The API hostname is needed for browser
uploads; the backend remains bound to loopback on the Mac and is reached by the
tunnel over the private Compose network. Cloudflare DNS and both Tunnel
hostnames must be configured before changing nameservers. If you want
`www.skbclipping.com` to use the main domain, create a Redirect Rule for only
`www.skbclipping.com/` to `https://skbclipping.com/`. Do not redirect
`skbclipping.com/` to `/list`: the root is the Create screen for signed-in users,
and the app also has a dedicated `/create` route. Registration is controlled by
`DISABLE_SIGN_UP`.

Cloudflare Free limits proxied request bodies to [100 MB](https://developers.cloudflare.com/cache/concepts/default-cache-behavior/#upload-limits).
Browser video uploads larger than that will fail even though the app's own
upload limit is higher; YouTube URL processing does not use browser uploads.

If sign-ups remain enabled, anyone can create an account and submit work to
your computer. Monitor the queue, storage, and resource use, and disable
sign-ups when you do not want new users.

## What Docker Starts

### CPU-only Docker builds (including Apple Silicon)

The current template sets `BACKEND_CPU_ONLY=true`, selecting the locked
CPU-only Torch wheels for both backend and worker. Existing `.env` files
without the setting keep the legacy CUDA dependency path. To opt in:

```env
BACKEND_CPU_ONLY=true
```

Then run `docker compose up -d --build backend worker`. Changing
`TRANSCRIPTION_PROVIDER` alone does not change the installed Torch variant.
`BACKEND_CPU_ONLY` avoids NVIDIA downloads. It does not enable Apple GPU
acceleration. GPU deployments should retain `BACKEND_CPU_ONLY=false` and their
existing GPU runtime configuration. Local Python users can select
`uv sync --extra cpu` or `uv sync --extra cuda`; these extras are mutually
exclusive.

Backend and worker images default to `linux/amd64` (`BACKEND_PLATFORM`). On
Apple Silicon, Docker runs that image under emulation. yt-dlp's YouTube
metadata step can then take around 15 seconds, so task creation waits up to
`YOUTUBE_PREFLIGHT_TIMEOUT_SECONDS` (default 30). If valid YouTube links still
report that the length check timed out, set the timeout higher (for example
`60`) and restart the backend.

To build those two services for the host architecture, set
`BACKEND_PLATFORM=linux/arm64` and `BACKEND_CPU_ONLY=true`, then run
`docker compose up -d --build backend worker`. CUDA wheels are published for
amd64, so GPU machines should keep `BACKEND_PLATFORM=linux/amd64`. Native
arm64 images are best-effort: this does not publish a multi-arch image and
does not add Apple GPU acceleration.

The default Compose stack contains the frontend, backend, two workers,
PostgreSQL, and Redis. The optional `cloudflared` connector starts only with
the `public` profile.

- `frontend`
  - Next.js application on port `3107`
  - Proxies authenticated requests to the backend
- `backend`
  - FastAPI API on port `8000`
  - Provides task, media, billing, admin, and feedback endpoints
- `worker`
  - ARQ background worker
  - Processes long-running video jobs from Redis
- `postgres`
  - Stores users, sessions, tasks, sources, clips, billing metadata, and auth rotation state
- `redis`
  - Backs the job queue and progress event flow

## First-Run Checklist

After the stack is up:

1. Load the homepage at `http://localhost:3107`.
2. Create an account or sign in.
3. Submit a YouTube, Twitch, or Kick URL, or upload a video file.
4. Open the task page and confirm progress updates appear.
5. Wait for clip generation to finish.
6. Open the clips list and verify playback and download work.
7. If DataFast is enabled, open browser devtools and confirm `/js/script.js` and `/api/events` load from your own domain.
8. Trigger one successful action such as sign-up, sign-in, task creation, or feedback submission and verify the goal arrives in DataFast.

## Local Development Without Docker

Use this mode if you need to iterate on a single app directly. You still need PostgreSQL and Redis running somewhere.

### Backend

```bash
cd backend
uv venv .venv
source .venv/bin/activate
uv sync
uvicorn src.main:app --reload --host 0.0.0.0 --port 8000
```

In a second terminal:

```bash
cd backend
source .venv/bin/activate
arq src.workers.tasks.WorkerSettings
```

### Frontend

```bash
cd frontend
pnpm install --frozen-lockfile
pnpm run dev
```

### Required local dependencies

- Python 3.11+
- Node.js compatible with Next.js 15
- PostgreSQL
- Redis
- FFmpeg available to the backend environment

## Data and Volumes

With Docker, SKUBI CLIPPING stores persistent data in named volumes:

- `postgres_data`
- `redis_data`
- `uploads`
- `clips`

The backend also mounts these local directories:

- `backend/fonts`
- `backend/transitions`

## Hosted Mode Versus Self-Hosted Mode

SKUBI CLIPPING defaults to self-host mode:

```env
SELF_HOST=true
```

Paid plans and billing are disabled in this release for both hosted and
self-hosted deployments. Setting `SELF_HOST=false` does not enable checkout.
See [Configuration](./configuration.md) for the retained legacy settings.

## Production Setup Notes

For anything beyond local experimentation:

- Change `BETTER_AUTH_SECRET`
- Set a strong `BACKEND_AUTH_SECRET`
- Put the app behind HTTPS
- Set `NEXT_PUBLIC_APP_URL` to your deployed frontend origin
- Use persistent storage and backups for PostgreSQL
- Keep API keys outside version control
- Decide whether you want self-host mode or monetized hosted mode before launch
- Verify all callback URLs and origins match your deployed domain
- If using DataFast, set `NEXT_PUBLIC_DATAFAST_DOMAIN` to the deployed root domain you want tracked
- For hosted billing, create and verify the Stripe prices before deploy: Pro at `$9.99/month` and `$99.90/year`, Creator (`scale`) at `$24.99/month` and `$249.90/year`; keep the earlier Pro price in `STRIPE_PRO_LEGACY_PRICE_IDS`. Add the yearly prices to the customer portal's plan-switching products so subscribers can move between them

## Useful Commands

### Start or rebuild

```bash
docker-compose up -d --build
```

### Stream logs

```bash
docker-compose logs -f
docker-compose logs -f backend
docker-compose logs -f worker
```

### Stop services

```bash
docker-compose down
```

### Reset containers and volumes

```bash
docker-compose down -v
docker-compose up -d --build
```

Warning: `docker-compose down -v` deletes database and Redis data.

## Next Steps

- Review [Configuration](./configuration.md) before changing defaults
- Review [App Guide](./app-guide.md) to understand the UI and workflows
- Review [Troubleshooting](./troubleshooting.md) if tasks do not process correctly
