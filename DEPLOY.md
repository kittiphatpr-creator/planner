# วิธีขึ้นเว็บจริง (MongoDB Atlas + Render)

ใช้เวลาประมาณ 30 นาที ทั้งสองบริการมีแพ็กเกจฟรี
หน้าจอของแต่ละเว็บอาจเปลี่ยนชื่อปุ่มเล็กน้อย ให้ดูความหมายเป็นหลัก

## 1. MongoDB Atlas — ฐานข้อมูลผู้ใช้

1. สมัครที่ mongodb.com/atlas แล้วสร้าง cluster แบบ **Free (M0)** เลือก region ใกล้ไทย เช่น Singapore
2. **Database Access** → Add New Database User → ตั้ง username/password (จดไว้ อย่าใช้รหัสเดียวกับที่อื่น)
3. **Network Access** → Add IP Address → **Allow access from anywhere** (`0.0.0.0/0`)
   เพราะ Render เปลี่ยน IP ได้ตลอด
4. **Connect** → Drivers → คัดลอก connection string หน้าตาแบบนี้
   `mongodb+srv://USER:<password>@cluster0.xxxxx.mongodb.net/?retryWrites=true&w=majority`
   แล้วแทน `<password>` ด้วยรหัสจริง

ทดสอบในเครื่องก่อน: ใส่บรรทัด `MONGODB_URI=...` ใน `.env` แล้วเปิด `start.bat`
หน้าต่างดำต้องขึ้น `data: mongodb` ถ้าขึ้น "เชื่อมต่อฐานข้อมูลไม่ได้" ให้ตรวจข้อ 2–4

> ผู้ใช้ใน `users.json` เดิมจะไม่ย้ายไปเอง ต้องสมัครใหม่บนเว็บจริง

## 2. Render — เซิร์ฟเวอร์

1. สมัครที่ render.com ด้วยบัญชี GitHub
2. New → **Blueprint** → เลือก repo `planner`
   Render จะอ่าน `render.yaml` แล้วสร้าง service จาก branch `dev` ให้
   (หรือ New → Web Service ก็ได้: Build `npm ci`, Start `npm start`)
3. ใส่ Environment Variables
   - `OPENROUTER_API_KEY` = คีย์ OpenRouter
   - `MONGODB_URI` = connection string จากข้อ 1
4. กด Deploy รอ 2–5 นาที จะได้ลิงก์ `https://ai-meal-planner-xxxx.onrender.com`
5. เปิด `ลิงก์/healthz` ต้องเห็น `{"ok":true,"data":"mongodb"}`

## สิ่งที่ควรรู้

- **แพ็กเกจฟรีของ Render หลับเมื่อไม่มีคนใช้ 15 นาที** เปิดครั้งแรกจะช้า 30–60 วินาที
  วันนำเสนอให้เปิดลิงก์ทิ้งไว้ก่อนขึ้นพูด 5 นาที
- ทุกครั้งที่ `git push` ขึ้น branch `dev` Render จะ deploy ใหม่ให้เอง
- กล้องในมือถือใช้ได้เฉพาะเว็บที่เป็น `https://` ซึ่ง Render ให้มาแล้ว
- บันทึกอาหาร น้ำ น้ำหนัก ยังเก็บในเบราว์เซอร์ของแต่ละเครื่อง (โปรไฟล์และเป้าหมายอยู่ในฐานข้อมูล)

## Google login (ปุ่ม "เข้าสู่ระบบด้วย Google")

1. ไปที่ https://console.cloud.google.com → สร้างโปรเจกต์ใหม่ (ชื่ออะไรก็ได้)
2. เมนู **APIs & Services → OAuth consent screen** → เลือก **External** → ใส่ชื่อแอปและอีเมล → บันทึก
   - ระหว่างทดสอบ ให้เพิ่มอีเมลที่จะใช้ทดสอบในหัวข้อ **Test users**
3. เมนู **Credentials → Create credentials → OAuth client ID** → ชนิด **Web application**
   - **Authorized redirect URIs** ใส่
     - `http://localhost:3000/auth/google/callback` (ใช้ในเครื่อง)
     - `https://ชื่อเว็บของคุณ.onrender.com/auth/google/callback` (ตอน deploy)
4. ได้ **Client ID** และ **Client secret** → ใส่ในไฟล์ `.env` ของตัวเอง (ห้าม commit)
   ```
   GOOGLE_CLIENT_ID=...
   GOOGLE_CLIENT_SECRET=...
   ```
   บน Render ใส่ 2 ค่านี้ใน Environment ด้วย
5. ปิดแล้วเปิด `start.bat` ใหม่ → กดปุ่ม Google ในหน้า login

ถ้ายังไม่ได้ตั้งค่า กดปุ่มแล้วจะมีข้อความบอกว่ายังไม่ได้ใส่ค่าใน `.env`
