/* =========================================================
   foods.js — ค้นหาเมนูจากคลังอาหารตอนพิมพ์ชื่ออาหาร
   ใช้กับช่อง "ชื่ออาหาร" ทั้งในหน้ากรอกเองและหน้าผลสแกน
   เลือกเมนูแล้ว → เติมแคลอรี/คาร์บ/โปรตีน/ไขมันให้อัตโนมัติ
========================================================= */
(function () {
  "use strict";

  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  /**
   * ติดกล่องแนะนำเมนูใต้ input
   * @param {HTMLInputElement} input
   * @param {(food) => void} onPick  เรียกเมื่อผู้ใช้เลือกเมนู
   */
  function attachFoodSearch(input, onPick) {
    if (!input || input.dataset.foodSearch) return;
    input.dataset.foodSearch = "1";
    const field = input.closest(".field") || input.parentElement;
    field.classList.add("has-suggest");

    const list = document.createElement("ul");
    list.className = "food-suggest";
    list.id = input.id + "Suggest";
    list.setAttribute("role", "listbox");
    list.hidden = true;
    field.appendChild(list);

    input.setAttribute("role", "combobox");
    input.setAttribute("aria-autocomplete", "list");
    input.setAttribute("aria-controls", list.id);
    input.setAttribute("aria-expanded", "false");
    input.setAttribute("autocomplete", "off");

    let items = [], active = -1, timer = null, seq = 0;

    const close = () => {
      list.hidden = true; active = -1;
      input.setAttribute("aria-expanded", "false");
      input.removeAttribute("aria-activedescendant");
    };
    const highlight = (i) => {
      active = i;
      [...list.children].forEach((li, k) => li.setAttribute("aria-selected", k === i ? "true" : "false"));
      if (i >= 0) input.setAttribute("aria-activedescendant", list.id + "-" + i);
    };
    const pick = (i) => {
      const f = items[i];
      if (!f) return;
      input.value = f.name;
      close();
      onPick(f);
    };

    async function search() {
      const q = input.value.trim();
      const my = ++seq;
      if (q.length < 2) return close();
      try {
        const res = await authFetch("/api/foods?q=" + encodeURIComponent(q));
        const data = await res.json();
        if (my !== seq) return;              // มีการพิมพ์ใหม่แล้ว ทิ้งผลเก่า
        items = data.foods || [];
        if (!items.length || document.activeElement !== input) return close();
        list.innerHTML = items.map((f, i) =>
          `<li id="${list.id}-${i}" role="option" aria-selected="false" data-i="${i}">
             <span class="fs-name">${esc(f.name)}</span>
             <span class="fs-meta">${Math.round(f.calories)} kcal · ${esc(f.serving)}${f.verified ? "" : " · ค่าประมาณ"}</span>
           </li>`).join("");
        list.hidden = false;
        input.setAttribute("aria-expanded", "true");
        highlight(-1);
      } catch (e) {
        close();                              // ออฟไลน์ก็พิมพ์เองต่อได้ตามปกติ
      }
    }

    input.addEventListener("input", () => {
      delete input.dataset.foodId;           // พิมพ์แก้ชื่อ = ไม่ได้ใช้เมนูจากคลังแล้ว
      clearTimeout(timer);
      timer = setTimeout(search, 220);
    });
    input.addEventListener("keydown", (e) => {
      if (list.hidden) return;
      if (e.key === "ArrowDown") { e.preventDefault(); highlight(Math.min(active + 1, items.length - 1)); }
      else if (e.key === "ArrowUp") { e.preventDefault(); highlight(Math.max(active - 1, 0)); }
      else if (e.key === "Enter" && active >= 0) { e.preventDefault(); pick(active); }
      else if (e.key === "Escape") close();
    });
    input.addEventListener("blur", () => setTimeout(close, 150));
    // pointerdown ก่อน blur จะทำงาน จึงเลือกได้ทั้งเมาส์และนิ้ว
    list.addEventListener("pointerdown", (e) => {
      const li = e.target.closest("li");
      if (!li) return;
      e.preventDefault();
      pick(Number(li.dataset.i));
    });
  }

  window.attachFoodSearch = attachFoodSearch;

  document.addEventListener("DOMContentLoaded", () => {
    // หน้ากรอกเอง
    const name = document.getElementById("foodName");
    attachFoodSearch(name, (f) => {
      name.dataset.foodId = f.id;
      const set = (id, v) => { const el = document.getElementById(id); if (el) el.value = Math.round(v); };
      set("foodCal", f.calories);
      set("foodCarb", f.carbs);
      set("foodProtein", f.protein);
      set("foodFat", f.fat);
      const amount = document.getElementById("foodAmount");
      if (amount && !amount.value) amount.value = 1;
    });
    // หน้าผลสแกน: scan.js จัดการต่อ
    const scanName = document.getElementById("scanName");
    attachFoodSearch(scanName, (f) => window.useFoodFromDB && useFoodFromDB(f));
  });
})();
