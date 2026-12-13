/* =========================================================
   stats.js — คำนวณสรุปรายสัปดาห์ / รายเดือน จากบันทึกรายวัน
   ฟังก์ชันล้วน (ไม่ต่อฐานข้อมูล) จึงทดสอบแยกได้ง่าย
   วันที่ทั้งหมดเป็นสตริง YYYY-MM-DD ตามเวลาเครื่องผู้ใช้
========================================================= */
const MEALS = ["breakfast", "lunch", "dinner", "snack"];

/* ---------- วันที่ ---------- */
const toUTC = (s) => new Date(s + "T00:00:00Z");
const iso = (d) => d.toISOString().slice(0, 10);
const addDays = (s, n) => { const d = toUTC(s); d.setUTCDate(d.getUTCDate() + n); return iso(d); };

/** ช่วงวันที่ของ "สัปดาห์" (จันทร์–อาทิตย์) หรือ "เดือน" ที่มีวัน date อยู่ */
function periodRange(kind, date) {
  const d = toUTC(date);
  if (kind === "month") {
    const from = iso(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)));
    const to = iso(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)));
    return { from, to };
  }
  const dow = (d.getUTCDay() + 6) % 7;              // จันทร์ = 0
  const from = addDays(date, -dow);
  return { from, to: addDays(from, 6) };
}

/** ช่วงก่อนหน้า (ไว้เทียบ) */
function previousRange(kind, from) {
  return periodRange(kind, addDays(from, -1));
}

function datesBetween(from, to) {
  const out = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

/* ---------- น้ำหนัก: label ในแอปเป็น "วัน/เดือน/ปี" ปีอาจเป็น พ.ศ. ---------- */
function parseWeightDate(label) {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(String(label || "").trim());
  if (!m) return null;
  let [, d, mo, y] = m.map(Number);
  if (y > 2400) y -= 543;
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

const r1 = (n) => Math.round(n * 10) / 10;
const sum = (arr, f) => arr.reduce((s, x) => s + (Number(f(x)) || 0), 0);

/**
 * @param days    { "YYYY-MM-DD": { meals:{...}, water } } ของช่วงนี้ (และอาจมีวันอื่นปนได้)
 * @param weights [{date:"12/12/2569", weight}]
 * @param goals   { calories, carbs, protein, fat }
 * @param range   { from, to }
 * @param prevDays บันทึกของช่วงก่อนหน้า (ไว้เทียบค่าเฉลี่ย)
 * @param prevRange { from, to }
 * @param today   YYYY-MM-DD วันนี้ (วันหลังจากนี้ไม่นับเป็น "ยังไม่บันทึก")
 */
function computeSummary({ kind, days, weights = [], goals = {}, range, prevDays = {}, prevRange, today }) {
  const goal = {
    calories: Number(goals.calories) || 2000,
    carbs: Number(goals.carbs) || 0,
    protein: Number(goals.protein) || 0,
    fat: Number(goals.fat) || 0
  };
  const dates = datesBetween(range.from, range.to);
  const elapsed = dates.filter((d) => !today || d <= today);

  const daily = dates.map((date) => {
    const day = days[date] || {};
    const items = MEALS.flatMap((m) => ((day.meals || {})[m] || []).map((it) => ({ ...it, meal: m })));
    return {
      date,
      items,
      kcal: Math.round(sum(items, (i) => i.calories)),
      carbs: sum(items, (i) => i.carbs),
      protein: sum(items, (i) => i.protein),
      fat: sum(items, (i) => i.fat),
      water: Number(day.water) || 0
    };
  });
  const logged = daily.filter((d) => d.items.length);
  const n = logged.length;
  const avg = (f) => (n ? sum(logged, f) / n : 0);

  const inTarget = logged.filter((d) => Math.abs(d.kcal - goal.calories) <= goal.calories * 0.1).length;
  const over = logged.filter((d) => d.kcal > goal.calories * 1.1).length;

  // เมนูที่กินบ่อย (นับตามชื่อ)
  const foodMap = new Map();
  for (const d of logged) for (const it of d.items) {
    const name = String(it.food_name || "").trim();
    if (!name) continue;
    const f = foodMap.get(name) || { name, count: 0, kcal: 0 };
    f.count++; f.kcal += Number(it.calories) || 0;
    foodMap.set(name, f);
  }
  const topFoods = [...foodMap.values()]
    .sort((a, b) => b.count - a.count || b.kcal - a.kcal)
    .slice(0, 5)
    .map((f) => ({ name: f.name, count: f.count, avgKcal: Math.round(f.kcal / f.count) }));

  // สัดส่วนแคลอรีแต่ละมื้อ
  const totalKcal = sum(logged, (d) => d.kcal);
  const mealShare = {};
  for (const m of MEALS) {
    const k = sum(logged, (d) => sum(d.items.filter((i) => i.meal === m), (i) => i.calories));
    mealShare[m] = totalKcal ? Math.round((100 * k) / totalKcal) : 0;
  }

  // ที่มาของรายการ
  const sources = { manual: 0, "ai-scan": 0, "ai-plan": 0 };
  for (const d of logged) for (const it of d.items) sources[it.source in sources ? it.source : "manual"]++;

  // น้ำ: เฉลี่ยเฉพาะวันที่มีบันทึกน้ำ
  const waterDays = daily.filter((d) => d.water > 0);
  const avgWater = waterDays.length ? Math.round(sum(waterDays, (d) => d.water) / waterDays.length) : 0;

  // น้ำหนักในช่วงนี้ (ตามลำดับที่บันทึก)
  const ws = weights
    .map((w) => ({ date: parseWeightDate(w.date), kg: Number(w.weight) }))
    .filter((w) => w.date && w.date >= range.from && w.date <= range.to && w.kg > 0);
  const weight = ws.length
    ? { start: ws[0].kg, end: ws[ws.length - 1].kg, change: r1(ws[ws.length - 1].kg - ws[0].kg), entries: ws.length }
    : null;

  // เทียบช่วงก่อนหน้า
  let previous = null;
  if (prevRange) {
    const prevLogged = datesBetween(prevRange.from, prevRange.to)
      .map((d) => prevDays[d])
      .filter((d) => d && MEALS.some((m) => ((d.meals || {})[m] || []).length));
    if (prevLogged.length) {
      const k = prevLogged.map((d) => sum(MEALS.flatMap((m) => d.meals[m] || []), (i) => i.calories));
      previous = { ...prevRange, daysLogged: prevLogged.length, avgKcal: Math.round(sum(k, (x) => x) / k.length) };
    }
  }

  return {
    kind, from: range.from, to: range.to,
    daysInPeriod: dates.length,
    daysElapsed: elapsed.length,
    daysLogged: n,
    daysInTarget: inTarget,
    daysOver: over,
    goal,
    avg: {
      calories: Math.round(avg((d) => d.kcal)),
      carbs: Math.round(avg((d) => d.carbs)),
      protein: Math.round(avg((d) => d.protein)),
      fat: Math.round(avg((d) => d.fat))
    },
    avgWater,
    weight,
    topFoods,
    mealShare,
    sources,
    daily: daily.map(({ date, kcal, water, items }) => ({ date, kcal, water, logged: items.length > 0 })),
    previous
  };
}

module.exports = { periodRange, previousRange, computeSummary, parseWeightDate, addDays };
