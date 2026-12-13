/* =========================================================
   tools/db-check.js — เช็กว่าต่อ Supabase ได้และตารางพร้อม
   ใช้: npm run db:check
========================================================= */
require("dotenv").config({ path: require("path").join(__dirname, "..", ".env") });
const { createStore } = require("../store.js");

(async () => {
  const store = createStore();
  if (store.kind !== "supabase") {
    console.log("✗ ยังไม่ได้ใส่ SUPABASE_URL และ SUPABASE_SECRET_KEY ใน .env (ตอนนี้ใช้ไฟล์ในเครื่อง)");
    process.exit(1);
  }
  try {
    await store.init();
    console.log("✓ เชื่อมต่อ Supabase ได้ และมีตาราง users แล้ว");
    const foods = await store.searchFoods("กะเพรา", 3);
    if (!foods.length) console.log("! ยังไม่มีข้อมูลอาหาร → รัน supabase/seed_foods.sql ใน SQL Editor");
    else console.log("✓ ค้นหา 'กะเพรา' เจอ:", foods.map((f) => `${f.name} ${f.kcal} kcal`).join(", "));
    console.log("พร้อมใช้งาน");
  } catch (e) {
    console.log("✗", e.message);
    if (/relation|does not exist|schema cache/i.test(e.message)) console.log("  → ยังไม่ได้รัน supabase/schema.sql ใน SQL Editor");
    if (/Invalid API key|JWT|apikey/i.test(e.message)) console.log("  → SUPABASE_SECRET_KEY ไม่ถูกต้อง (ต้องเป็น secret / service_role ไม่ใช่ publishable / anon)");
    process.exit(1);
  }
})();
