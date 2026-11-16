# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

XAUUSD Event Radar — an event-radar system for gold (XAUUSD) trading. It does **not** predict direction or give trade advice. It ingests geopolitical / macro news from many sources, layers them by source authority and stance, scores relevance, and surfaces **conflicts between power systems** (e.g. Trump claims a deal vs. Iran's IRGC denies it). V1 scope is the news layer only: collection → raw storage → preprocessing → model relevance judgement → notification. Market-data reverse lookup (`mt5-collector`, `market_snapshots`) is explicitly out of V1.

The authoritative product spec is `docs/overview.md`; scope boundaries are in `docs/final-target-and-v1-scope.md`. Read these before changing classification, severity, or source-layering logic.

## Language & branch conventions (from AGENTS.md)

- Chat/explanation output: **Traditional Chinese**. Code, identifiers, comments, commit messages, commands, paths, API names, error messages: **English**.
- Work on `develop` or feature branches off `develop`. **Never** commit to `main` unless the user explicitly asks for a release commit.

### Merge workflow

Promotion always flows **feature → `develop` → `main`**. `main` is the **release** branch — it only receives changes by merging `develop` at release time, never directly from a feature branch.

- Land a feature branch into `develop` (then push `develop`).
- Promote to `main` **only** when the user explicitly asks for a release; that merge comes from `develop`, not from a feature branch.
- Never skip `develop` by merging or pushing a feature branch straight into `main`.

## Architecture

Monorepo of independent Python backend services, a Laravel notification service, and two React frontends (`dashboard-web` and `public-web`). **PostgreSQL is the source of truth** for the private news pipeline; there is no message broker. Private pipeline services communicate by writing rows and polling work queues. The public API has its own database.

Data flow (V1):
```
telegram-collector / rss-collector
  → raw_items (+ raw_item_processing pending row)
  → normalizer-classifier  (polls the queue)
  → events / event_claims  (+ translation/summary fields on raw_items)
  → event-router  (writes alerts / public_outbox / route audit)
  → alert-dispatcher / telegram-channel-publisher  (delivery only)
  → dashboard-api → dashboard-web
```
`event-router` and `alert-dispatcher` runtime code exists and is included in `make dev`. Development defaults are safe: `ALERT_DRY_RUN=true` and `EVENT_ROUTER_DISPATCH_EXISTING_EVENTS_ON_START=false`.

### Routing & publishing flow

The flow is `events → event-router → alerts / public_outbox → alert-dispatcher / telegram-channel-publisher`. Spec: `docs/services/event-router.md`.

`event-router` is the sole service that decides exit routes. It polls **unrouted** `events` (`worker.py` → `db.unrouted_event_ids`), computes a neutral `route_score` (`policy.py` `route_score()`), runs per-route policy, and writes: `alerts` for private Telegram / Pushover delivery, `public_outbox` for public publishers, and an `event_route_decisions` audit row per (event, route) — queued or skipped with a reason (migration `0011`, unique on `(event_id, route_key)`). `alert-dispatcher` now only claims pending / retry `alerts` rows and sends them (`worker.py` is claim-and-deliver; its legacy `policy.py` + `create_alert_decisions` scan path survives but is gated behind `ENABLE_POLLING_FALLBACK`, default **false**). `telegram-channel-publisher` only claims public Telegram rows from `public_outbox`.

Route keys + enable defaults (`event-router/settings.py`): `private.telegram`, `private.pushover`, `public.telegram_channel` are **on**; `public.website`, `public.x` are **off** (V2). Each route has an env-tunable score threshold (e.g. `PRIVATE_TELEGRAM_ROUTE_SCORE_THRESHOLD=45`, S-events `=35`; pushover `=85`; public telegram `=65`). Backfill events (created before service start) are skipped for non-telegram routes per `EVENT_ROUTER_BACKFILL_MODE` (default `telegram_only`). Source rate-limit / cooldown is enforced via `db.alert_channel_stats`. Deterministic message text (no AI) is built in `event-router/message.py`; publishers do final platform packaging only. Spec detail in `docs/services/event-router.md`.

Key architectural facts:
- **Work queue, not pub/sub.** `normalizer-classifier` claims tasks from `raw_item_processing` using `SELECT ... FOR UPDATE SKIP LOCKED`, so multiple workers/concurrency are safe. Each task carries `status / attempt_count / next_retry_at / locked_by / locked_at / error_message` for crash recovery. Migration `0001` also emits `raw_item_created` via `pg_notify`, but the worker currently polls rather than listening to it. See `services/normalizer-classifier/src/normalizer_classifier/worker.py` and `db.py`.
- **Collectors don't judge.** Collectors only write `raw_items` / `source_health` and enqueue processing rows. All classification, relevance scoring, summarization, and claim direction is done by `normalizer-classifier`.
- **Rules-first, AI-assist.** Relevance/severity start from an explainable prefilter (keyword/actor/source-priority scoring in `normalization.py`); only items passing the prefilter are sent to a model. Severity is S/A/B/C.
- **No shared code yet.** Despite `packages/py-shared/` and `docs/project-structure.md`, that package is currently empty (`.gitkeep` only). **Each service vendors its own `models.py`, `db.py`, `settings.py`.** When editing shared-looking concepts (e.g. `SourceMetadata`, `RawItem`), changes do **not** propagate across services automatically — update each service that needs it.

### Model routing & cost guards (normalizer-classifier)

`settings.py` defines multiple OpenAI-style endpoints selected by route: `local`, `cloud_small`/cloud, `openrouter`, plus a separate **translation/summary** model chain (primary → fallback → paid fallback). The client is `model_client.OpenAIStyleModelClient` (plain `httpx`, OpenAI chat-completions shape).

Because a DB reset triggers Telegram backfill that can enqueue many items, there are **hard budget caps** to prevent runaway paid API calls, enforced in `worker.py`:
- `MAX_MODEL_CALLS_PER_RUN` (umbrella), `MAX_CLASSIFICATION_CALLS_PER_RUN`, `MAX_TRANSLATION_CALLS_PER_RUN`, `MAX_TRANSLATION_PAID_FALLBACK_CALLS_PER_RUN`. `0` = unlimited.
- `make dev` injects defaults (`20`) when unset. Keep these low in dev. See `docs/development.md` §6.

## Common commands

Local dev is driven by the `Makefile`. Tooling: **`uv`** for Python (per-service projects), **`npm`** for the web app, **Docker** for PostgreSQL.

```bash
make dev          # stop old app processes → start dev Postgres → alembic upgrade head
                  #   → background-run collectors + normalizer + dashboard-api (uv) + web (npm)
make dev-status   # show running dev services
make dev-logs     # tail var/dev/logs/*.log   (PIDs in var/dev/pids/)
make dev-stop     # stop app processes + dev Postgres container (volume preserved)
make dev-db       # just start dev Postgres
make dev-migrate  # alembic upgrade head against dev env
make test         # run pytest for all Python services
make web-build    # tsc -b && vite build
make compose-config  # validate prod compose file
```

First-time setup: `cp infra/.env.dev.example infra/.env.dev` then fill in Telegram + model endpoint + API keys.

### Tests

There is **no linter/formatter configured** (no ruff/black/mypy). `pytest` with `asyncio_mode = "auto"` per service.

```bash
# all services
make test
# one service
cd services/normalizer-classifier && uv run --group dev pytest
# one test
cd services/normalizer-classifier && uv run --group dev pytest tests/test_normalization.py::test_name
```

### Database migrations (Alembic)

Migrations live in `db/migrations/versions/` (config `db/alembic.ini`), and are a **deploy step**: in prod the one-shot `db-migrate` service runs `alembic upgrade head` and must succeed before app services start. Migrations are schema + idempotent seed only (no backfills / model calls / external APIs). Seed `sources` with `INSERT ... ON CONFLICT DO UPDATE`.

```bash
uv run --group db alembic -c db/alembic.ini revision -m "describe change"
uv run --group db alembic -c db/alembic.ini upgrade head
uv run --group db alembic -c db/alembic.ini downgrade -1   # local testing only
```
Destructive changes must be split across releases (add → write → backfill → drop). See `docs/database-migrations.md` and `docs/database-schema.md`.

## Frontend (apps/dashboard-web)

Read-only operator dashboard. Stack is fixed: **React 19, React Router 7, TanStack Query, TailwindCSS v4, DaisyUI v5, Vite, TypeScript**. Pages: Overview, Timeline, Events, EventDetail, Sources, Processing, Alerts. API access via `src/api/client.ts` using `VITE_DASHBOARD_API_BASE_URL` + `VITE_DASHBOARD_API_TOKEN` (derived from `DASHBOARD_API_BASE_URL` / `DASHBOARD_API_TOKEN` in dev).

```bash
cd apps/dashboard-web
npm run dev        # vite dev server (also started by `make dev`)
npm run build      # tsc -b && vite build
npm run typecheck  # tsc -b
npm test           # source-management component journey (Vitest + Testing Library)
npm run test:e2e   # Playwright; requires E2E_BASE_URL for a managed frontend test server
```

`apps/public-web` also has `npm test` and `npm run test:e2e`. Both E2E suites mock API responses in the browser and require `E2E_BASE_URL`; start their Vite servers through the local development runtime policy.

## Deployment

VPS public/notification authority: [docs/vps-deployment.md](docs/vps-deployment.md).
The `notifications` profile is active on82. Its new local canonical bundle is
prepared but not installed. The following paragraph describes **HomeLab only**.


HomeLab via Docker Compose pulling images from GHCR: `ghcr.io/mrsuner/xauusd-trading-monitor/<service>:<tag>`. Boot order: `postgres` (healthy) → `db-migrate` (completed) → app services. Prod config: `infra/docker-compose.prod.yml` + `infra/.env.example`. Constraint: only **one** `telegram-collector` instance per Telegram user session (session file needs a persistent volume). See `docs/deployment.md`.

## Where things are

- `services/<name>/src/<name>/` — each service: `__main__.py` (entry, `<name> run`), `settings.py` (pydantic-settings, env-aliased), `db.py`, `models.py`. Collectors add `collector.py` + mapping modules; normalizer adds `worker.py`, `normalization.py`, `model_client.py`.
- `docs/` — product + design docs; `docs/services/` has per-service specs.
- `infra/` — compose files, env examples, `scripts/dev-*.sh`.
- `db/migrations/versions/` — Alembic revisions.
