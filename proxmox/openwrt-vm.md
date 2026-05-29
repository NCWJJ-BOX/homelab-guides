# OpenWrt VM Multi-LAN บน Proxmox

ตั้งค่า OpenWrt VM เป็น router แยกหลาย LAN บน Proxmox ด้วย NIC เดียว

## Architecture

```
Internet (192.168.0.1)
    │
    ▼
vmbr0 (WAN) ─── OpenWrt VM ─── vmbr1 (LAN10: 192.168.10.0/24)
                    │
                    └── vmbr2 (LAN20: 192.168.20.0/24)
```

## Prerequisites

- Proxmox VE host
- OpenWrt x86_64 image (generic-ext4-combined.img.gz)
- Router/Gateway: 192.168.0.1

## Steps

### 1. สร้าง VM

1. **Create VM** ใน Proxmox:
   - **Name**: `openwrt`
   - **OS**: Linux 5.x - 2.6 Kernel, Do not use any media
   - **System**: Machine q35, BIOS SeaBIOS, SCSI VirtIO SCSI
   - **Disk**: SCSI, 512 MB, RAW
   - **CPU**: 1 core, type host
   - **RAM**: 512 MB
   - **Network**: เพิ่ม 3 devices:
     - Device 0: Bridge vmbr0, VirtIO (WAN)
     - Device 1: Bridge vmbr1, VirtIO (LAN10)
     - Device 2: Bridge vmbr2, VirtIO (LAN20)

### 2. Import OpenWrt Image

```bash
# อัพโหลด image ไป Proxmox host
scp openwrt-*-x86-64-generic-ext4-combined.img root@<PROXMOX_IP>:/root

# Import เป็น disk
qm importdisk <VMID> /root/openwrt-*.img local-lvm

# เพิ่ม disk ใน VM (Hardware > Add > Hard Disk)
# Detach + Delete disk เดิม
# ตั้ง disk ใหม่เป็น boot (Options > Boot Order)
```

### 3. เริ่ม VM และตั้งค่าพื้นฐาน

```bash
qm start <VMID>

# ใน console ของ VM
passwd                                    # ตั้ง password root
vi /etc/config/dropbear                   # ตรวจสอบ SSH port 22
/etc/init.d/dropbear restart              # เปิด SSH
```

### 4. ตั้งค่า Network

แก้ไข `/etc/config/network`:

```
config interface 'loopback'
    option device 'lo'
    option proto 'static'
    option ipaddr '127.0.0.1'
    option netmask '255.0.0.0'

config globals 'globals'
    option ula_prefix 'fdf7:2a11:5059::/48'

config device
    option name 'br-lan'
    option type 'bridge'
    list ports 'eth0'

config interface 'lan'
    option device 'br-lan'
    option proto 'static'
    option ipaddr '192.168.0.50'
    option netmask '255.255.255.0'
    option gateway '192.168.0.1'
    option dns '192.168.0.1'

config interface 'lan10'
    option device 'eth1'
    option proto 'static'
    option ipaddr '192.168.10.1'
    option netmask '255.255.255.0'

config interface 'lan20'
    option device 'eth2'
    option proto 'static'
    option ipaddr '192.168.20.1'
    option netmask '255.255.255.0'
```

```bash
/etc/init.d/network restart
```

### 5. ตั้งค่า DHCP

แก้ไข `/etc/config/dhcp`:

```
config dhcp 'lan'
    option interface 'lan'
    option start '100'
    option limit '150'
    option leasetime '12h'

config dhcp 'lan10'
    option interface 'lan10'
    option start '2'
    option limit '253'
    option leasetime '12h'

config dhcp 'lan20'
    option interface 'lan20'
    option start '2'
    option limit '253'
    option leasetime '12h'
```

```bash
/etc/init.d/dnsmasq restart
```

### 6. ตั้งค่า Firewall

แก้ไข `/etc/config/firewall`:

```
config defaults
    option syn_flood '1'
    option input 'REJECT'
    option output 'ACCEPT'
    option forward 'REJECT'

config zone
    option name 'lan'
    option input 'ACCEPT'
    option output 'ACCEPT'
    option forward 'ACCEPT'
    list network 'lan'
    option masq '1'

config zone
    option name 'lan10'
    option input 'ACCEPT'
    option output 'ACCEPT'
    option forward 'ACCEPT'
    list network 'lan10'

config zone
    option name 'lan20'
    option input 'ACCEPT'
    option output 'ACCEPT'
    option forward 'ACCEPT'
    list network 'lan20'

config forwarding
    option src 'lan10'
    option dest 'lan'

config forwarding
    option src 'lan20'
    option dest 'lan'
```

```bash
/etc/init.d/firewall restart
```

### 7. ตั้งค่า Static Route ใน Router

เข้า router web UI (http://192.168.0.1) > Advanced Settings > Static Route:

| Destination | Subnet Mask | Gateway |
|-------------|-------------|---------|
| 192.168.10.0 | 255.255.255.0 | 192.168.0.50 |
| 192.168.20.0 | 255.255.255.0 | 192.168.0.50 |

### 8. ตั้งค่า Proxmox Bridges

ตรวจสอบ bridge ใน Proxmox > Node > Network:

| Bridge | Ports | IP | VLAN Aware |
|--------|-------|----|------------|
| vmbr0 | eno1 (NIC จริง) | None | No |
| vmbr1 | None | None | No |
| vmbr2 | None | None | No |

## Verification

```bash
# ใน OpenWrt
ip a                    # ตรวจสอบ br-lan, eth1, eth2
ping 192.168.0.1        # Tenda gateway
ping 8.8.8.8            # Internet
ping google.com         # DNS

# ใน VM ที่ต่อ lan10/lan20
ip a                    # ได้ IP 192.168.10.x หรือ 192.168.20.x
ping 192.168.10.1       # OpenWrt
ping 8.8.8.8            # Internet
```

## Troubleshooting

| Problem | Check |
|---------|-------|
| VM ไม่ได้รับ IP | `cat /tmp/dhcp.leases`, `logread \| grep dnsmasq` |
| Ping ไม่ถึง internet | `ip route`, ตรวจสอบ firewall rules |
| DNS ไม่ทำงาน | `uci add_list dhcp.@dnsmasq[0].server='8.8.8.8'` |

## LuCI (Web GUI)

```bash
opkg update && opkg install luci
# เข้า http://192.168.0.50
```
