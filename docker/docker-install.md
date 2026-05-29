# Docker Installation บน Ubuntu/Debian

ติดตั้ง Docker Engine + Docker Compose plugin

## Prerequisites

- Ubuntu 22.04/24.04 หรือ Debian 12
- sudo access
- Internet connection

## Steps

### 1. อัปเดตระบบ

```bash
sudo apt update && sudo apt upgrade -y
```

### 2. ติดตั้ง dependencies

```bash
sudo apt install -y ca-certificates curl gnupg
```

### 3. เพิ่ม Docker GPG Key และ Repository

```bash
sudo install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg | sudo tee /etc/apt/keyrings/docker.asc > /dev/null
sudo chmod a+r /etc/apt/keyrings/docker.asc

echo \
  "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu \
  $(. /etc/os-release && echo "$VERSION_CODENAME") stable" | \
  sudo tee /etc/apt/sources.list.d/docker.list > /dev/null

sudo apt update
```

### 4. ติดตั้ง Docker Engine

```bash
sudo apt install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
```

### 5. เพิ่ม user เข้า docker group

```bash
sudo usermod -aG docker $USER
```

**ต้อง logout + login ใหม่** ถึงจะใช้ docker ไม่ต้อง sudo

## Verification

```bash
docker --version
docker compose version
sudo systemctl status docker
docker run hello-world
```

## Notes

- ใช้ `docker compose` (v2 integrated) แทน `docker-compose` (v1 standalone)
- Debian: เปลี่ยน `ubuntu` เป็น `debian` ใน repository URL
