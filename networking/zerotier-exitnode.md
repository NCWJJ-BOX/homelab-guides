# ZeroTier Exit Node บน Proxmox

ตั้งค่า ZeroTier exit node สำหรับให้อุปกรณ์อื่นในเครือข่าย ZeroTier ออก internet ผ่าน Proxmox

## Prerequisites

- Proxmox host หรือ Linux server
- ZeroTier account (https://my.zerotier.com)

## Steps

### 1. ติดตั้ง ZeroTier

```bash
curl -s https://install.zerotier.com | sudo bash
```

### 2. เข้าร่วมเครือข่าย

```bash
sudo zerotier-cli join <NETWORK_ID>
zerotier-cli listnetworks    # ตรวจสอบ สถานะ OK
```

### 3. เปิด IPv4 Forwarding

```bash
sudo nano /etc/sysctl.conf
```

ปลด comment หรือเพิ่ม:

```
net.ipv4.ip_forward=1
```

```bash
sudo sysctl -p
sudo sysctl net.ipv4.ip_forward    # ควร = 1
```

### 4. ตั้งค่า NAT

```bash
export ZT_IF=ztXXXXXX    # ZeroTier interface (ดูจาก ip a)
export WAN_IF=eth0        # WAN interface

sudo iptables -t nat -A POSTROUTING -o $WAN_IF -j MASQUERADE
sudo iptables -A FORWARD -m conntrack --ctstate RELATED,ESTABLISHED -j ACCEPT
sudo iptables -A FORWARD -i $ZT_IF -o $WAN_IF -j ACCEPT

# บันทึก rules
sudo apt install -y iptables-persistent
sudo netfilter-persistent save
```

### 5. ตั้งค่า ZeroTier Central

1. เข้า https://my.zerotier.com
2. ไป Networks > เลือก network
3. **Members**: หา Proxmox node > เปิด **Allow Default Route / Exit Node**
4. **Managed Routes**: เพิ่ม:
   - Destination: `0.0.0.0/0`
   - Via: `<IP ของ Proxmox บน ZeroTier>`

### 6. ใช้งานบน Client

1. เปิด ZeroTier app
2. เข้าร่วม network เดียวกัน
3. เปิด **Use Exit Node** > เลือก Proxmox node
4. รอ sync

## Verification

```bash
# บน client
# เปิด ifconfig.me → ควรเห็น IP สาธารณะของ Proxmox
ping 8.8.8.8
```

## Notes

- ZeroTier interface ชื่อ `zt` + hex string (ดูจาก `ip a`)
- ต้อง authorize device ใน ZeroTier Central ก่อน
- Managed Routes ต้องตั้งใน Central ไม่ใช่บน node
