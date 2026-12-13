/* =========================================================
   tools/import-users.js — ย้ายบัญชีจาก users.json ขึ้น Supabase (ครั้งเดียว)
   ใช้: npm run db:import-users
   บัญชีที่มีชื่อซ้ำใน Supabase อยู่แล้วจะข้ามไป ไม่เขียนทับ
========================================================= */
const path = require("path");
const fs = require("fs");
require("dotenv").config({ path: path.join(__dirname, "..", ".env") });
const { createStore } = require("../store.js");

(async () => {
  const file = path.join(__dirname, "..", "users.json");
  if (!fs.existsSync(file)) return console.log("ไม่พบ users.json ไม่มีอะไรต้องย้าย");
  const store = createStore();
  if (store.kind !== "supabase") return console.log("✗ ใส่ SUPABASE_URL และ SUPABASE_SECRET_KEY ใน .env ก่อน");
  await store.init();
  const users = JSON.parse(fs.readFileSync(file));
  let added = 0, skipped = 0;
  for (const u of users) {
    if (!u.username || (!u.passwordHash && !u.googleSub)) { skipped++; continue; }   // ข้ามบัญชีเก่าที่ยังไม่ได้แปลงรหัส
    if (await store.findByUsername(u.username)) { skipped++; continue; }
    await store.insert({ ...u, sessions: [] });   // ไม่ย้าย session: ทุกคน login ใหม่ครั้งเดียว
    added++;
  }
  console.log(`ย้ายแล้ว ${added} บัญชี, ข้าม ${skipped} บัญชี`);
})().catch((e) => { console.log("✗", e.message); process.exit(1); });
