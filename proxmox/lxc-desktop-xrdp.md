# XFCE Desktop + XRDP บน Proxmox LXC

ติดตั้ง desktop environment บน LXC Container สำหรับ remote ผ่าน Guacamole (RDP)

## Prerequisites

- Proxmox VE
- Ubuntu 22.04/24.04 LXC template
- Guacamole หรือ RDP client

## Steps

### 1. เปิด LXC Features

สร้าง LXC 时 เปิด:

```
Features: Nesting ✓, Fuse ✓, Keyctl ✓
```

ถ้าสร้างแล้ว แก้ config:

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

### 2. ติดตั้ง XFCE Desktop

```bash
apt update && apt upgrade -y
apt install -y xfce4 xfce4-goodies lightdm lightdm-gtk-greeter dbus dbus-x11
```

เลือก **LightDM** เมื่อถาม

### 3. ติดตั้ง XRDP

```bash
apt install -y xrdp
adduser xrdp ssl-cert
```

### 4. ติดตั้ง Xorg

```bash
apt install -y xorgxrdp xserver-xorg-core xserver-xorg
echo "allowed_users=anybody" > /etc/X11/Xwrapper.config
```

### 5. ตั้งค่า startwm.sh

```bash
nano /etc/xrdp/startwm.sh
```

ลบเนื้อหาทั้งหมดแล้วใส่:

```bash
#!/bin/sh
if [ -r /etc/profile ]; then
    . /etc/profile
fi
unset DBUS_SESSION_BUS_ADDRESS
unset XDG_RUNTIME_DIR
startxfce4
```

```bash
chmod +x /etc/xrdp/startwm.sh
```

### 6. ตั้งค่า Session สำหรับ User

```bash
su - <username>
echo xfce4-session > ~/.xsession
echo "xfce4-session" > ~/.xinitrc
chmod +x ~/.xsession ~/.xinitrc
exit
```

### 7. Restart XRDP

```bash
systemctl restart xrdp
systemctl restart xrdp-sesman
systemctl status xrdp    # ตรวจสอบ
```

### 8. ตั้งค่า Guacamole

สร้าง Connection ใหม่:

| Setting | Value |
|---------|-------|
| Protocol | RDP |
| Hostname | IP ของ LXC |
| Port | 3389 |
| Username | user ที่ตั้งค่าไว้ |
| Security Mode | RDP |

Performance: Disable wallpaper, animations, effects

## Verification

- `systemctl status xrdp` → active (running)
- Connect ผ่าน Guacamole หรือ RDP client ได้
