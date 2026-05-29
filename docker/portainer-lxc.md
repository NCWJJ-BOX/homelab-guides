# Docker + Portainer บน Proxmox LXC

ติดตั้ง Docker และ Portainer บน LXC Container สำหรับจัดการ containers ผ่าน GUI

## Prerequisites

- Proxmox VE
- Debian 12 หรือ Ubuntu 22.04/24.04 LXC template

## Steps

### 1. เตรียม LXC Container

สร้าง LXC Container ด้วย Debian 12 หรือ Ubuntu 22.04+

เปิด LXC features (ถ้าจำเป็น):

```bash
# บน Proxmox host
nano /etc/pve/lxc/<CTID>.conf
```

เพิ่ม:

```
features: nesting=1,fuse=1,keyctl=1
```

```bash
pct restart <CTID>
```

### 2. ติดตั้ง Docker

```bash
apt update && apt upgrade -y
apt install -y ca-certificates curl gnupg lsb-release

mkdir -p /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg | gpg --dearmor -o /etc/apt/keyrings/docker.gpg

echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/ubuntu $(lsb_release -cs) stable" | tee /etc/apt/sources.list.d/docker.list > /dev/null

apt update
apt install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
```

### 3. สร้าง Portainer Stack

```bash
mkdir -p ~/portainer && cd ~/portainer
```

สร้าง `docker-compose.yml`:

```yaml
services:
  portainer:
    image: portainer/portainer-ce:latest
    container_name: portainer
    restart: always
    environment:
      - DOCKER_MIN_API_VERSION=1.24
    ports:
      - "8000:8000"
      - "9443:9443"
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock
      - portainer_data:/data

volumes:
  portainer_data:
```

### 4. เริ่ม Portainer

```bash
docker compose up -d
```

### 5. เข้าใช้งาน

เปิดเบราว์เซอร์:

```
https://<IP-LXC>:9443
```

ตั้งค่า password admin ครั้งแรก แล้วเริ่มจัดการ containers

## Verification

```bash
docker ps                    # เห็น portainer container
docker compose ps            # สถานะ running
curl -k https://localhost:9443  # API ตอบ
```

## Notes

- **LXC Nesting**: ต้องเปิด nesting เพื่อให้ Docker ทำงานใน LXC
- **Security**: แนะนำ firewall จำกัด port 8000/9443
- **Unprivileged Container**: อาจต้องเพิ่ม `lxc.apparmor.profile: unconfined`
