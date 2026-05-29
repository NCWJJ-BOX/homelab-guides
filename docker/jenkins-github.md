# Jenkins + GitHub Private Repo

ตั้งค่า Jenkins pipeline กับ GitHub private repo ด้วย Docker Compose

## Prerequisites

- Server (Debian/Ubuntu) หรือ VM
- GitHub Personal Access Token (PAT)

## Steps

### 1. ติดตั้ง Docker

```bash
sudo apt update
sudo apt install -y docker.io
sudo systemctl enable --now docker
sudo usermod -aG docker $USER
```

### 2. สร้าง Jenkins Stack

สร้าง `docker-compose.yml`:

```yaml
services:
  jenkins:
    image: jenkins/jenkins:lts
    container_name: jenkins
    user: root
    ports:
      - "8080:8080"
      - "50000:50000"
    volumes:
      - ./jenkins_home:/var/jenkins_home
      - /var/run/docker.sock:/var/run/docker.sock
      - /usr/bin/docker:/usr/bin/docker
    environment:
      - DOCKER_HOST=unix:///var/run/docker.sock
    restart: unless-stopped
```

```bash
docker compose up -d
```

### 3. ตั้งค่า Jenkins

1. เข้า http://<SERVER_IP>:8080
2. Unlock ด้วย password:

```bash
docker exec jenkins cat /var/jenkins_home/secrets/initialAdminPassword
```

3. ติดตั้ง Suggested plugins
4. สร้าง admin user

### 4. เพิ่ม GitHub Credentials

1. ไป Manage Jenkins > Credentials > System > Global credentials > Add Credentials
2. เลือก `Username with password`:
   - **Username**: GitHub username
   - **Password**: Personal Access Token (PAT)
   - **ID**: `github-token`

### 5. สร้าง Pipeline

ตัวอย่าง Jenkinsfile:

```groovy
pipeline {
    agent any

    stages {
        stage('Clone Repo') {
            steps {
                git branch: 'main',
                    url: 'https://github.com/<OWNER>/<REPO>.git',
                    credentialsId: 'github-token'
            }
        }

        stage('Build & Deploy') {
            steps {
                sh 'docker compose up -d --build'
            }
        }
    }
}
```

### 6. Build

1. สร้าง job แบบ Pipeline
2. ใส่ Jenkinsfile
3. กด Build Now
4. ดู Console Output

## Verification

- Jenkins UI เข้าได้
- Clone repo สำเร็จ (ดูใน console log)
- Deploy ทำงาน (docker compose up)

## Notes

- ใช้ `credentialsId` แทนใส่ token ใน URL
- ใช้ `docker compose` (v2) แทน `docker-compose` (v1)
