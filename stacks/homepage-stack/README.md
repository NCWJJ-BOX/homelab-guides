# Homepage stack

Run Homepage with a prebuilt config using Docker Compose.

## Quick start

1. Copy environment file

   cp .env.example .env

2. Edit placeholders

   - Update the widget credentials in config/services.yaml
   - Or keep widgets without credentials and they will show no data

3. Start

   docker compose up -d

4. Open

   http://localhost:3005

## Notes
.
- This repo is safe to publish because it does not include real secrets.
- If you enable the Docker socket mount, Homepage can read local Docker metadata. Treat the dashboard as sensitive.
l
