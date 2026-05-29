# CasaOS on LXC Container

ติดตั้ง CasaOS บน LXC Container ใน Proxmox VE สำหรับจัดการ server และ applications ผ่าน web GUI

## Prerequisites

- Proxmox VE ที่เข้าถึงได้ผ่าน web UI
- Template: Debian 12 หรือ Ubuntu 22.04+ (ต้องมี systemd)
- Resources: CPU 1-2 cores, RAM 1-2 GB, Disk 10-20 GB

## Steps

### 1. สร้าง LXC Container

1. เข้า Proxmox Web GUI
2. คลิก **Create CT**
3. ตั้งค่า:
   - **Hostname**: `casaos-ct`
   - **Password**: ตั้งรหัสผ่าน root
   - **Template**: Debian 12 หรือ Ubuntu 22.04
   - **CPU**: 1-2 cores
   - **RAM**: 1024-2048 MB
   - **Disk**: 10-20 GB
   - **Network**: DHCP หรือ Static IP ตามต้องการ
4. คลิก **Finish**

### 2. เข้า Container และอัปเดตระบบ

```bash
pct enter <CTID>
apt update && apt upgrade -y
```

### 3. ติดตั้ง Docker

```bash
apt install -y docker.io
systemctl enable --now docker
```

### 4. ติดตั้ง CasaOS

```bash
curl -fsSL https://get.casaos.io | bash
```

สคริปต์จะดาวน์โหลดและติดตั้ง CasaOS โดยอัตโนมัติ

### 5. เข้าใช้งาน

เปิดเบราว์เซอร์ไปที่:

```
http://<IP-CT>:80
```

## Verification

- เข้า CasaOS web UI ได้
- สามารถ install apps ผ่าน App Store ได้

## Notes

- **Systemd**: Template ต้องมี systemd ถ้าใช้ Debian minimal ให้เปลี่ยนเป็น Ubuntu หรือ Debian มาตรฐาน
- **Firewall**: เปิด port 80/443 ใน Proxmox firewall ถ้าต้องการเข้าจากภายนอก
- **Storage**: ถ้าต้องการเก็บข้อมูลจำนวนมาก ให้เพิ่ม disk หรือ mount storage เพิ่มเติม
