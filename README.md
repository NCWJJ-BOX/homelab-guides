# Homelab Guides

คู่มือ setup infrastructure ทั้งหมดในที่เดียว รวบรวมจากประสบการณ์ใช้งานจริง

## Proxmox & Virtualization

| Guide | Description |
|-------|-------------|
| [CasaOS on LXC](proxmox/casaos-lxc.md) | ติดตั้ง CasaOS บน LXC Container |
| [OpenWrt VM](proxmox/openwrt-vm.md) | OpenWrt VM multi-LAN บน Proxmox |
| [OPNsense Multi-LAN](proxmox/opnsense-multilan.md) | OPNsense router แยก LAN isolation |
| [MikroTik CHR](proxmox/mikrotik-chr.md) | MikroTik CHR image บน Proxmox |
| [LXC Desktop + XRDP](proxmox/lxc-desktop-xrdp.md) | XFCE + XRDP บน LXC + Guacamole |

## Docker & CI/CD

| Guide | Description |
|-------|-------------|
| [Docker Installation](docker/docker-install.md) | ติดตั้ง Docker Engine บน Ubuntu/Debian |
| [Portainer on LXC](docker/portainer-lxc.md) | Docker + Portainer บน Proxmox LXC |
| [Jenkins + GitHub](docker/jenkins-github.md) | Jenkins pipeline กับ GitHub private repo |

## Monitoring

| Guide | Description |
|-------|-------------|
| [Prometheus + Grafana](monitoring/prometheus-grafana-proxmox.md) | Monitoring Proxmox VE Cluster |

## Networking & VPN

| Guide | Description |
|-------|-------------|
| [Tailscale Exit Node](networking/tailscale-exitnode.md) | Tailscale exit node + subnet router |
| [ZeroTier Exit Node](networking/zerotier-exitnode.md) | ZeroTier exit node บน Proxmox |

## Docker Stacks

| Stack | Description |
|-------|-------------|
| [OpenClaw Codex Dashboard](stacks/openclaw-stack/) | OpenClaw gateway + Codex Dashboard + Caddy reverse proxy |
| [OpenCode Dev Stack](stacks/opencode-dev-stack-guide/) | OpenCode multi-auth + accounts status dashboard |
| [Homepage Dashboard](stacks/homepage-stack/) | Homepage dashboard with prebuilt config |

## Troubleshooting

| Guide | Description |
|-------|-------------|
| [GitHub Desktop on Arch](troubleshooting/github-desktop-arch.md) | แก้ "The name is not activatable" |
| [Windows 11 OOBE Bypass](troubleshooting/win11-oobe-bypass.md) | Bypass network + Microsoft account |
