# OpenCode Dev Stack Guide

Docker stack for `opencode-multi-auth` + a small accounts status page.

Exposes one entrypoint on your host:
- `http://localhost:3434/` dashboard
- `http://localhost:3434/accounts` accounts status (HTML)
- `http://localhost:3434/accounts.json` accounts status (JSON)

## Requirements

- Docker Desktop (Windows) or Docker Engine (Linux/macOS)
- `docker compose` available

## Quick start

1) Create `.env` (optional but recommended)

```powershell
copy .env.example .env
notepad .env
```

Set `OPENCODE_MULTI_AUTH_DIR` to the folder that contains your `accounts.json`.

Windows example:

```dotenv
OPENCODE_MULTI_AUTH_DIR=C:/Users/<YOU>/.config/opencode-multi-auth
# CODEX_DIR=C:/Users/<YOU>/.codex
```

2) Start

```powershell
docker compose up -d --build
docker compose ps
```

3) Open

- `http://localhost:3434/`

## Managing accounts (inside container)

The web UI and CLI run in the `multi_auth_web` container.

```powershell
docker compose exec multi_auth_web node /opt/opencode-multi-auth-codex/dist/cli.js --help
```

Common flows:

```powershell
docker compose exec multi_auth_web node /opt/opencode-multi-auth-codex/dist/cli.js status
docker compose exec multi_auth_web node /opt/opencode-multi-auth-codex/dist/cli.js add
```

## Troubleshooting

- Dashboard shows 0 accounts
  - `OPENCODE_MULTI_AUTH_DIR` likely points to the wrong folder.
  - Ensure the file exists on your host: `<OPENCODE_MULTI_AUTH_DIR>/accounts.json`.
- Docker Desktop can't mount your Windows path
  - Use forward slashes in `.env` (example in `.env.example`).
  - Ensure the drive is shared in Docker Desktop settings.

## Notes

- Runtime data is ignored by git: `data/opencode-multi-auth/`, `data/codex/`, `.env`.
- `proxy` shares a network namespace with `multi_auth_web` because the dashboard binds localhost-only.
