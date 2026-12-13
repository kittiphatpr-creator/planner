/* =========================================================
   summary.js — หน้าสรุปรายสัปดาห์ / รายเดือน
   ตัวเลขคำนวณที่เซิร์ฟเวอร์ (/api/summary) จากบันทึกใน Supabase
   ปุ่ม "ให้ AI สรุป" ส่งเฉพาะตัวเลขสรุปไปให้ AI แล้วเก็บผลไว้ใช้ซ้ำ
========================================================= */
(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmt = (n) => Math.round(Number(n) || 0).toLocaleString("th-TH");
  const MONTHS = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
  const MONTHS_FULL = ["มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน", "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม"];
  const DOW = ["อา", "จ", "อ", "พ", "พฤ", "ศ", "ส"];
  const MEAL_LABEL = { breakfast: "เช้า", lunch: "กลางวัน", dinner: "เย็น", snack: "ว่าง" };

  let kind = "week";
  let anchor = null;     // วันที่ใดก็ได้ในช่วงที่กำลังดู
  let current = null;    // ผลล่าสุดจาก /api/summary
  let chart = null;
  let seq = 0;

  const parts = (s) => s.split("-").map(Number);
  const addDays = (s, n) => {
    const [y, m, d] = parts(s);
    const t = new Date(Date.UTC(y, m - 1, d + n));
    return t.toISOString().slice(0, 10);
  };
  const today = () => getLocalDate();

  function rangeLabel(s) {
    const [y1, m1, d1] = parts(s.from);
    const [y2, m2, d2] = parts(s.to);
    if (s.kind === "month") return `${MONTHS_FULL[m1 - 1]} ${y1 + 543}`;
    if (m1 === m2) return `${d1}–${d2} ${MONTHS[m1 - 1]} ${y2 + 543}`;
    return `${d1} ${MONTHS[m1 - 1]} – ${d2} ${MONTHS[m2 - 1]} ${y2 + 543}`;
  }

  /* ---------- เปิด / ปิด ---------- */
  window.openSummary = function (k) {
    kind = k === "month" ? "month" : "week";
    anchor = today();
    document.querySelector(`#sumKind input[value="${kind}"]`).checked = true;
    $("summaryPage").style.display = "flex";
    load();
  };
  window.closeSummary = function () {
    $("summaryPage").style.display = "none";
  };

  function shift(dir) {
    if (!current) return;
    anchor = dir < 0 ? addDays(current.stats.from, -1) : addDays(current.stats.to, 1);
    load();
  }

  /* ---------- โหลดข้อมูล ---------- */
  async function load() {
    const my = ++seq;
    $("sumBody").innerHTML = `<div class="sum-loading"><span class="skeleton"></span><span class="skeleton"></span><span class="skeleton tall"></span></div>`;
    try {
      // ส่งบันทึกที่ค้างขึ้นก่อน ตัวเลขจะได้ตรงกับในเครื่อง
      if (window.syncFlush) await syncFlush();
      const res = await authFetch(`/api/summary?period=${kind}&date=${anchor}&today=${today()}`);
      const data = await res.json();
      if (my !== seq) return;
      if (!res.ok) throw new Error(data.error || "โหลดสรุปไม่สำเร็จ");
      current = data;
      render(data);
    } catch (e) {
      if (my !== seq || e.message === "unauthorized") return;
      $("sumRange").textContent = "";
      $("sumBody").innerHTML = `<div class="plan-error"><svg class="ico"><use href="#i-x"/></svg><span>${esc(
        e.message === "Failed to fetch" ? "เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ (ออฟไลน์อยู่หรือเปล่า)" : e.message)}</span></div>`;
    }
  }

  /* ---------- แสดงผล ---------- */
  function delta(now, before, unit) {
    if (before == null) return "";
    const d = Math.round(now - before);
    if (!d) return `<small class="sum-delta">เท่ากับช่วงก่อน</small>`;
    return `<small class="sum-delta">${d > 0 ? "▲" : "▼"} ${fmt(Math.abs(d))} ${unit} จากช่วงก่อน</small>`;
  }

  function macroRow(label, avg, goal, cls) {
    const pct = goal ? Math.min(100, Math.round((100 * avg) / goal)) : 0;
    return `<div class="sum-macro">
      <div class="sum-macro-top"><span>${label}</span><b>${fmt(avg)} <small>/ ${fmt(goal)} g</small></b></div>
      <div class="sum-bar"><i class="${cls}" style="width:${pct}%"></i></div>
    </div>`;
  }

  function aiBlock(ai, stats) {
    if (!stats.daysLogged) return "";
    if (!ai) {
      return `<div class="card sum-ai">
        <h3>ให้ AI ช่วยสรุป</h3>
        <p class="sub">AI จะอ่านเฉพาะตัวเลขในหน้านี้ แล้วเขียนสรุปพร้อมคำแนะนำ 2 ข้อ</p>
        <button class="btn btn-primary" id="sumAiBtn">สรุปช่วงนี้</button>
      </div>`;
    }
    const when = ai.createdAt ? new Date(ai.createdAt).toLocaleString("th-TH", { dateStyle: "medium", timeStyle: "short" }) : "";
    return `<div class="card sum-ai">
      <h3>สรุปจาก AI</h3>
      <p class="sum-ai-text">${esc(ai.summary)}</p>
      ${ai.tips && ai.tips.length ? `<ul class="sum-tips">${ai.tips.map((t) => `<li>${esc(t)}</li>`).join("")}</ul>` : ""}
      <p class="hint">${ai.stale ? "มีบันทึกใหม่หลังจากสรุปครั้งนี้ · " : ""}สรุปเมื่อ ${esc(when)} · เป็นคำแนะนำทั่วไป ไม่ใช่คำวินิจฉัยทางการแพทย์</p>
      ${ai.stale ? `<button class="btn btn-ghost" id="sumAiBtn">สรุปใหม่ด้วยข้อมูลล่าสุด</button>` : ""}
    </div>`;
  }

  function render({ stats: s, ai }) {
    $("sumRange").textContent = rangeLabel(s);
    $("sumNext").disabled = s.to >= today();

    if (!s.daysLogged) {
      $("sumBody").innerHTML = `<div class="card sum-empty">
        <h3>ช่วงนี้ยังไม่มีบันทึกอาหาร</h3>
        <p class="sub">บันทึกอาหารอย่างน้อยวันละมื้อ แล้วกลับมาดูสรุปได้เลย</p>
      </div>`;
      return;
    }

    const prev = s.previous;
    const w = s.weight;
    const totalItems = Object.values(s.sources).reduce((a, b) => a + b, 0);
    const shares = Object.entries(s.mealShare);

    $("sumBody").innerHTML = `
      <div class="sum-kpis">
        <div class="sum-kpi">
          <span>แคลอรีเฉลี่ยต่อวัน</span>
          <b>${fmt(s.avg.calories)} <small>kcal</small></b>
          <small>เป้า ${fmt(s.goal.calories)} kcal</small>
          ${delta(s.avg.calories, prev && prev.avgKcal, "kcal")}
        </div>
        <div class="sum-kpi">
          <span>วันที่อยู่ในเป้า</span>
          <b>${s.daysInTarget} <small>/ ${s.daysLogged} วัน</small></b>
          <small>บันทึก ${s.daysLogged} จาก ${s.daysElapsed} วัน</small>
        </div>
        <div class="sum-kpi">
          <span>ดื่มน้ำเฉลี่ย</span>
          <b>${fmt(s.avgWater)} <small>มล.</small></b>
          <small>${s.avgWater >= 2000 ? "ถึงเป้า 2,000 มล." : "เป้า 2,000 มล."}</small>
        </div>
        <div class="sum-kpi">
          <span>น้ำหนัก</span>
          ${w ? `<b>${w.change > 0 ? "+" : ""}${w.change} <small>กก.</small></b><small>${w.start} → ${w.end} กก.</small>`
              : `<b class="muted">—</b><small>ไม่ได้ชั่งในช่วงนี้</small>`}
        </div>
      </div>

      <div class="card">
        <h3>แคลอรีรายวัน</h3>
        <p class="sub">เส้นประคือเป้า ${fmt(s.goal.calories)} kcal</p>
        <div class="chart-wrap sum-chart"><canvas id="sumChart"></canvas></div>
        <div class="chart-legend"><span class="lg-ok">อยู่ในเป้า (±10%)</span><span class="lg-over">เกินเป้า</span><span class="lg-under">ต่ำกว่าเป้า</span></div>
      </div>

      <div class="card">
        <h3>สารอาหารเฉลี่ยต่อวัน</h3>
        ${macroRow("คาร์โบไฮเดรต", s.avg.carbs, s.goal.carbs, "b-carb")}
        ${macroRow("โปรตีน", s.avg.protein, s.goal.protein, "b-pro")}
        ${macroRow("ไขมัน", s.avg.fat, s.goal.fat, "b-fat")}
      </div>

      <div class="card">
        <h3>แคลอรีแต่ละมื้อ</h3>
        <div class="sum-stack" role="img" aria-label="${shares.map(([m, p]) => `${MEAL_LABEL[m]} ${p}%`).join(", ")}">
          ${shares.filter(([, p]) => p > 0).map(([m, p]) => `<i class="st-${m}" style="flex:${p}"></i>`).join("")}
        </div>
        <div class="sum-stack-legend">
          ${shares.map(([m, p]) => `<span class="st-${m}">${MEAL_LABEL[m]} <b>${p}%</b></span>`).join("")}
        </div>
      </div>

      <div class="card">
        <h3>เมนูที่กินบ่อย</h3>
        <ol class="sum-foods">
          ${s.topFoods.map((f) => `<li><span>${esc(f.name)}</span><small>${f.count} ครั้ง · ~${fmt(f.avgKcal)} kcal</small></li>`).join("")}
        </ol>
        <p class="hint">${totalItems} รายการ · สแกนด้วย AI ${s.sources["ai-scan"]} · จากแผนมื้อ ${s.sources["ai-plan"]} · กรอกเอง ${s.sources.manual}</p>
      </div>

      ${aiBlock(ai, s)}
    `;

    const btn = $("sumAiBtn");
    if (btn) btn.onclick = askAI;
    drawChart(s);
  }

  function drawChart(s) {
    if (chart) { chart.destroy(); chart = null; }
    const canvas = $("sumChart");
    if (!canvas || !window.Chart) return;
    const P = window.APP_PALETTE || {};
    const g = s.goal.calories;
    const color = (d) => !d.logged ? "transparent"
      : d.kcal > g * 1.1 ? P.cinnamon : d.kcal < g * 0.9 ? P.mango : P.accent;
    const labels = s.daily.map((d) => {
      const [y, m, dd] = parts(d.date);
      return s.kind === "week" ? DOW[new Date(Date.UTC(y, m - 1, dd)).getUTCDay()] : String(dd);
    });
    chart = new Chart(canvas, {
      data: {
        labels,
        datasets: [
          { type: "bar", data: s.daily.map((d) => d.kcal), backgroundColor: s.daily.map(color), borderRadius: 6, maxBarThickness: 34 },
          { type: "line", data: s.daily.map(() => g), borderColor: P.ink || "#1F2A24", borderWidth: 1.5, borderDash: [5, 5], pointRadius: 0 }
        ]
      },
      options: {
        responsive: true, maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: { callbacks: { label: (c) => (c.datasetIndex ? "เป้า " : "") + fmt(c.parsed.y) + " kcal" } }
        },
        scales: {
          x: { grid: { display: false }, ticks: { autoSkip: s.kind === "month", maxRotation: 0 } },
          y: { beginAtZero: true, grid: { color: "#EDF1EB" }, border: { display: false } }
        }
      }
    });
  }

  async function askAI() {
    const btn = $("sumAiBtn");
    btn.disabled = true;
    btn.textContent = "กำลังสรุป…";
    try {
      const res = await authFetch("/api/summary-ai", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ period: kind, date: current.stats.from, today: today() })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "สรุปไม่สำเร็จ");
      current.ai = { ...data, stale: false };
      render(current);
    } catch (e) {
      if (e.message === "unauthorized") return;
      btn.disabled = false;
      btn.textContent = "ลองอีกครั้ง";
      if (window.showToast) showToast(e.message === "Failed to fetch" ? "เชื่อมต่อเซิร์ฟเวอร์ไม่ได้" : e.message, "x");
    }
  }

  document.addEventListener("DOMContentLoaded", () => {
    $("sumKind").addEventListener("change", (e) => {
      kind = e.target.value;
      anchor = today();
      load();
    });
    $("sumPrev").addEventListener("click", () => shift(-1));
    $("sumNext").addEventListener("click", () => shift(1));
  });
})();
