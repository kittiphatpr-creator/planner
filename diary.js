/* =========================================================
   diary.js — ดูรายการอาหารในแต่ละมื้อ ลบ และแก้ไข
   โหลดหลัง script.js และ scan.js
========================================================= */
(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const esc = (t) => String(t ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const MEALS = ["breakfast", "lunch", "dinner", "snack"];
  const SOURCE = { "ai-scan": "สแกนด้วย AI", "ai-plan": "จากแผนมื้อ AI" };

  function renderItems() {
    const data = getFoodData(selectedDate);
    for (const meal of MEALS) {
      const box = $("items-" + meal);
      const row = document.querySelector(`.meal-row[data-meal="${meal}"]`);
      if (!box || !row) continue;
      const list = data[meal] || [];
      row.classList.toggle("has-items", list.length > 0);
      if (!list.length) {
        box.innerHTML = `<p class="mi-empty">ยังไม่มีรายการในมื้อนี้</p>`;
        continue;
      }
      box.innerHTML = list.map((f, i) => `
        <div class="mi">
          <div class="mi-text">
            <b>${esc(f.food_name || f.name || "อาหาร")}</b>
            <small>${Math.round(Number(f.calories) || 0)} kcal · คาร์บ ${Math.round(Number(f.carbs) || 0)} · โปรตีน ${Math.round(Number(f.protein) || 0)} · ไขมัน ${Math.round(Number(f.fat) || 0)} g${SOURCE[f.source] ? " · " + SOURCE[f.source] : ""}</small>
          </div>
          <button class="icon-btn" data-act="edit" data-meal="${meal}" data-i="${i}" aria-label="แก้ไข ${esc(f.food_name || "")}"><svg class="ico"><use href="#i-notebook-pen"/></svg></button>
          <button class="icon-btn mi-del" data-act="del" data-meal="${meal}" data-i="${i}" aria-label="ลบ ${esc(f.food_name || "")}"><svg class="ico"><use href="#i-x"/></svg></button>
        </div>`).join("");
    }
  }
  window.renderDiaryItems = renderItems;

  function toggle(row) {
    const meal = row.dataset.meal;
    const box = $("items-" + meal);
    const open = row.getAttribute("aria-expanded") !== "true";
    row.setAttribute("aria-expanded", String(open));
    box.hidden = !open;
  }

  function removeItem(meal, i) {
    const date = selectedDate;
    const data = getFoodData(date);
    const item = data[meal][i];
    if (!item) return;
    if (!confirm(`ลบ "${item.food_name || "อาหาร"}" ออกจากไดอารี่?`)) return;
    data[meal].splice(i, 1);
    localStorage.setItem("meals_" + date, JSON.stringify(data));
    updateFoodSummary();
    if (window.showToast) showToast(`ลบ "${item.food_name || "อาหาร"}" แล้ว`, "x");
  }

  document.addEventListener("DOMContentLoaded", () => {
    document.querySelectorAll(".meal-row[data-meal]").forEach((row) =>
      row.addEventListener("click", () => toggle(row)));

    document.querySelector(".meals-card").addEventListener("click", (e) => {
      const b = e.target.closest("button[data-act]");
      if (!b) return;
      const meal = b.dataset.meal, i = Number(b.dataset.i);
      if (b.dataset.act === "del") removeItem(meal, i);
      else if (typeof editFoodItem === "function") editFoodItem(selectedDate, meal, i);
    });

    // วาดรายการใหม่ทุกครั้งที่สรุปอาหารเปลี่ยน (บันทึก/ลบ/เปลี่ยนวัน)
    const orig = window.updateFoodSummary;
    window.updateFoodSummary = function () {
      const r = orig.apply(this, arguments);
      renderItems();
      return r;
    };
    renderItems();
  });
})();
