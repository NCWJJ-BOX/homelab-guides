# OpenClaw Codex Dashboard stack

สิ่งนี้คือ repo สาหรับเก็บไฟล์ที่ใช้รัน OpenClaw gateway และหน้า OpenClaw Codex Dashboard (หลายโปรไฟล์ OAuth ของ OpenAI) บนเครื่อง Linux

ของที่เก็บใน repo นี้

1) โค้ดหน้าเว็บ Dashboard
   - โฟลเดอร์ dashboard
   - เป็น Node.js (Express) ฟังที่พอร์ต 18888

2) systemd units
   - systemd-user ใช้กับ systemd user (แบบที่ใช้อยู่บนเครื่อง)
   - systemd-system เป็นตัวอย่างแบบ system-wide (แนะนา ถ้าอยากให้บูตแล้วติดชัวร์)

3) caddy reverse proxy
   - โฟลเดอร์ caddy
   - ใช้ Caddy ฟังพอร์ต 80 และ 443 และ reverse proxy ไปที่ OpenClaw gateway
   - ใช้ tls internal (เหมาะกับ LAN)

สถาปัตยกรรมพอร์ต (ตัวอย่าง)

- OpenClaw gateway: 18789
- OpenClaw Codex Dashboard: 18888
- Caddy: 80 และ 443 -> reverse proxy ไปที่ 18789 (และสามารถเพิ่ม path ไป 18888 ได้)

ข้อควรระวังเรื่องความลับ

- ห้ามเอาโฟลเดอร์ .openclaw ขึ้น git
  - ด้านในจะมี auth profiles, tokens, device auth, sqlite memory
- ถ้าต้องการตั้งรหัสเข้า dashboard แยกจาก gateway ให้ใช้ตัวแปรแวดล้อม DASH_PASSWORD

ติดตั้งและรัน (แนวทาง)

1) ติดตั้ง Node.js และ openclaw

- ใช้ Node.js เวอร์ชันใหม่พอสมควร (แนะนา 20+)
- ติดตั้ง openclaw แบบ global

  npm i -g openclaw

2) ติดตั้ง dependencies ของ dashboard

  cd dashboard
  npm ci

3) ตั้งค่า systemd

ทางเลือก A: systemd user (ตามที่ใช้อยู่)

- คัดลอกไฟล์จาก systemd-user ไปที่
  - /home/USER/.config/systemd/user/

- เปิด linger เพื่อให้ user services รันได้แม้ไม่มี session login

  sudo loginctl enable-linger USER

- enable และ start

  sudo -iu USER systemctl --user daemon-reload
  sudo -iu USER systemctl --user enable --now openclaw-gateway.service
  sudo -iu USER systemctl --user enable --now openclaw-codex-dashboard.service

ทางเลือก B: systemd system-wide (แนะนา)

- คัดลอกไฟล์จาก systemd-system ไปที่
  - /etc/systemd/system/

- แก้ User= ให้เป็นผู้ใช้ที่รันจริง
- แล้วสั่ง

  sudo systemctl daemon-reload
  sudo systemctl enable --now openclaw-gateway.service
  sudo systemctl enable --now openclaw-codex-dashboard.service

4) ตั้งค่า Caddy

- ติดตั้ง caddy และใส่ Caddyfile (ดูในโฟลเดอร์ caddy)
- ถ้าต้องการให้เข้า dashboard ผ่าน 443 ด้วย สามารถเพิ่ม handle_path /dashboard ไปที่ 127.0.0.1:18888

การใช้งาน dashboard แบบหลายบัญชี

- หน้า dashboard จะอ่านและแก้ไฟล์ auth profiles ของ OpenClaw ที่อยู่ใต้
  - ~/.openclaw/agents/<agent>/agent/auth-profiles.json
- คุณสามารถเพิ่มหลายโปรไฟล์ (หลายอีเมล) และสลับโปรไฟล์ active ได้จากหน้าเว็บ

การตั้งรหัสผ่าน

- ถ้าไม่ได้ตั้ง DASH_PASSWORD ระบบจะพยายามใช้รหัสของ gateway จาก ~/.openclaw/openclaw.json
- แนะนาให้ตั้ง DASH_PASSWORD แยก
  - เพิ่ม Environment=DASH_PASSWORD=CHANGE_ME ใน unit ของ dashboard
