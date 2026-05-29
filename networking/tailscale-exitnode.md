# Tailscale Exit Node + Subnet Router

ตั้งค่า Tailscale บน Proxmox เป็น exit node และ subnet router สำหรับเข้าถึง LAN จากระยะไกล

## Prerequisites

- Proxmox host หรือ Linux server
- Tailscale account

## Steps

### 1. ติดตั้ง Tailscale

```bash
curl -fsSL https://tailscale.com/install.sh | sh
sudo systemctl status tailscaled    # ควร active (running)
```

### 2. เปิดใช้งาน Exit Node + Subnet Router

```bash
sudo tailscale up --advertise-exit-node --advertise-routes=192.168.0.0/24
```

- `--advertise-exit-node`: ประกาศเป็น exit node
- `--advertise-routes=192.168.0.0/24`: ประกาศ subnet ให้ Tailscale เข้าถึงได้

จะได้ลิงก์สำหรับ login → เปิดในเบราว์เซอร์เพื่อยืนยัน

### 3. Approve Routes

ใน Tailscale admin (https://login.tailscale.com):

1. ไป Settings > Subnets
2. Approve route `192.168.0.0/24`

### 4. ตั้งค่า Firewall (iptables)

```bash
# NAT traffic จาก LAN ออก internet ผ่าน Tailscale
sudo iptables -t nat -A POSTROUTING -o tailscale0 -s 192.168.0.0/24 -j MASQUERADE

# Forwarding
sudo iptables -A FORWARD -i eth0 -o tailscale0 -j ACCEPT
sudo iptables -A FORWARD -i tailscale0 -o eth0 -m conntrack --ctstate RELATED,ESTABLISHED -j ACCEPT

# บันทึก rules
sudo apt install -y iptables-persistent
sudo netfilter-persistent save
```

### 5. ใช้งานบน Client

1. ติดตั้ง Tailscale บน client
2. Login เข้า network เดียวกัน
3. เปิด **Use Exit Node** > เลือก node ที่ตั้งค่าไว้
4. ตอนนี้ traffic จะออกผ่าน Proxmox และเข้าถึง LAN ได้

## Verification

```bash
# บน Proxmox
ip addr show tailscale0
ip route | grep tailscale0
sudo iptables -t nat -L -n -v

# บน Client
# เปิด ifconfig.me → ควรเห็น IP ของ Proxmox
# ping 192.168.0.x → เข้าถึง LAN ได้
```
