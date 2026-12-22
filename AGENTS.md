# Project Agent Instructions

## Language

Respond to chat output in Traditional Chinese.

For code-related content, including code, identifiers, comments, commit messages, commands, file paths, API names, error messages, and technical terms where English is conventional, use English.

## Branch Policy

- Perform active development directly on `develop`.
- Reserve `main` for releases.
- Do not create branches unless the user explicitly requests one.
- Keep the working checkout on `develop` after development work unless the user explicitly requests otherwise.

## Project Memo / Recap Memory

- When the user asks to keep a project memo, project memory, project recap, full recap, or session recap for this project, save it under:
  `/Users/lukesun/Documents/Obsidian Vault/5️⃣ Projects/tickbase/radar`
- Use the following folder for routine project development and maintenance logs:
  `/Users/lukesun/Documents/Obsidian Vault/5️⃣ Projects/tickbase/devlogs`
- When creating new development notes, deployment logs, maintenance logs, or implementation progress documents for this project, prefer the `devlogs` folder unless the user explicitly asks for a different project memo location.
- This project memo path is separate from the daily log recap rule in the global `AGENTS.md`.
- Continue to use the daily log file specified by the global `AGENTS.md` for routine daily log recaps.

## HomeLab Deployment Memory

- Production target: `luke@192.168.1.199`（`homelab199` / Tailscale `100.105.27.35`; migrated from `mini200` `192.168.1.200` on 2026-12-22）.
- Production directory: `/home/luke/apps/xauusd-trading-monitor`.
- Production deployment files live under `/home/luke/apps/xauusd-trading-monitor/infra`.
- Production runtime data must live outside `infra/` (currently `/home/luke/apps/xauusd-trading-monitor/data/telegram-sessions`); `infra/` is managed by deployment rsync.
- Local production deployment files live under `/Users/lukesun/Projects/trading-sys/repos/xauusd-trading-monitor/infra`.
- Production Docker Compose files: `infra/docker-compose.prod.yml` plus runtime pin overlay `infra/docker-compose.homelab199-pins.yml` (update or drop the pin overlay intentionally when upgrading pinned services).
- Production environment file on HomeLab: `infra/.env` (`DASHBOARD_API_HOST_PORT=18082` to avoid `rivelo` on `127.0.0.1:18080`).
- Do not overwrite HomeLab `infra/.env` or `infra/docker-compose.homelab199-pins.yml` during `rsync`; `.env` contains runtime credentials.
- Daily backup timer on `homelab199`: `xauusd-backup.timer` (04:15 Asia/Bangkok) writes verified `pg_dump -Fc` + Telethon session archives to `/mnt/storage/backups/xauusd-event-radar/` (14 copies). Never run `docker image prune` on `homelab199` (protects pinned backup-verification `<none>` images).
- GHCR namespace: `ghcr.io/mrsuner/xauusd-trading-monitor`.
- Use the current commit short hash as `IMAGE_TAG` for deployment.
- Build and push production images from local machine:
  `IMAGE_PLATFORM=linux/amd64 IMAGE_TAG=$(git rev-parse --short HEAD) make docker-build-push`
- Sync deployment files to HomeLab:
  `rsync -az --delete --exclude '.env' --exclude 'docker-compose.homelab199-pins.yml' --exclude 'data/' infra/ luke@192.168.1.199:/home/luke/apps/xauusd-trading-monitor/infra/`
- Update HomeLab image tag:
  `ssh luke@192.168.1.199 'cd /home/luke/apps/xauusd-trading-monitor && cp infra/.env infra/.env.backup.$(date +%Y%m%d%H%M%S) && sed -i "s/^IMAGE_TAG=.*/IMAGE_TAG=<tag>/" infra/.env'`
- Deploy on HomeLab:
  `ssh luke@192.168.1.199 'cd /home/luke/apps/xauusd-trading-monitor && COMPOSE_PROFILES=public-publishing,public-website,anomaly-consumer docker compose --env-file infra/.env -f infra/docker-compose.prod.yml -f infra/docker-compose.homelab199-pins.yml pull && COMPOSE_PROFILES=public-publishing,public-website,anomaly-consumer docker compose --env-file infra/.env -f infra/docker-compose.prod.yml -f infra/docker-compose.homelab199-pins.yml up -d --remove-orphans --scale normalizer-classifier=2'`
- Verify deployment:
  `ssh luke@192.168.1.199 'cd /home/luke/apps/xauusd-trading-monitor && COMPOSE_PROFILES=public-publishing,public-website,anomaly-consumer docker compose --env-file infra/.env -f infra/docker-compose.prod.yml -f infra/docker-compose.homelab199-pins.yml ps'`
  `curl -fsS http://192.168.1.199:5173/api/health`
  `curl -fsS http://192.168.1.199:5173/api/stats/ai-usage`
- Dashboard URL: `http://192.168.1.199:5173` (Tailscale: `http://100.105.27.35:5173`).
- Dashboard API is exposed through the dashboard web proxy under `/api/*`; direct host port is configured by `DASHBOARD_API_HOST_PORT` (`18082`) in HomeLab `infra/.env`.
- `ALERT_DRY_RUN=true` is safe for deployment testing. Confirm with the user before changing it to `false`.
- Telegram user session is persisted on HomeLab through `TELEGRAM_SESSION_HOST_DIR` (`/home/luke/apps/xauusd-trading-monitor/data/telegram-sessions`); keep it outside `infra/`, do not sync local `infra/data/`, and do not delete the session directory unless re-authorization is intended.
- If Telegram authorization is needed, run the collector interactively on HomeLab and ask the user for the phone/code/password step by step.

## VPS Production Authority

For82 public API/notification infra, use `docs/vps-deployment.md` and the umbrella
`infra/README.md`. Canonical production envs are project-local under `infra/`;
the active notification profile and existing identities must be preserved. The
shared82 authority uses `docker-compose.shared82.yml` and `.env.shared82.*`.
Dedicated82 commands are historical. HomeLab commands above are not VPS commands.
