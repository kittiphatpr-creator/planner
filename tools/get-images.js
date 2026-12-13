/* =========================================================
   tools/get-images.js — โหลดรูปอาหารฟรีจาก Unsplash มาเก็บไว้ที่ public/img/
   ใช้ครั้งเดียว: node tools/get-images.js   (start.bat และ Vercel เรียกให้อัตโนมัติ)
   รูปทั้งหมดใช้ได้ฟรีตาม Unsplash License (https://unsplash.com/license)
========================================================= */
const fs = require("fs");
const path = require("path");

// ชื่อไฟล์ → id รูปบน unsplash.com/photos/<id>
const IMAGES = {
  "login.jpg":     "VW0bzb90oMA", // โต๊ะอาหารไทยหลายจาน
  "dashboard.jpg": "Ec3-1H0k3qY", // สำรับอาหารไทย
  "plan.jpg":      "4MklPVriIc0", // ผัดไทยในชาม
  "breakfast.jpg": "ht1UiIuO8E8", // ข้าวโอ๊ตกับเบอร์รี
  "lunch.jpg":     "NT5oqzp-050", // ข้าวผัดกะเพราไข่ดาว
  "dinner.jpg":    "Ga3ziG9jCno", // ต้มยำ
  "snack.jpg":     "ErG9KJUoSME"  // ผลไม้กับซีเรียล
};

const dir = path.join(__dirname, "..", "public", "img");
fs.mkdirSync(dir, { recursive: true });

// รุ่นก่อนเก็บรูปไว้ที่ img/ (นอก public) → ย้ายมาให้ ไม่ต้องโหลดใหม่
const oldDir = path.join(__dirname, "..", "img");
for (const file of fs.existsSync(oldDir) ? fs.readdirSync(oldDir) : []) {
  const to = path.join(dir, file);
  if (!fs.existsSync(to)) fs.copyFileSync(path.join(oldDir, file), to);
}

(async () => {
  let ok = 0;
  for (const [file, id] of Object.entries(IMAGES)) {
    const out = path.join(dir, file);
    if (fs.existsSync(out) && fs.statSync(out).size > 10000) { ok++; continue; }
    try {
      // ขอขนาดกว้าง 1200px ให้ไฟล์ไม่ใหญ่เกิน
      const res = await fetch(`https://unsplash.com/photos/${id}/download?force=true&w=1200`, { redirect: "follow" });
      if (!res.ok) throw new Error("HTTP " + res.status);
      fs.writeFileSync(out, Buffer.from(await res.arrayBuffer()));
      console.log("  ✓", file);
      ok++;
    } catch (e) {
      console.log("  ✗", file, "-", e.message);
    }
  }
  console.log(`รูปพร้อม ${ok}/${Object.keys(IMAGES).length} (รูปที่โหลดไม่ได้จะแสดงเป็นพื้นสีแทน)`);
})();
