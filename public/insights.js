/* =========================================================
   insights.js — หน้าข้อมูลเชิงลึกจากข้อมูลจริง 7 วันล่าสุด
   (แทน updateInsights / updateInsightsChart เดิมใน script.js)
========================================================= */
(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const P = window.APP_PALETTE || {};
  const DOW = ["อา.", "จ.", "อ.", "พ.", "พฤ.", "ศ.", "ส."];
  let chart = null;

  const dateKey = (d) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

  /** ข้อมูล 7 วันล่าสุด (เก่า → ใหม่) */
  function lastWeek() {
    const out = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const key = dateKey(d);
      const data = getFoodData(key);
      let kcal = 0, items = 0;
      for (const list of Object.values(data)) for (const f of list) { kcal += Number(f.calories) || 0; items++; }
      out.push({
        key, label: i === 0 ? "วันนี้" : DOW[d.getDay()],
        kcal: Math.round(kcal), logged: items > 0,
        water: Number(localStorage.getItem("water_" + key)) || 0
      });
    }
    return out;
  }

  function status(kcal, goal) {
    const r = kcal / goal;
    return r > 1.1 ? "over" : r < 0.9 ? "under" : "ok";
  }

  window.updateInsights = function () {
    const week = lastWeek();
    const logged = week.filter((d) => d.logged);
    const goal = calorieGoal;

    const avg = logged.length ? Math.round(logged.reduce((s, d) => s + d.kcal, 0) / logged.length) : 0;
    $("insightAvgCal").innerHTML = `${avg.toLocaleString()} <small>kcal</small>`;
    const inGoal = logged.filter((d) => status(d.kcal, goal) === "ok").length;
    $("insightBurnCal").innerHTML = `${inGoal} <small>/ ${logged.length || 7} วันที่บันทึก</small>`;

    $("insightNote").textContent = logged.length
      ? `บันทึก ${logged.length} จาก 7 วัน · เฉลี่ย ${avg.toLocaleString()} จากเป้า ${goal.toLocaleString()} kcal (เส้นประ)`
      : "ยังไม่มีบันทึกในสัปดาห์นี้ เริ่มบันทึกมื้อแรกได้เลย";

    // น้ำหนักล่าสุด: จากประวัติที่บันทึก ถ้าไม่มีใช้จากโปรไฟล์
    let w = userWeight;
    try {
      const hist = JSON.parse(localStorage.getItem("weightHistory")) || [];
      if (hist.length) w = Number(hist[hist.length - 1].weight) || w;
    } catch (e) {}
    const hm = userHeight / 100;
    $("insightWeight").innerText = w;
    $("insightBMI").innerText = (w / (hm * hm)).toFixed(1);

    // น้ำเฉลี่ยเฉพาะวันที่มีบันทึกน้ำ
    const wd = week.filter((d) => d.water > 0);
    const avgWater = wd.length ? Math.round(wd.reduce((s, d) => s + d.water, 0) / wd.length) : 0;
    $("insightAvgWater").innerHTML = `${avgWater.toLocaleString()} <small>มล.</small>`;
    const mini = $("insightWaterCups");
    mini.innerHTML = "";
    week.forEach((d) => {
      const cup = document.createElement("span");
      cup.title = `${d.label}: ${d.water} มล.`;
      if (d.water >= waterGoal) cup.classList.add("filled");
      mini.appendChild(cup);
    });

    drawChart(week, goal);
  };

  function drawChart(week, goal) {
    const ctx = $("insightsChart");
    if (!ctx || !window.Chart) return;
    const color = { ok: P.accent || "#2F9E5B", over: P.cinnamon || "#E0663A", under: P.mango || "#E8A317" };
    const bars = week.map((d) => (d.logged ? color[status(d.kcal, goal)] : "#E3E8E1"));
    const data = {
      labels: week.map((d) => d.label),
      datasets: [
        { type: "bar", data: week.map((d) => d.kcal), backgroundColor: bars, borderRadius: 8, borderSkipped: false, maxBarThickness: 34, order: 2 },
        { type: "line", data: week.map(() => goal), borderColor: P.ink || "#1F2A24", borderWidth: 1.5, borderDash: [5, 5], pointRadius: 0, order: 1 }
      ]
    };
    if (chart) { chart.data = data; chart.update(); return; }
    chart = new Chart(ctx, {
      data,
      options: {
        responsive: true,
        plugins: {
          legend: { display: false },
          tooltip: {
            filter: (item) => item.datasetIndex === 0,
            callbacks: { label: (c) => `${c.raw.toLocaleString()} kcal` }
          }
        },
        scales: {
          x: { grid: { display: false } },
          y: { beginAtZero: true, grid: { color: "#EDF1EB" }, border: { display: false },
               suggestedMax: Math.round(goal * 1.25) }
        }
      }
    });
  }

  // script.js เรียก updateInsightsChart ด้วย → ให้วาดชุดเดียวกัน
  window.updateInsightsChart = function () { window.updateInsights(); };
})();
