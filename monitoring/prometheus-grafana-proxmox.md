# Prometheus + Grafana Monitoring สำหรับ Proxmox VE

ตั้งค่า monitoring stack สำหรับ Proxmox VE Cluster ด้วย LXC Containers

## Architecture

```
Proxmox Node/VM/CT
      │
      ▼
Prometheus PVE Exporter (port 9221)
      │ HTTP metrics
      ▼
Prometheus Server (port 9090)
      │ query
      ▼
Grafana (port 3000)
      ▼
Dashboard
```

## Prerequisites

- Proxmox VE Cluster
- 3 LXC Containers (Debian 12)
- Proxmox API Token

## Steps

### 1. สร้าง LXC Containers

| Container | Disk | CPU | RAM | Port |
|-----------|------|-----|-----|------|
| prometheus-pve-exporter | 4 GB | 1 core | 2 GB | 9221 |
| prometheus | 4 GB | 1 core | 2 GB | 9090 |
| grafana | 4 GB | 1 core | 2 GB | 3000 |

### 2. Prometheus PVE Exporter

```bash
bash <(curl -s https://raw.githubusercontent.com/community-scripts/ProxmoxVE/main/prometheus-pve-exporter/install.sh)
```

แก้ไข `/opt/prometheus-pve-exporter/pve.yml`:

```yaml
default:
  user: root@pam
  token_name: exporter
  token_value: <TOKEN_VALUE>
  verify_ssl: false
proxmox:
  host: <PROXMOX_NODE>
```

ทดสอบ:

```bash
curl http://localhost:9221/pve?target=<PROXMOX_NODE>
```

### 3. Prometheus Server

```bash
bash <(curl -s https://raw.githubusercontent.com/community-scripts/ProxmoxVE/main/prometheus/install.sh)
```

แก้ไข `/etc/prometheus/prometheus.yml`:

```yaml
global:
  scrape_interval: 15s
  evaluation_interval: 15s

scrape_configs:
  - job_name: "prometheus"
    static_configs:
      - targets: ["localhost:9090"]

  - job_name: "proxmox"
    metrics_path: /pve
    params:
      target: ['<PROXMOX_NODE>']
    static_configs:
      - targets: ['<EXPORTER_HOST>:9221']
```

```bash
systemctl restart prometheus
```

### 4. Grafana

```bash
bash <(curl -s https://raw.githubusercontent.com/community-scripts/ProxmoxVE/main/grafana/install.sh)
```

1. เข้า http://<GRAFANA_HOST>:3000 (admin/admin)
2. เพิ่ม Data Source > Prometheus:
   - URL: http://<PROMETHEUS_HOST>:9090
   - Access: No Auth

## Key Metrics

| Metric | Usage |
|--------|-------|
| `pve_up{id="node/..."}` | สถานะออนไลน์ |
| `pve_disk_usage_bytes / pve_disk_size_bytes` | % disk usage |
| `pve_memory_usage_bytes / pve_memory_size_bytes` | % memory usage |
| CPU / Network metrics | Load, traffic |

## Multi-Node Setup

อัปเดต config สำหรับหลาย nodes:

**pve.yml**:

```yaml
default:
  user: root@pam
  token_name: exporter
  token_value: <TOKEN_VALUE>
  verify_ssl: false
proxmox:
  hosts:
    - <NODE_1>
    - <NODE_2>
    - <NODE_3>
```

**prometheus.yml**:

```yaml
- job_name: "proxmox"
  metrics_path: /pve
  params:
    target: ['<NODE_1>', '<NODE_2>', '<NODE_3>']
  static_configs:
    - targets: ['<EXPORTER_HOST>:9221']
```

## Verification

- Prometheus targets: http://<PROMETHEUS>:9090/targets (all UP)
- Grafana dashboard: เห็น metrics จาก Proxmox
- ทดสอบ query: `pve_up` ใน Grafana Explore
