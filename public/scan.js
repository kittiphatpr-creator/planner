/* =========================================================
   scan.js — วิเคราะห์อาหารจากรูป แล้วให้ผู้ใช้ตรวจ/แก้ก่อนบันทึก
   โหลดหลัง script.js
========================================================= */
(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const FIELDS = ["calories", "carbs", "protein", "fat"];
  let base = null;      // ค่าที่ AI ประเมินสำหรับ 1 ส่วน
  let lastImage = null;
  let editing = null;   // { date, meal, i, item } ตอนแก้รายการเดิมจากไดอารี่
  let aiOriginal = null; // ค่าที่ AI ตอบมาครั้งแรก เก็บไว้วัดความแม่นยำ (ไม่เปลี่ยนตามที่ผู้ใช้แก้)
  let foodId = null;     // id เมนูในคลังอาหาร ถ้าผู้ใช้เลือกใช้ค่าจากฐานข้อมูล

  /** กล่อง "เจอในฐานข้อมูล" ใต้รูป */
  function showMatch(m) {
    const box = $("scanMatch");
    if (!box) return;
    if (!m) { box.hidden = true; return; }
    box.hidden = false;
    box.querySelector(".sm-name").textContent = m.name;
    box.querySelector(".sm-meta").textContent =
      `${Math.round(m.calories)} kcal ต่อ ${m.serving}` + (m.verified ? "" : " · ค่าประมาณ");
    box.querySelector("button").onclick = () => useFoodFromDB({ ...m });
  }

  /** ใช้ค่าจากคลังอาหารแทนค่าที่ AI ประเมิน (เรียกจากกล่องแนะนำหรือช่องค้นหา) */
  window.useFoodFromDB = function (f) {
    base = { calories: f.calories, carbs: f.carbs, protein: f.protein, fat: f.fat };
    foodId = f.id || null;
    $("scanName").value = f.name;
    const cur = Number((document.querySelector("#scanPortion input:checked") || {}).value) || 1;
    setPortion(cur);
    showMatch(null);
    if (window.showToast) showToast(`ใช้ค่าของ "${f.name}" จากฐานข้อมูล`, "check");
  };

  function setEditing(on) {
    $("scanPage").classList.toggle("editing", on);
    $("scanTitle").textContent = on ? "แก้ไขอาหาร" : "ผลวิเคราะห์อาหาร";
    $("scanSubmit").lastChild.textContent = on ? "บันทึกการแก้ไข" : "บันทึกลงไดอารี่";
  }

  function mealByTime() {
    const h = new Date().getHours();
    return h < 10 ? "breakfast" : h < 15 ? "lunch" : h < 21 ? "dinner" : "snack";
  }

  function setState(state, message) {
    $("scanPage").dataset.state = state;          // loading | ready | error
    if (message) $("scanError").textContent = message;
  }

  function setPortion(mult) {
    document.querySelectorAll('#scanPortion input').forEach((i) => { i.checked = Number(i.value) === mult; });
    if (!base) return;
    for (const f of FIELDS) $("scan_" + f).value = Math.round(base[f] * mult);
  }

  async function toDataURL(image) {
    if (!image.startsWith("blob:")) return image;
    const blob = await (await fetch(image)).blob();
    URL.revokeObjectURL(image);
    return await new Promise((ok) => {
      const r = new FileReader();
      r.onload = () => ok(r.result);
      r.readAsDataURL(blob);
    });
  }

  window.analyzeFood = async function (image) {
    $("quickMenu").style.display = "none";
    base = null;
    editing = null;
    aiOriginal = null;
    foodId = null;
    showMatch(null);
    setEditing(false);
    setState("loading");
    $("scanImg").src = image;
    $("scanPage").style.display = "flex";
    document.querySelector(`#scanMeal input[value="${mealByTime()}"]`).checked = true;

    try {
      lastImage = await toDataURL(image);
      $("scanImg").src = lastImage;

      const res = await authFetch("api/food-ai", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ image: lastImage })
      });
      const data = await res.json();

      if (!res.ok || data.error) throw new Error(data.error || "วิเคราะห์ไม่สำเร็จ");
      const kcal = Number(data.calories) || 0;
      if (!kcal) throw new Error("AI ไม่แน่ใจว่าในรูปคืออาหารอะไร ลองถ่ายใหม่ให้เห็นอาหารชัดขึ้น หรือกรอกเอง");

      base = {
        calories: kcal,
        carbs: Number(data.carbs) || 0,
        protein: Number(data.protein) || 0,
        fat: Number(data.fat) || 0
      };
      $("scanName").value = String(data.food_name || "อาหาร").slice(0, 60);
      aiOriginal = { food_name: $("scanName").value, ...base };
      setPortion(1);
      showMatch(data.match || null);
      setState("ready");
    } catch (e) {
      if (e.message === "unauthorized") { closeScan(); return; }
      setState("error", e.message === "Failed to fetch" ? "เชื่อมต่อ server ไม่ได้" : e.message);
    }
  };

  window.closeScan = function () {
    $("scanPage").style.display = "none";
    base = null;
    editing = null;
    setEditing(false);
  };

  /** เปิดฟอร์มเดียวกันเพื่อแก้รายการที่บันทึกไว้แล้ว */
  window.editFoodItem = function (date, meal, i) {
    const item = (getFoodData(date)[meal] || [])[i];
    if (!item) return;
    editing = { date, meal, i, item };
    setEditing(true);
    base = null;
    aiOriginal = null;
    foodId = null;
    showMatch(null);
    $("scanName").value = item.food_name || item.name || "";
    for (const f of FIELDS) $("scan_" + f).value = Math.round(Number(item[f]) || 0);
    document.querySelector(`#scanMeal input[value="${meal}"]`).checked = true;
    setState("ready");
    $("scanPage").style.display = "flex";
  };

  window.retryScan = function () {
    if (lastImage) analyzeFood(lastImage);
  };

  /** กรอกเอง: ถ้า AI ล้มเหลว ให้เปิดฟอร์มแก้ได้เลยโดยเริ่มจากค่าว่าง */
  window.manualScan = function () {
    base = { calories: 0, carbs: 0, protein: 0, fat: 0 };
    aiOriginal = null;
    foodId = null;
    showMatch(null);
    $("scanName").value = "";
    setPortion(1);
    setState("ready");
    $("scanName").focus();
  };

  window.saveScan = function () {
    const name = $("scanName").value.trim();
    const v = {};
    for (const f of FIELDS) v[f] = Math.max(0, Math.round(Number($("scan_" + f).value) || 0));
    if (!name) { $("scanName").focus(); if (window.showToast) showToast("ใส่ชื่ออาหารก่อน", "utensils"); return; }
    if (!v.calories) { $("scan_calories").focus(); if (window.showToast) showToast("ใส่แคลอรีก่อน", "flame"); return; }

    const meal = (document.querySelector("#scanMeal input:checked") || {}).value || mealByTime();
    const portion = Number((document.querySelector("#scanPortion input:checked") || {}).value) || 1;
    const date = editing ? editing.date : getLocalDate();
    const meals = getFoodData(date);

    if (editing) {
      // แก้รายการเดิม: เก็บข้อมูลอื่นไว้ (ที่มา, ค่าเดิมของ AI) แล้วย้ายมื้อถ้าเปลี่ยน
      const updated = { ...editing.item, food_name: name, ...v };
      if (foodId) updated.food_id = foodId;
      meals[editing.meal].splice(editing.i, 1);
      if (meal === editing.meal) meals[meal].splice(editing.i, 0, updated);
      else meals[meal].push(updated);
    } else {
      const item = {
        food_name: name, amount: portion, unit: "ส่วน",
        source: aiOriginal ? "ai-scan" : "manual",
        ai: aiOriginal ? { ...aiOriginal } : null,          // ค่าเดิมของ AI ไว้เทียบความแม่นยำ
        ...v
      };
      if (foodId) item.food_id = foodId;
      meals[meal].push(item);
    }
    localStorage.setItem("meals_" + date, JSON.stringify(meals));
    const wasEditing = !!editing;

    if (!wasEditing) { recordFood(); updateStreakUI(); }
    if (selectedDate === date) updateFoodSummary();
    closeScan();
    const label = { breakfast: "อาหารเช้า", lunch: "อาหารกลางวัน", dinner: "อาหารเย็น", snack: "อาหารว่าง" }[meal];
    if (window.showToast) showToast(wasEditing ? `แก้ไข "${name}" แล้ว` : `บันทึก "${name}" ใน${label}แล้ว`, "utensils");
  };

  document.addEventListener("DOMContentLoaded", () => {
    $("scanPortion").addEventListener("change", (e) => {
      if (e.target.name === "scanPortion") setPortion(Number(e.target.value));
    });
  });
})();
