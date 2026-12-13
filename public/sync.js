/* =========================================================
   sync.js — ซิงก์บันทึกอาหาร / น้ำ / น้ำหนัก กับเซิร์ฟเวอร์ (Supabase)

   หลักการ: หน้าเว็บยังอ่านเขียน localStorage เหมือนเดิมทุกอย่าง
   ไฟล์นี้คอยดักทุกครั้งที่มีการเขียน meals_<วันที่> / water_<วันที่> / weightHistory
   แล้วส่งวันนั้นขึ้นเซิร์ฟเวอร์ (หน่วงไว้ ~0.8 วินาทีให้รวมหลายการแก้เป็นครั้งเดียว)
   - เปิดแอป / login → ดึงข้อมูล 400 วันล่าสุดจากเซิร์ฟเวอร์มาใส่เครื่อง
   - login ครั้งแรกหลังมีระบบนี้ และเซิร์ฟเวอร์ยังว่าง → ย้ายข้อมูลเก่าในเครื่องขึ้นไปให้
   - ออฟไลน์ / ส่งไม่สำเร็จ → จำวันที่ค้างไว้ใน syncDirty แล้วลองใหม่ภายหลัง
========================================================= */
(function () {
  const DAY_KEY = /^(meals|water)_(\d{4}-\d{2}-\d{2})$/;
  const DIRTY = "syncDirty";
  const SYNCED_USER = "syncUser";
  const store = window.localStorage;
  const rawSet = Storage.prototype.setItem;
  const rawRemove = Storage.prototype.removeItem;

  let pulling = false;      // ระหว่างเขียนข้อมูลจากเซิร์ฟเวอร์ลงเครื่อง ไม่ต้องส่งกลับ
  let timer = null;
  let pushing = false;

  const token = () => store.getItem("authToken");
  const readJSON = (k, d) => { try { return JSON.parse(store.getItem(k)) ?? d; } catch { return d; } };
  const dirtySet = () => new Set(readJSON(DIRTY, []));
  const saveDirty = (s) => rawSet.call(store, DIRTY, JSON.stringify([...s]));

  function markDirty(what) {
    const s = dirtySet();
    s.add(what);
    saveDirty(s);
    clearTimeout(timer);
    timer = setTimeout(push, 800);
  }

  /* ---------- ดักการเขียน localStorage ----------
     ส่งขึ้นเซิร์ฟเวอร์เฉพาะเมื่อค่าเปลี่ยนจริง (โค้ดเดิมบางจุดเขียนค่าเดิมซ้ำตอนเปิดหน้า
     เช่น water = 0 ถ้านับเป็นการแก้ จะไปทับข้อมูลบนเซิร์ฟเวอร์ด้วยค่าว่าง) */
  function normalize(key, v) {
    if (key.startsWith("water_")) return String(Number(v) || 0);
    if (key.startsWith("meals_")) {
      try {
        const m = JSON.parse(v) || {};
        return JSON.stringify(["breakfast", "lunch", "dinner", "snack"].map((k) => m[k] || []));
      } catch { return String(v); }
    }
    return v == null ? "[]" : String(v);
  }
  function watch(key, before) {
    if (pulling || this !== store) return;
    const m = DAY_KEY.exec(key);
    if (!m && key !== "weightHistory") return;
    if (normalize(key, before) === normalize(key, store.getItem(key))) return;   // ไม่ได้เปลี่ยนอะไร
    markDirty(m ? m[2] : "weights");
  }
  Storage.prototype.setItem = function (key, value) {
    const before = this === store ? this.getItem(key) : null;
    rawSet.call(this, key, value);
    watch.call(this, key, before);
  };
  Storage.prototype.removeItem = function (key) {
    const before = this === store ? this.getItem(key) : null;
    rawRemove.call(this, key);
    watch.call(this, key, before);
  };

  async function api(method, url, body) {
    const res = await fetch(url, {
      method,
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + token() },
      body: body ? JSON.stringify(body) : undefined
    });
    if (!res.ok) throw new Error(res.status);
    return res.json();
  }

  function dayPayload(date) {
    const meals = readJSON("meals_" + date, null) || { breakfast: [], lunch: [], dinner: [], snack: [] };
    return { meals, water: Number(store.getItem("water_" + date)) || 0 };
  }

  /* ---------- ส่งขึ้นเซิร์ฟเวอร์ ---------- */
  async function push() {
    if (!token() || pushing) return;
    pushing = true;
    try {
      for (const what of dirtySet()) {
        try {
          if (what === "weights") await api("PUT", "/api/weights", { items: readJSON("weightHistory", []) });
          else await api("PUT", "/api/days/" + what, dayPayload(what));
          const s = dirtySet(); s.delete(what); saveDirty(s);
        } catch (e) {
          setState("offline");
          return;            // ค้างไว้ ลองใหม่ครั้งหน้า
        }
      }
      setState("ok");
    } finally {
      pushing = false;
    }
  }

  /* ---------- ดึงจากเซิร์ฟเวอร์ ---------- */
  const iso = (d) => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");

  function localDates() {
    const out = new Set();
    for (let i = 0; i < store.length; i++) {
      const m = DAY_KEY.exec(store.key(i));
      if (m) out.add(m[2]);
    }
    return [...out];
  }

  async function syncNow() {
    if (!token()) return;
    try {
      await push();                                   // ของที่ค้างจากครั้งก่อนส่งก่อน
      const to = new Date(); to.setDate(to.getDate() + 1);
      const from = new Date(); from.setDate(from.getDate() - 399);
      const [{ days, total }, { items: weights }] = await Promise.all([
        api("GET", `/api/days?from=${iso(from)}&to=${iso(to)}`),
        api("GET", "/api/weights")
      ]);
      const user = store.getItem("currentEmail") + "|" + store.getItem("currentUser");
      const firstTime = store.getItem(SYNCED_USER) !== user;
      const localHas = localDates().length > 0 || readJSON("weightHistory", []).length > 0;

      if (firstTime && total === 0 && !weights.length && localHas) {
        // เซิร์ฟเวอร์ยังว่าง แต่เครื่องนี้มีข้อมูลเก่า → ย้ายขึ้นไป
        const dates = localDates();
        dates.forEach((d) => markDirty(d));
        if (readJSON("weightHistory", []).length) markDirty("weights");
        clearTimeout(timer);
        await push();
        if (!dirtySet().size && window.showToast) showToast(`ย้ายบันทึก ${dates.length} วันขึ้นเซิร์ฟเวอร์แล้ว`, "check");
      } else {
        pulling = true;
        try {
          for (const [date, day] of Object.entries(days)) {
            if (dirtySet().has(date)) continue;        // วันที่แก้ในเครื่องแต่ยังส่งไม่ขึ้น ใช้ของในเครื่อง
            store.setItem("meals_" + date, JSON.stringify(day.meals));
            if (day.water) store.setItem("water_" + date, String(day.water));
            else store.removeItem("water_" + date);
          }
          if (!dirtySet().has("weights") && weights.length) store.setItem("weightHistory", JSON.stringify(weights));
        } finally {
          pulling = false;
        }
        refreshUI(weights);
      }
      rawSet.call(store, SYNCED_USER, user);
      setState(dirtySet().size ? "offline" : "ok");
    } catch (e) {
      setState("offline");
    }
  }

  function refreshUI(weights) {
    try {
      if (typeof updateFoodSummary === "function") updateFoodSummary();
      if (typeof loadWaterByDate === "function") loadWaterByDate(selectedDate);
      if (weights && weights.length && typeof weightChartObj !== "undefined") {
        weightHistory.length = 0;
        weights.forEach((w) => weightHistory.push(w));
        weightChartObj.data.labels = weights.map((w) => w.date);
        weightChartObj.data.datasets[0].data = weights.map((w) => w.weight);
        weightChartObj.update();
        const el = document.getElementById("weightDisplay");
        if (el) el.innerText = Number(weights[weights.length - 1].weight).toFixed(1) + " กก.";
      }
      if (typeof updateInsights === "function") updateInsights();
    } catch (e) { /* หน้าไหนยังไม่พร้อมก็ข้ามไป */ }
  }

  /* สถานะเล็กๆ ในหน้าบัญชี */
  function setState(s) {
    const el = document.getElementById("syncState");
    if (!el) return;
    el.dataset.state = s;
    el.textContent = s === "ok" ? "ซิงก์กับเซิร์ฟเวอร์แล้ว" : "ยังซิงก์ไม่ได้ จะลองใหม่อัตโนมัติ";
  }

  window.addEventListener("online", push);
  window.syncNow = syncNow;
  /** ส่งที่ค้างทั้งหมด คืน true ถ้าไม่เหลือค้าง */
  window.syncFlush = async function () {
    clearTimeout(timer);
    if (!token()) return true;
    await push();
    return dirtySet().size === 0;
  };
})();
