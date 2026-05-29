# MikroTik CHR บน Proxmox

ดาวน์โหลดและเตรียม MikroTik Cloud Hosted Router image สำหรับ Proxmox

## Prerequisites

- Proxmox host หรือ Linux server
- เข้าถึง internet

## Steps

### 1. ติดตั้ง tools

```bash
apt update && apt install -y unzip
```

### 2. ดาวน์โหลด CHR Image

```bash
# เปลี่ยน version ตามต้องการ (ดูล่าสุดที่ mikrotik.com/download/archive)
wget https://download.mikrotik.com/routeros/7.16.1/chr-7.16.1.img.zip -O chr.img.zip
```

### 3. แตกไฟล์

```bash
unzip chr.img.zip -d .
# ได้ไฟล์ chr-7.16.1.img
```

### 4. Import เข้า Proxmox

```bash
# Import disk
qm importdisk <VMID> chr-7.16.1.img local-lvm

# เพิ่ม disk ใน VM (Hardware > Add > Hard Disk)
# ตั้งเป็น boot disk (Options > Boot Order)
```

### 5. สร้าง VM

ถ้ายังไม่มี VM:

- **CPU**: 1 core
- **RAM**: 128-256 MB
- **Network**: 1+ VirtIO devices

## Verification

```bash
qm start <VMID>
# เข้า console > login: admin (ไม่มี password)
/system resource print   # ดู version
```
