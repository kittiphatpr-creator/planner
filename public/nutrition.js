/* =========================================================
   nutrition.js — คำนวณเป้าหมายพลังงานและสารอาหารเฉพาะบุคคล
   ใช้ร่วมกันทั้งฝั่ง server (require) และหน้าเว็บ (window.Nutrition)

   BMR  : Mifflin-St Jeor (1990)
          ชาย  = 10w + 6.25h − 5a + 5
          หญิง = 10w + 6.25h − 5a − 161
   TDEE : BMR × ตัวคูณระดับกิจกรรม
   เป้า  : ลด −500 / คง 0 / เพิ่ม +300 kcal
          ขั้นต่ำ หญิง 1200 / ชาย 1500 kcal
   สารอาหาร: โปรตีน g/kg ตามเป้าหมาย (ไม่เกิน 35% ของพลังงาน,
            BMI ≥ 30 ใช้น้ำหนักอ้างอิงที่ BMI 25)
            ไขมัน 25% ของพลังงาน, คาร์บเป็นส่วนที่เหลือ
========================================================= */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.Nutrition = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const ACTIVITY = {
    sedentary: { factor: 1.2,   label: "นั่งทำงานเป็นหลัก",   hint: "แทบไม่ได้ออกกำลังกาย" },
    light:     { factor: 1.375, label: "ออกกำลังกายเบาๆ",    hint: "1–3 วันต่อสัปดาห์" },
    moderate:  { factor: 1.55,  label: "ออกกำลังกายปานกลาง", hint: "3–5 วันต่อสัปดาห์" },
    active:    { factor: 1.725, label: "ออกกำลังกายหนัก",    hint: "6–7 วันต่อสัปดาห์" },
    athlete:   { factor: 1.9,   label: "นักกีฬา / งานใช้แรง", hint: "ฝึกวันละ 2 ครั้ง หรืองานใช้แรงมาก" }
  };

  const GOALS = {
    lose:     { adjust: -500, proteinPerKg: 1.8, label: "ลดน้ำหนัก" },
    maintain: { adjust: 0,    proteinPerKg: 1.6, label: "คงน้ำหนัก" },
    gain:     { adjust: 300,  proteinPerKg: 2.0, label: "เพิ่มน้ำหนัก / กล้ามเนื้อ" }
  };

  const RESTRICTIONS = {
    no_pork:    "ไม่ทานหมู",
    no_beef:    "ไม่ทานเนื้อวัว",
    vegetarian: "มังสวิรัติ",
    seafood:    "แพ้อาหารทะเล",
    peanut:     "แพ้ถั่วลิสง",
    dairy:      "แพ้นมวัว"
  };

  const LIMITS = {
    age:    [15, 80],
    height: [120, 220],
    weight: [30, 250]
  };

  /** ตรวจและทำความสะอาดโปรไฟล์ คืน { ok, profile, errors } */
  function validate(input) {
    const p = input || {};
    const errors = [];
    const out = {};

    out.sex = p.sex === "female" ? "female" : p.sex === "male" ? "male" : null;
    if (!out.sex) errors.push("เลือกเพศ");

    for (const k of ["age", "height", "weight"]) {
      const v = Number(p[k]);
      const [lo, hi] = LIMITS[k];
      if (!Number.isFinite(v) || v < lo || v > hi) {
        errors.push({ age: "อายุ", height: "ส่วนสูง", weight: "น้ำหนัก" }[k] + ` ต้องอยู่ระหว่าง ${lo}–${hi}`);
      } else {
        out[k] = k === "age" ? Math.round(v) : Math.round(v * 10) / 10;
      }
    }

    out.activity = ACTIVITY[p.activity] ? p.activity : null;
    if (!out.activity) errors.push("เลือกระดับกิจกรรม");

    out.goal = GOALS[p.goal] ? p.goal : null;
    if (!out.goal) errors.push("เลือกเป้าหมาย");

    out.restrictions = Array.isArray(p.restrictions)
      ? [...new Set(p.restrictions.filter((r) => RESTRICTIONS[r]))]
      : [];
    out.notes = String(p.notes || "").replace(/[\u0000-\u001f<>]/g, " ").trim().slice(0, 120);

    return { ok: errors.length === 0, profile: out, errors };
  }

  /** คำนวณเป้าหมายจากโปรไฟล์ที่ผ่าน validate แล้ว */
  function calc(p) {
    const base = 10 * p.weight + 6.25 * p.height - 5 * p.age;
    const bmr = base + (p.sex === "male" ? 5 : -161);
    const tdee = bmr * ACTIVITY[p.activity].factor;
    const g = GOALS[p.goal];
    const floor = p.sex === "male" ? 1500 : 1200;
    const calories = Math.max(floor, Math.round((tdee + g.adjust) / 10) * 10);

    // คนที่ BMI ≥ 30 ใช้น้ำหนักอ้างอิงที่ BMI 25 คิดโปรตีน (ไม่ให้สูงเกินจริง)
    const hm0 = p.height / 100;
    const refWeight = p.weight / (hm0 * hm0) >= 30 ? 25 * hm0 * hm0 : p.weight;
    let protein = Math.round(g.proteinPerKg * refWeight);
    protein = Math.min(protein, Math.round((calories * 0.35) / 4));
    const fat = Math.round((calories * 0.25) / 9);
    const carbs = Math.max(0, Math.round((calories - protein * 4 - fat * 9) / 4));

    const hm = p.height / 100;
    const bmi = Math.round((p.weight / (hm * hm)) * 10) / 10;

    return {
      bmr: Math.round(bmr),
      tdee: Math.round(tdee),
      calories, protein, fat, carbs, bmi,
      floored: calories === floor && tdee + g.adjust < floor
    };
  }

  function bmiLabel(bmi) {
    // เกณฑ์ BMI สำหรับคนเอเชีย (WHO Western Pacific)
    if (bmi < 18.5) return "น้ำหนักน้อย";
    if (bmi < 23) return "ปกติ";
    if (bmi < 25) return "ท้วม";
    if (bmi < 30) return "อ้วนระดับ 1";
    return "อ้วนระดับ 2";
  }

  return { ACTIVITY, GOALS, RESTRICTIONS, LIMITS, validate, calc, bmiLabel };
});
