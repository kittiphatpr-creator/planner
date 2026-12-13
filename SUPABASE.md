# ตั้งค่าฐานข้อมูล Supabase

ทำครั้งเดียว ประมาณ 10 นาที

## 1. ใส่ค่าเชื่อมต่อใน `.env`

```
SUPABASE_URL=https://xxxxxxxx.supabase.co
SUPABASE_SECRET_KEY=sb_secret_xxxxxxxx
```

- **URL**: หน้าแรกของโปรเจกต์ (ใต้ชื่อโปรเจกต์) หรือ Project Settings → Data API
- **Secret key**: Project Settings → API Keys → Secret keys
  (โปรเจกต์แบบเก่า: แท็บ Legacy API Keys → `service_role`)
- ห้ามใช้ Publishable / anon key และห้ามส่ง secret key ให้ใครหรือ commit ขึ้น git

## 2. สร้างตาราง

> **อัปเดตโค้ดแล้วมีตารางใหม่?** รัน `schema.sql` ซ้ำได้เลย ตารางเดิมและข้อมูลเดิมไม่หาย

Supabase → **SQL Editor** → New query → เปิดไฟล์ `supabase/schema.sql` คัดลอกทั้งหมดมาวาง → **Run**

ต้องขึ้น `Success. No rows returned` รันซ้ำได้ไม่ทำให้ข้อมูลหาย

## 3. ใส่ข้อมูลอาหารตั้งต้น

New query อีกอัน → วางทั้งไฟล์ `supabase/seed_foods.sql` → **Run**
จะได้ 92 เมนูในตาราง `foods` (ดูได้ที่ Table Editor)

> ตัวเลขทุกเมนูเป็น **ค่าประมาณ** (`verified = false`) ควรตรวจกับฐานข้อมูลคุณค่าทางโภชนาการ
> ของสถาบันโภชนาการ มหาวิทยาลัยมหิดล แล้วแก้ใน Table Editor และติ๊ก `verified` เป็น true
> แก้รายการทั้งชุดได้ที่ `supabase/foods.csv` แล้วสร้าง seed ใหม่ (บอก Claude ได้)

## 4. เช็กว่าต่อได้

เปิด Command Prompt ในโฟลเดอร์ `plan` แล้วพิมพ์

```
npm install
npm run db:check
```

ต้องเห็น `✓ เชื่อมต่อ Supabase ได้` และ `✓ ค้นหา 'กะเพรา' เจอ: ...`

## 5. ย้ายบัญชีเดิม (ไม่บังคับ)

ถ้าอยากเก็บบัญชีที่สมัครไว้ใน `users.json`:

```
npm run db:import-users
```

แล้วปิด-เปิด `start.bat` ใหม่ หน้าต่างดำต้องขึ้น `data: supabase`
ทุกคนต้อง login ใหม่หนึ่งครั้ง บันทึกอาหารเดิมในเบราว์เซอร์จะถูกย้ายขึ้นฐานข้อมูลเองตอน login

## ตารางที่มี

| ตาราง | เก็บอะไร |
|---|---|
| `users` | บัญชี (รหัสผ่านเป็น hash) โปรไฟล์ เป้าหมาย |
| `foods` | คลังอาหาร: ชื่อ ชื่ออื่น หน่วยเสิร์ฟ แคลอรี คาร์บ โปรตีน ไขมัน แหล่งที่มา |
| `food_logs` | บันทึกการกินทีละรายการ มาจากไหน (กรอกเอง/สแกน/แผนมื้อ) และค่าที่ AI ประเมินตอนแรก |
| `water_logs` | น้ำต่อวัน |
| `weight_logs` | ประวัติน้ำหนัก |
| `summaries` | คำสรุปรายสัปดาห์/เดือนจาก AI (เก็บไว้ไม่ให้เสียเครดิตซ้ำ) |
| `ai_scan_accuracy` (view) | เทียบค่าที่ AI ประเมินกับค่าที่ผู้ใช้บันทึกจริง ใช้ทำบท "ผลการทดลอง" |

ดูความแม่นยำของ AI จากการใช้งานจริง (SQL Editor):

```sql
select count(*) as scans,
       round(avg(abs(error_pct)), 1) as mean_abs_error_pct,
       round(100.0 * avg(edited::int), 1) as edited_pct
from ai_scan_accuracy;
```

## ความปลอดภัย

ทุกตารางเปิด Row Level Security และไม่มี policy ให้ key สาธารณะ
มีแต่เซิร์ฟเวอร์ (secret key) ที่อ่านเขียนได้ หน้าเว็บคุยกับเซิร์ฟเวอร์ของเราเท่านั้น ไม่ได้ต่อ Supabase ตรง
