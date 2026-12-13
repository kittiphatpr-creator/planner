# วิธีขึ้นเว็บจริง (Supabase + Vercel)

ใช้เวลาประมาณ 20 นาที ทั้งสองบริการมีแพ็กเกจฟรี
หน้าจอของแต่ละเว็บอาจเปลี่ยนชื่อปุ่มเล็กน้อย ให้ดูความหมายเป็นหลัก

## 0. ก่อนเริ่ม

- ทำ `SUPABASE.md` ให้เสร็จ (`npm run db:check` ต้องผ่าน) เพราะบน Vercel เก็บไฟล์ `users.json` ไม่ได้
- push โค้ดล่าสุดขึ้น GitHub (branch `dev`) ให้รูปใน `public/img/` ขึ้นไปด้วย

## 1. สร้างโปรเจกต์บน Vercel

1. เข้า vercel.com → Sign up / Log in ด้วย GitHub
2. **Add New… → Project** → เลือก repo `planner` → **Import**
3. หน้าตั้งค่า:
   - Framework Preset: ปล่อยตามที่ Vercel เลือก (Express / Other) ไม่ต้องใส่ Build Command เอง
   - Root Directory: `./`
   - ถ้าอยาก deploy จาก branch `dev`: หลังสร้างเสร็จไปที่ Settings → Git → Production Branch → `dev`
4. เปิด **Environment Variables** ใส่ทีละตัว (คัดลอกค่าจาก `.env` ของตัวเอง)
   - `OPENROUTER_API_KEY`
   - `SUPABASE_URL`
   - `SUPABASE_SECRET_KEY`
   - `GOOGLE_CLIENT_ID` และ `GOOGLE_CLIENT_SECRET` (ถ้าใช้ Google login)
   - ไม่บังคับ: `AI_MODEL`
5. กด **Deploy** รอ 1–2 นาที จะได้ลิงก์ เช่น `https://planner-xxxx.vercel.app`
6. เปิด `ลิงก์/healthz` ต้องเห็น `{"ok":true,"data":"supabase"}`

## 2. ให้ Google login ใช้ได้บนเว็บจริง

Google Cloud Console → Clients → client ของแอปนี้ → **Authorized redirect URIs** → Add URI

```
https://ชื่อโดเมนของคุณ.vercel.app/auth/google/callback
```

ใช้โดเมนหลัก (Production) จากหน้า Project ของ Vercel ไม่ใช่ลิงก์ preview ที่มีรหัสสุ่มยาวๆ
กด Save แล้วรอ 1–5 นาทีให้ Google อัปเดต

## 3. ติดตั้งเป็นแอปบนมือถือ

เปิดลิงก์เว็บจริงในมือถือ → login → หน้า **บัญชี** → **ติดตั้งแอปบนหน้าจอ**
- Android (Chrome): กดติดตั้งได้ทันที
- iPhone: เปิดด้วย Safari แล้วทำตามที่แอปบอก (แชร์ → เพิ่มไปยังหน้าจอโฮม)

## สิ่งที่ควรรู้

- ทุกครั้งที่ `git push` ขึ้น branch ที่ตั้งเป็น Production Vercel จะ deploy ใหม่ให้เอง
  branch อื่นจะได้ลิงก์ preview แยก (ใช้ทดสอบได้ แต่ Google login จะใช้ไม่ได้บนลิงก์ preview)
- แก้ Environment Variables แล้วต้องกด **Redeploy** ค่าใหม่ถึงจะมีผล
- ดู error ของเซิร์ฟเวอร์ได้ที่ Project → **Logs**
- Supabase แบบฟรีพักโปรเจกต์ที่ไม่มีการใช้งานราว 1 สัปดาห์ ก่อนวันนำเสนอเข้าไปเช็กว่ายัง Active
- กล้องในมือถือและการติดตั้งแอปใช้ได้เฉพาะเว็บ `https://` ซึ่ง Vercel ให้มาแล้ว
