# Windows notes

## Paths for bind mounts

For Docker Desktop, prefer forward slashes in `.env`:

```dotenv
OPENCODE_MULTI_AUTH_DIR=C:/Users/<YOU>/.config/opencode-multi-auth
CODEX_DIR=C:/Users/<YOU>/.codex
```

If you use backslashes (`C:\\Users\\...`) Docker may fail to parse the bind mount on some setups.

## Finding your accounts.json

PowerShell:

```powershell
Get-ChildItem "$env:USERPROFILE\.config\opencode-multi-auth\accounts.json" -ErrorAction SilentlyContinue
```

Default location used by many setups:

- `%USERPROFILE%\.config\opencode-multi-auth\accounts.json`

## Commands

```powershell
docker compose up -d --build
docker compose logs -f --tail=200
docker compose down
```
