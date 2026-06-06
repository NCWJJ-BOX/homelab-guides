OpenCode Multi Auth UI

What this is

This folder contains the current production config and UI glue for the Multi Auth web dashboard and the Accounts page.

URLs

- Dashboard and login UI: http://192.168.10.15:3434/
- Accounts UI: http://192.168.10.15:3434/accounts
- Accounts JSON: http://192.168.10.15:3434/accounts.json

How it works

- Nginx listens on port 3434.
- Requests to slash accounts and slash accounts.json are proxied to a small Python status server on 127.0.0.1 port 3436.
- Everything else is proxied to the Multi Auth dashboard backend on 127.0.0.1 port 3435.
- Nginx also injects a small Accounts button into the dashboard HTML using sub_filter.

Files

- nginx/opencode-multi-auth-proxy.conf
- systemd/opencode-multi-auth-web.service
- systemd/opencode-multi-auth-status.service
- status-server/server.py
- env/multi-auth.env.example

Secrets and data

- Do not commit real passwords or tokens.
- The dashboard password is read from this file on the Dev LXC:

  /home/ncwjj/.config/opencode/multi-auth.env

  It contains OPENCODE_MULTI_AUTH_WEB_PASSWORD.

- Account runtime data comes from:

  /home/ncwjj/.config/opencode-multi-auth/accounts.json

Setup outline

1) Install opencode-multi-auth tooling so these commands exist for the user ncwjj

  /home/ncwjj/.local/bin/opencode-multi-auth
  /home/ncwjj/.local/bin/opencode-multi-auth-web

2) Put the password env file in place

  /home/ncwjj/.config/opencode/multi-auth.env

3) Install and start systemd services

  opencode-multi-auth-web.service
  opencode-multi-auth-status.service

4) Install nginx and enable the site

  nginx/opencode-multi-auth-proxy.conf

Notes

- The status server renders Remaining using the five hour rate limit and shows rate limit until as full date and time.
- The Accounts page auto reloads when accounts.json changes using ETag polling.
