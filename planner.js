/* =========================================================
   planner.js — โปรไฟล์ผู้ใช้ + เป้าหมายเฉพาะคน + AI วางแผนมื้อ
   โหลดหลัง script.js (ใช้ฟังก์ชัน/ตัวแปรของ script.js)
========================================================= */
(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const esc = (t) => String(t ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const N = window.Nutrition;

  const MEALS = {
    breakfast: { label: "อาหารเช้า", icon: "sunrise" },
    lunch:     { label: "อาหารกลางวัน", icon: "sun" },
    dinner:    { label: "อาหารเย็น", icon: "moon" },
    snack:     { label: "อาหารว่าง", icon: "cookie" }
  };
  const icon = (n) => `<svg class="ico"><use href="#i-${n}"/></svg>`;
  const readJSON = (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } };

  /* =========================================================
     สรุปข้อมูลวันนี้ (ใช้ทั้งแชท AI และการวางแผนมื้อ)
  ========================================================= */
  function todayTotals() {
    const data = getFoodData(getLocalDate());
    const eaten = { calories: 0, carbs: 0, protein: 0, fat: 0 };
    const meals = {};
    for (const k of Object.keys(MEALS)) {
      const list = data[k] || [];
      meals[k] = list.map((f) => f.food_name || f.name || "อาหาร");
      for (const f of list) {
        eaten.calories += Number(f.calories) || 0;
        eaten.carbs += Number(f.carbs) || 0;
        eaten.protein += Number(f.protein) || 0;
        eaten.fat += Number(f.fat) || 0;
      }
    }
    const goals = { calories: calorieGoal, carbs: carbGoal, protein: proteinGoal, fat: fatGoal };
    const remaining = {
      calories: Math.round(goals.calories - eaten.calories),
      carbs: Math.max(0, Math.round(goals.carbs - eaten.carbs)),
      protein: Math.max(0, Math.round(goals.protein - eaten.protein)),
      fat: Math.max(0, Math.round(goals.fat - eaten.fat))
    };
    return { goals, eaten, remaining, meals };
  }

  window.getTodayContext = function () {
    const t = todayTotals();
    const today = getLocalDate();
    return {
      date: today,
      goals: t.goals,
      eaten: t.eaten,
      meals: t.meals,
      water: { now: Number(localStorage.getItem("water_" + today)) || 0, goal: waterGoal }
    };
  };

  /* =========================================================
     ใช้โปรไฟล์ + เป้าหมายกับทั้งแอป
  ========================================================= */
  window.applyProfile = function (profile, goals, opts = {}) {
    userWeight = profile.weight;
    userHeight = profile.height;
    localStorage.setItem("profile", JSON.stringify({ profile, goals }));
    renderAccountStats();

    // ผู้ใช้ปรับเป้าเองไว้ (ปรับเป้าหมายเอง) → ตอนเปิดแอปไม่เขียนทับ
    if (opts.fromStartup && localStorage.getItem("goalsManual") === "1") return;
    localStorage.removeItem("goalsManual");

    calorieGoal = goals.calories;
    carbGoal = goals.carbs;
    proteinGoal = goals.protein;
    fatGoal = goals.fat;

    localStorage.setItem("goalCal", calorieGoal);
    localStorage.setItem("goalCarb", carbGoal);
    localStorage.setItem("goalProtein", proteinGoal);
    localStorage.setItem("goalFat", fatGoal);

    goalCal.value = calorieGoal;
    goalCarb.value = carbGoal;
    goalProtein.value = proteinGoal;
    goalFat.value = fatGoal;

    $("goalCalText").innerText = calorieGoal;
    updateFoodSummary();
  };

  function renderAccountStats() {
    const box = $("profileStats");
    if (!box) return;
    const saved = readJSON("profile");
    if (!saved) {
      box.innerHTML = `<button class="stat-chip stat-cta" onclick="openProfile(false)">${icon("target")}ตั้งค่าโปรไฟล์เพื่อคำนวณเป้าหมาย</button>`;
      return;
    }
    const { profile: p, goals: g } = saved;
    box.innerHTML =
      `<span class="stat-chip">${icon("target")}${esc(N.GOALS[p.goal].label)}</span>` +
      `<span class="stat-chip">${icon("flame")}${g.calories.toLocaleString()} kcal/วัน</span>` +
      `<span class="stat-chip">${icon("scale")}BMI ${g.bmi} · ${esc(N.bmiLabel(g.bmi))}</span>`;
  }

  /* =========================================================
     หน้าโปรไฟล์
  ========================================================= */
  let onboarding = false;

  let built = false;
  function buildProfileForm() {
    if (built) return;
    built = true;
    const act = $("pfActivity");
    if (act && !act.children.length) {
      act.innerHTML = Object.entries(N.ACTIVITY).map(([k, a]) =>
        `<label class="opt-card"><input type="radio" name="pfActivity" value="${k}">
           <span><b>${esc(a.label)}</b><small>${esc(a.hint)}</small></span></label>`).join("");
    }
    const goal = $("pfGoal");
    if (goal && !goal.children.length) {
      goal.innerHTML = Object.entries(N.GOALS).map(([k, g]) =>
        `<label class="seg"><input type="radio" name="pfGoal" value="${k}"><span>${esc(g.label)}</span></label>`).join("");
    }
    const rs = $("pfRestrict");
    if (rs && !rs.children.length) {
      rs.innerHTML = Object.entries(N.RESTRICTIONS).map(([k, r]) =>
        `<label class="chip-check"><input type="checkbox" name="pfRestrict" value="${k}"><span>${esc(r)}</span></label>`).join("");
    }
    const onEdit = () => { $("profileError").textContent = ""; renderPreview(); };
    $("profileForm").addEventListener("input", onEdit);
    $("profileForm").addEventListener("change", onEdit);
  }

  function readForm() {
    const f = $("profileForm");
    const val = (n) => (f.querySelector(`input[name="${n}"]:checked`) || {}).value;
    return {
      sex: val("pfSex"),
      age: $("pfAge").value,
      height: $("pfHeight").value,
      weight: $("pfWeight").value,
      activity: val("pfActivity"),
      goal: val("pfGoal"),
      restrictions: [...f.querySelectorAll('input[name="pfRestrict"]:checked')].map((i) => i.value),
      notes: $("pfNotes").value
    };
  }

  function fillForm(p) {
    const f = $("profileForm");
    const set = (n, v) => { const el = f.querySelector(`input[name="${n}"][value="${v}"]`); if (el) el.checked = true; };
    set("pfSex", p.sex); set("pfActivity", p.activity); set("pfGoal", p.goal);
    $("pfAge").value = p.age; $("pfHeight").value = p.height; $("pfWeight").value = p.weight;
    f.querySelectorAll('input[name="pfRestrict"]').forEach((i) => { i.checked = (p.restrictions || []).includes(i.value); });
    $("pfNotes").value = p.notes || "";
  }

  function renderPreview() {
    const v = N.validate(readForm());
    const box = $("profilePreview");
    if (!v.ok) {
      box.classList.add("empty");
      box.innerHTML = `<p class="pv-wait">${icon("target")}กรอกให้ครบ แล้วเป้าหมายของคุณจะแสดงตรงนี้</p>`;
      return null;
    }
    const g = N.calc(v.profile);
    const kcal = (n, per) => Math.round((n * per) / g.calories * 100);
    box.classList.remove("empty");
    box.innerHTML = `
      <div class="pv-head">
        <span>เป้าหมายต่อวัน</span>
        <b>${g.calories.toLocaleString()}</b><small>kcal</small>
      </div>
      <p class="pv-line">ใช้พลังงานต่อวัน (TDEE) ${g.tdee.toLocaleString()} kcal · BMR ${g.bmr.toLocaleString()} kcal · BMI ${g.bmi} (${esc(N.bmiLabel(g.bmi))})</p>
      <div class="pv-bar" aria-hidden="true">
        <span class="b-carb" style="flex:${g.carbs * 4}"></span><span class="b-pro" style="flex:${g.protein * 4}"></span><span class="b-fat" style="flex:${g.fat * 9}"></span>
      </div>
      <div class="pv-macros">
        <span class="m-carb">คาร์บ <b>${g.carbs} g</b> · ${kcal(g.carbs, 4)}%</span>
        <span class="m-pro">โปรตีน <b>${g.protein} g</b> · ${kcal(g.protein, 4)}%</span>
        <span class="m-fat">ไขมัน <b>${g.fat} g</b> · ${kcal(g.fat, 9)}%</span>
      </div>
      ${g.floored ? `<p class="pv-note">ปรับขึ้นเป็นขั้นต่ำที่ปลอดภัย ${g.calories} kcal (ไม่ควรกินน้อยกว่านี้โดยไม่มีแพทย์ดูแล)</p>` : ""}`;
    return g;
  }

  window.openProfile = function (isOnboarding) {
    onboarding = !!isOnboarding;
    buildProfileForm();
    $("quickMenu").style.display = "none";
    const saved = readJSON("profile");
    if (saved && saved.profile) fillForm(saved.profile);
    $("profileClose").hidden = onboarding;
    $("profileLede").textContent = onboarding
      ? "ก่อนเริ่ม บอกข้อมูลสั้นๆ แล้วเราจะคำนวณแคลอรีและสารอาหารที่เหมาะกับคุณ"
      : "แก้ข้อมูลแล้วเป้าหมายจะคำนวณใหม่ทันที";
    $("profileSave").textContent = onboarding ? "บันทึกและเริ่มใช้งาน" : "บันทึกโปรไฟล์";
    $("profileError").textContent = "";
    renderPreview();
    $("profilePage").style.display = "flex";
  };

  window.closeProfile = function () {
    if (onboarding) return;
    $("profilePage").style.display = "none";
  };

  window.saveProfile = async function () {
    const v = N.validate(readForm());
    const err = $("profileError");
    if (!v.ok) { err.textContent = "ยังขาด: " + v.errors.join(", "); return; }
    const btn = $("profileSave");
    btn.disabled = true; err.textContent = "";
    try {
      const res = await authFetch("/api/profile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ profile: v.profile })
      });
      const data = await res.json();
      if (!res.ok) { err.textContent = data.error || "บันทึกไม่สำเร็จ"; return; }
      applyProfile(data.profile, data.goals);
      const first = onboarding;
      onboarding = false;
      $("profilePage").style.display = "none";
      if (window.showToast) showToast(`ตั้งเป้าหมาย ${data.goals.calories.toLocaleString()} kcal ต่อวันแล้ว`, "target");
      if (first) showPage("dashboard");
    } catch (e) {
      if (e.message !== "unauthorized") err.textContent = "เชื่อมต่อ server ไม่ได้";
    } finally {
      btn.disabled = false;
    }
  };

  /* =========================================================
     AI วางแผนมื้อ
  ========================================================= */
  const planKey = () => "plan_" + getLocalDate();
  let picked = null;    // มื้อที่จะให้ AI จัด
  let busy = false;

  function updateCTA() {
    const el = $("ctaRemain");
    if (!el) return;
    const t = todayTotals();
    el.textContent = Math.max(0, t.remaining.calories).toLocaleString();
    $("ctaSub").textContent = t.remaining.calories < 150
      ? "วันนี้ใกล้ครบเป้าแล้ว"
      : "จัดเมนูให้พอดีกับที่เหลือ";
  }

  function renderSummary() {
    const t = todayTotals();
    $("planSummary").innerHTML = `
      <div class="ps-main"><span>เหลือวันนี้</span><b>${Math.max(0, t.remaining.calories).toLocaleString()}</b><small>kcal</small></div>
      <div class="ps-macros">
        <span class="mc m-carb">คาร์บ <b>${t.remaining.carbs} g</b></span>
        <span class="mc m-pro">โปรตีน <b>${t.remaining.protein} g</b></span>
        <span class="mc m-fat">ไขมัน <b>${t.remaining.fat} g</b></span>
      </div>`;
    if (!picked) {
      // ค่าเริ่มต้น: มื้อที่ยังไม่ได้บันทึก (ถ้าบันทึกครบแล้วให้เป็นอาหารว่าง)
      picked = Object.keys(MEALS).filter((k) => !t.meals[k].length);
      if (!picked.length) picked = ["snack"];
    }
    $("planMealPick").innerHTML = Object.entries(MEALS).map(([k, m]) => {
      const done = t.meals[k].length;
      return `<label class="chip-check"><input type="checkbox" value="${k}" ${picked.includes(k) ? "checked" : ""}>
        <span>${icon(m.icon)}${m.label}${done ? " · บันทึกแล้ว" : ""}</span></label>`;
    }).join("");
    $("planGo").disabled = t.remaining.calories < 150;
    $("planHint").textContent = t.remaining.calories < 150
      ? "วันนี้เหลือแคลอรีน้อยเกินไปสำหรับวางแผนมื้อ"
      : "เลือกมื้อที่จะให้จัดเมนู";
    return t;
  }

  function targetsFor(t) {
    return {
      calories: t.remaining.calories,
      carbs: t.remaining.carbs,
      protein: t.remaining.protein,
      fat: t.remaining.fat
    };
  }

  function mealCard(m, i, added) {
    return `
      <article class="plan-card${added ? " added" : ""}" data-i="${i}" style="animation-delay:${i * 70}ms">
        <header>
          <span class="pc-meal">${icon(MEALS[m.meal].icon)}${MEALS[m.meal].label}</span>
          <span class="pc-kcal"><b>${m.calories}</b> kcal</span>
        </header>
        <h4>${esc(m.name)}</h4>
        <p>${esc(m.description)}</p>
        <div class="pc-macros">
          <span class="mc m-carb">คาร์บ <b>${m.carbs} g</b></span>
          <span class="mc m-pro">โปรตีน <b>${m.protein} g</b></span>
          <span class="mc m-fat">ไขมัน <b>${m.fat} g</b></span>
        </div>
        <footer>
          <button class="pc-add" data-act="add" ${added ? "disabled" : ""}>${icon(added ? "chevron-right" : "plus")}${added ? "เพิ่มลงไดอารี่แล้ว" : "เพิ่มลงไดอารี่"}</button>
          <button class="pc-swap" data-act="swap" ${added ? "disabled" : ""}>เปลี่ยนเมนู</button>
        </footer>
      </article>`;
  }

  function renderPlan(plan) {
    const box = $("planResult");
    if (!plan) { box.innerHTML = ""; return; }
    const total = plan.meals.reduce((s, m) => s + m.calories, 0);
    const diff = Math.round((total - plan.target.calories) / plan.target.calories * 100);
    box.innerHTML = `
      <div class="plan-total ${Math.abs(diff) <= 10 ? "ok" : "off"}">
        <span>รวม <b>${total.toLocaleString()}</b> / ${plan.target.calories.toLocaleString()} kcal</span>
        <em>${Math.abs(diff) <= 10 ? "พอดีกับเป้า" : (diff > 0 ? "เกิน" : "ขาด") + "เป้า " + Math.abs(diff) + "%"}</em>
      </div>
      ${plan.meals.map((m, i) => mealCard(m, i, (plan.added || []).includes(i))).join("")}`;
  }

  function skeleton(n) {
    $("planResult").innerHTML =
      `<p class="plan-loading"><span id="planLoadingText">กำลังจัดเมนู…</span></p>` +
      Array.from({ length: n }, (_, i) => `<div class="plan-card skel" style="animation-delay:${i * 90}ms"><i></i><i></i><i></i></div>`).join("");
    clearInterval(skeleton.timer);
  }

  async function requestPlan(meals, targets, exclude) {
    const res = await authFetch("/api/meal-plan", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ meals, targets, exclude, context: getTodayContext() })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "จัดเมนูไม่สำเร็จ");
    return data;
  }

  window.generatePlan = async function () {
    if (busy) return;
    picked = [...$("planMealPick").querySelectorAll("input:checked")].map((i) => i.value);
    if (!picked.length) { $("planHint").textContent = "เลือกอย่างน้อย 1 มื้อ"; return; }
    const t = todayTotals();
    busy = true;
    $("planGo").disabled = true;
    skeleton(picked.length);
    try {
      const data = await requestPlan(picked, targetsFor(t), []);
      const plan = { meals: data.meals, target: data.target, added: [] };
      localStorage.setItem(planKey(), JSON.stringify(plan));
      renderPlan(plan);
    } catch (e) {
      if (e.message !== "unauthorized") {
        $("planResult").innerHTML = `<div class="plan-error">${icon("x")}<span>${esc(e.message)}</span></div>`;
      }
    } finally {
      clearInterval(skeleton.timer);
      busy = false;
      $("planGo").disabled = false;
    }
  };

  async function swapMeal(i) {
    const plan = readJSON(planKey());
    if (!plan || busy) return;
    const old = plan.meals[i];
    const card = $("planResult").querySelector(`.plan-card[data-i="${i}"]`);
    busy = true;
    card.classList.add("swapping");
    try {
      const data = await requestPlan([old.meal],
        { calories: old.calories, carbs: old.carbs, protein: old.protein, fat: old.fat },
        plan.meals.map((m) => m.name));
      plan.meals[i] = data.meals[0];
      localStorage.setItem(planKey(), JSON.stringify(plan));
      renderPlan(plan);
    } catch (e) {
      card.classList.remove("swapping");
      if (e.message !== "unauthorized" && window.showToast) showToast(e.message, "x");
    } finally {
      busy = false;
    }
  }

  function addMeal(i) {
    const plan = readJSON(planKey());
    if (!plan) return;
    const m = plan.meals[i];
    const date = getLocalDate();
    const meals = getFoodData(date);
    meals[m.meal].push({
      food_name: m.name, amount: 1, unit: "จาน", source: "ai-plan",
      calories: m.calories, carbs: m.carbs, protein: m.protein, fat: m.fat
    });
    localStorage.setItem("meals_" + date, JSON.stringify(meals));
    plan.added = [...new Set([...(plan.added || []), i])];
    localStorage.setItem(planKey(), JSON.stringify(plan));

    recordFood();
    updateStreakUI();
    if (selectedDate === date) updateFoodSummary();
    renderPlan(plan);
    renderSummary();
    if (window.showToast) showToast(`เพิ่ม "${m.name}" ใน${MEALS[m.meal].label}แล้ว`, "utensils");
  }

  window.openPlan = function () {
    $("quickMenu").style.display = "none";
    picked = null;
    renderSummary();
    renderPlan(readJSON(planKey()));
    $("planPage").style.display = "flex";
  };

  window.closePlan = function () {
    $("planPage").style.display = "none";
  };

  /* =========================================================
     เริ่มทำงาน
  ========================================================= */
  document.addEventListener("DOMContentLoaded", () => {
    buildProfileForm();
    renderAccountStats();
    updateCTA();

    $("planResult").addEventListener("click", (e) => {
      const b = e.target.closest("button[data-act]");
      if (!b || b.disabled) return;
      const i = Number(b.closest(".plan-card").dataset.i);
      if (b.dataset.act === "add") addMeal(i);
      else swapMeal(i);
    });

    // อัปเดตปุ่มบนแดชบอร์ดทุกครั้งที่ข้อมูลอาหารเปลี่ยน
    const orig = window.updateFoodSummary;
    if (typeof orig === "function") {
      window.updateFoodSummary = function () {
        const r = orig.apply(this, arguments);
        updateCTA();
        return r;
      };
    }
  });
})();
