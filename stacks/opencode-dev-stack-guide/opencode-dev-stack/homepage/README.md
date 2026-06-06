Homepage OpenCode Cards

Goal

Keep the Homepage service cards for OpenCode Web and Multi Auth in git, without committing any secrets from the full services.yaml.

Files

- opencode-dev-stack/homepage/services-dev-tools-opencode.yaml

How to use

1) Open your Homepage services.yaml on the host that runs Homepage.

2) Copy the YAML block from services-dev-tools-opencode.yaml into your existing Dev Tools group.

3) Restart Homepage.

Notes

- This repo only stores a safe snippet. Your real services.yaml likely contains API keys (Pi-hole, Portainer, Proxmox, etc). Do not commit those to a public repo.
- URLs here are for the Dev LXC where OpenCode and Multi Auth are running.
