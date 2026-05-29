# OPNsense Multi-LAN Isolation บน Proxmox

ตั้งค่า OPNsense VM เป็น router แยก LAN 2 วง ที่ isolated จากกันและจาก WAN

## Architecture

```
WAN (192.168.0.x)
    │
    ▼
vmbr0 ─── OPNsense VM ─── vmbr1 (LAN10: 192.168.10.0/24)
                │              ↕ BLOCKED
                └── vmbr2 (LAN20: 192.168.20.0/24)

LAN10 ✕ LAN20 (isolated)
LAN10 ✕ WAN subnet
LAN20 ✕ WAN subnet
LAN10/20 → Internet (allowed)
```

## Prerequisites

- Proxmox VE host (192.168.0.66)
- OPNsense ISO image
- 1 NIC บน Proxmox (ใช้ bridge แยก)

## Steps

### 1. Proxmox Network Setup

สร้าง bridges:

| Bridge | Role | IP |
|--------|------|-----|
| vmbr0 | WAN | 192.168.0.66 |
| vmbr1 | LAN10 | ไม่มี IP (OPNsense ถือ) |
| vmbr2 | LAN20 | ไม่มี IP (OPNsense ถือ) |

**สำคัญ**: vmbr1 และ vmbr2 ห้ามตั้ง IP เพราะ OPNsense จะเป็นคนถือ IP เอง

### 2. สร้าง OPNsense VM

1. **Create VM**:
   - **Name**: `opnsense`
   - **OS**: FreeBSD
   - **CPU**: 2 cores
   - **RAM**: 2048 MB
   - **Disk**: 16 GB
   - **Network**: เพิ่ม 3 devices:
     - Device 0: vmbr0 (WAN)
     - Device 1: vmbr1 (LAN10)
     - Device 2: vmbr2 (LAN20)

2. Mount OPNsense ISO และติดตั้ง

### 3. Interface Assignment

ใน OPNsense console:

| Interface | Bridge | IP | Role |
|-----------|--------|-----|------|
| vtnet0 | vmbr0 | DHCP หรือ 192.168.0.50 | WAN |
| vtnet1 | vmbr1 | 192.168.10.1/24 | LAN1 |
| vtnet2 | vmbr2 | 192.168.20.1/24 | LAN2 |

### 4. DHCP Setup

**LAN1 (192.168.10.0/24)**:
- Range: 192.168.10.100 - 192.168.10.200
- Gateway: 192.168.10.1
- DNS: 192.168.10.1 หรือ 1.1.1.1

**LAN2 (192.168.20.0/24)**:
- Range: 192.168.20.100 - 192.168.20.200
- Gateway: 192.168.20.1
- DNS: 192.168.20.1 หรือ 1.1.1.1

### 5. Firewall Rules

ตั้งค่าใน OPNsense > Firewall > Rules:

**LAN10 Rules** (เรียงลำดับ):

| # | Action | Source | Destination | Description |
|---|--------|--------|-------------|-------------|
| 1 | Block | LAN1 net | 192.168.20.0/24 | Block LAN10 → LAN20 |
| 2 | Block | LAN1 net | 192.168.0.0/24 | Block LAN10 → WAN |
| 3 | Pass | LAN1 net | any | Allow Internet |

**LAN20 Rules** (เหมือนกัน สลับวง):

| # | Action | Source | Destination | Description |
|---|--------|--------|-------------|-------------|
| 1 | Block | LAN2 net | 192.168.10.0/24 | Block LAN20 → LAN10 |
| 2 | Block | LAN2 net | 192.168.0.0/24 | Block LAN20 → WAN |
| 3 | Pass | LAN2 net | any | Allow Internet |

### 6. NAT Setup

ไปที่ Firewall > NAT > Outbound:

เลือก **Automatic Outbound NAT**

LAN10 และ LAN20 จะออก internet ได้อัตโนมัติ

## Verification

จากเครื่องใน LAN10 (192.168.10.x):

```bash
ping 192.168.0.1    # → timeout (ถูกต้อง, block WAN)
ping 192.168.20.1   # → timeout (ถูกต้อง, block LAN20)
ping 8.8.8.8        # → ได้ (internet ทำงาน)
curl ifconfig.me    # → ได้ IP สาธารณะ
```

LAN20 ทดสอบเหมือนกัน
