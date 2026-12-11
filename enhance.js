/* =========================================================
   enhance.js — visual behaviour layered on top of script.js
   Loaded BEFORE script.js (for Chart.js defaults); the rest
   runs on DOMContentLoaded, after script.js has executed.
========================================================= */
(function () {
  "use strict";

  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const PALETTE = {
    tomato: "#CC4224", mango: "#E3A01A", cinnamon: "#9A5B36",
    avocado: "#6F8F2E", water: "#2A87A3", ink: "#2A1D14",
    ink2: "#6A5544", line: "#E9DDCB", track: "#F5EDE0"
  };
  window.APP_PALETTE = PALETTE;

  /* ---------- Chart.js theme (must run before script.js builds charts) ---------- */
  if (window.Chart) {
    Chart.defaults.font.family = '"Plex Looped","IBM Plex Sans Thai Looped",system-ui,sans-serif';
    Chart.defaults.font.size = 12;
    Chart.defaults.color = PALETTE.ink2;
    Chart.defaults.borderColor = PALETTE.line;
    Chart.defaults.animation.duration = reduceMotion ? 0 : 900;
    Chart.defaults.animation.easing = "easeOutQuart";
    Chart.defaults.plugins.tooltip.backgroundColor = PALETTE.ink;
    Chart.defaults.plugins.tooltip.padding = 10;
    Chart.defaults.plugins.tooltip.cornerRadius = 10;
    Chart.defaults.plugins.tooltip.titleFont = { weight: "600" };
    Chart.defaults.elements.arc.borderWidth = 0;
  }

  /* ---------- helpers ---------- */
  const $ = (s, r = document) => r.querySelector(s);
  const todayKey = () => {
    const d = new Date();
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  };
  const numIn = (t) => {
    const m = String(t || "").replace(/,/g, "").match(/-?\d+(\.\d+)?/);
    return m ? parseFloat(m[0]) : null;
  };
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  };

  /* ---------- Count-up numbers ---------- */
  function countUp(el) {
    if (!el) return;
    let raf = null;
    const fmt = (v, dec, comma) => {
      const s = v.toFixed(dec);
      if (!comma) return s;
      const [a, b] = s.split(".");
      return a.replace(/\B(?=(\d{3})+(?!\d))/g, ",") + (b ? "." + b : "");
    };
    const shown = () => numIn(el.textContent);
    let last = shown();

    new MutationObserver(() => {
      const text = el.textContent;
      if (text === el.__own) return;            // our own frame
      const m = text.match(/-?[\d,]*\d(\.\d+)?/);
      if (!m) { last = null; return; }
      const target = parseFloat(m[0].replace(/,/g, ""));
      const from = last;
      last = target;
      if (from === null || from === target || reduceMotion) return;
      const pre = text.slice(0, m.index), post = text.slice(m.index + m[0].length);
      const dec = (m[1] || "").length ? m[1].length - 1 : 0;
      const comma = m[0].includes(",");
      cancelAnimationFrame(raf);
      const t0 = performance.now(), dur = 750;
      const step = (now) => {
        const p = Math.min(1, (now - t0) / dur);
        const e = 1 - Math.pow(2, -10 * p);
        const out = pre + fmt(from + (target - from) * (p === 1 ? 1 : e), dec, comma) + post;
        el.__own = out;
        el.textContent = out;
        if (p < 1) raf = requestAnimationFrame(step);
        else el.__own = null;
      };
      raf = requestAnimationFrame(step);
    }).observe(el, { childList: true, characterData: true, subtree: true });
  }

  /* ---------- Toast ---------- */
  let toastTimer;
  function toast(msg, icon = "party-popper") {
    let t = $(".toast");
    if (!t) {
      t = document.createElement("div");
      t.className = "toast";
      t.setAttribute("role", "status");
      document.body.appendChild(t);
    }
    t.innerHTML = `<i><svg class="ico"><use href="#i-${icon}"/></svg></i><span></span>`;
    t.querySelector("span").textContent = msg;
    requestAnimationFrame(() => t.classList.add("show"));
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove("show"), 3200);
  }
  window.showToast = toast;

  /* ---------- Confetti (authored: little food-coloured pieces) ---------- */
  function confetti(originX, originY) {
    if (reduceMotion) return;
    const c = document.createElement("canvas");
    c.className = "confetti";
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    c.width = innerWidth * dpr; c.height = innerHeight * dpr;
    document.body.appendChild(c);
    const ctx = c.getContext("2d");
    ctx.scale(dpr, dpr);
    const colors = [PALETTE.tomato, PALETTE.mango, PALETTE.avocado, PALETTE.water, "#F5A04A", "#FFD9A0"];
    const ox = originX ?? innerWidth / 2, oy = originY ?? innerHeight / 3;
    const parts = Array.from({ length: 140 }, () => {
      const a = Math.random() * Math.PI * 2, s = 4 + Math.random() * 9;
      return {
        x: ox, y: oy, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 6,
        r: 3 + Math.random() * 5, rot: Math.random() * 6, vr: (Math.random() - .5) * .3,
        c: colors[(Math.random() * colors.length) | 0], shape: Math.random() < .5 ? 0 : 1
      };
    });
    const t0 = performance.now();
    (function frame(now) {
      const life = (now - t0) / 2400;
      ctx.clearRect(0, 0, innerWidth, innerHeight);
      for (const p of parts) {
        p.vy += .32; p.vx *= .985; p.vy *= .985;
        p.x += p.vx; p.y += p.vy; p.rot += p.vr;
        ctx.save();
        ctx.globalAlpha = Math.max(0, 1 - life);
        ctx.translate(p.x, p.y); ctx.rotate(p.rot);
        ctx.fillStyle = p.c;
        if (p.shape) { ctx.beginPath(); ctx.ellipse(0, 0, p.r, p.r * .62, 0, 0, Math.PI * 2); ctx.fill(); }
        else { ctx.beginPath(); ctx.roundRect(-p.r, -p.r * .45, p.r * 2, p.r * .9, 2); ctx.fill(); }
        ctx.restore();
      }
      if (life < 1) requestAnimationFrame(frame); else c.remove();
    })(t0);
  }
  window.celebrate = (msg, icon) => { confetti(); if (msg) toast(msg, icon); };

  /* ---------- Small water splash when tapping a cup ---------- */
  function splash(x, y) {
    if (reduceMotion) return;
    for (let i = 0; i < 8; i++) {
      const d = document.createElement("span");
      d.className = "tap-burst";
      const a = (i / 8) * Math.PI * 2;
      d.style.left = x + "px"; d.style.top = y + "px";
      d.style.setProperty("--dx", Math.cos(a) * 26 + "px");
      d.style.setProperty("--dy", Math.sin(a) * 26 + "px");
      document.body.appendChild(d);
      setTimeout(() => d.remove(), 650);
    }
  }

  document.addEventListener("DOMContentLoaded", () => {

    /* count-ups on plain-text numbers */
    ["#ringCal", "#diaryCalText", "#diaryWaterLeft", "#waterNow", "#foodCalText",
     "#goalCalText", "#activityCalText", "#streakNow", "#weightDisplay",
     "#breakfastCal", "#lunchCal", "#dinnerCal", "#snackCal"].forEach((s) => countUp($(s)));

    /* ---------- Nav active state + scroll to top on page change ---------- */
    if (typeof window.showPage === "function") {
      const orig = window.showPage;
      window.showPage = function (id) {
        const r = orig.apply(this, arguments);
        document.querySelectorAll(".nav-btn").forEach((b) => b.classList.toggle("active", b.dataset.page === id));
        window.scrollTo({ top: 0, behavior: reduceMotion ? "auto" : "smooth" });
        return r;
      };
    }

    /* ---------- Quick menu: rotate the + and close on backdrop tap ---------- */
    const quick = $("#quickMenu");
    if (quick) {
      new MutationObserver(() => {
        document.body.classList.toggle("quick-open", quick.style.display === "flex");
      }).observe(quick, { attributes: true, attributeFilter: ["style"] });
      quick.addEventListener("click", (e) => { if (e.target === quick) quick.style.display = "none"; });
    }

    /* close popups by tapping the dim backdrop or pressing Esc */
    document.addEventListener("click", (e) => {
      if (e.target.classList && e.target.classList.contains("popup")) e.target.style.display = "none";
    });
    document.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      document.querySelectorAll(".popup").forEach((p) => { if (p.style.display === "flex") p.style.display = "none"; });
      if (quick && quick.style.display === "flex") quick.style.display = "none";
      const ai = $("#aiPage");
      if (ai && ai.style.display === "flex" && typeof window.closeAI === "function") window.closeAI();
    });

    /* ---------- Water meter + goal celebration ---------- */
    const waterNowEl = $("#waterNow"), waterGoalEl = $("#waterGoal"), meter = $("#waterMeterFill");
    let userTapped = false;
    function syncWater(fromUser) {
      let cur = null, goal = null;
      try { cur = waterNow; } catch (e) { cur = numIn(waterNowEl && waterNowEl.textContent); }   // lexical globals from script.js
      try { goal = waterGoal; } catch (e) { goal = numIn(waterGoalEl && waterGoalEl.textContent); }
      if (cur == null || !goal) return;
      if (meter) meter.style.width = Math.min(100, (cur / goal) * 100) + "%";
      const key = "celebrated_water_" + todayKey();
      if (fromUser && cur >= goal && !store.get(key)) {
        store.set(key, "1");
        celebrate("ดื่มน้ำครบเป้าหมายวันนี้แล้ว เก่งมาก!", "glass-water");
      }
    }
    if (waterNowEl) {
      new MutationObserver(() => { if (!waterNowEl.__own) syncWater(userTapped); })
        .observe(waterNowEl, { childList: true, characterData: true, subtree: true });
    }
    document.addEventListener("click", (e) => {
      const cup = e.target.closest && e.target.closest(".cups span");
      if (!cup) return;
      userTapped = true;
      const wasFilled = cup.classList.contains("fill");
      setTimeout(() => {
        if (!wasFilled && cup.classList.contains("fill")) splash(e.clientX, e.clientY);
        syncWater(true);
        userTapped = false;
      }, 30);
    }, true);
    setTimeout(() => syncWater(false), 300);

    /* ---------- Calorie ring turns deeper red when over goal ---------- */
    const ringCal = $("#ringCal");
    if (ringCal) {
      const check = () => { const v = numIn(ringCal.__own ? null : ringCal.textContent); if (v !== null) ringCal.closest(".ring").classList.toggle("over", v < 0); };
      new MutationObserver(check).observe(ringCal, { childList: true, characterData: true, subtree: true });
      check();
    }

    /* hide the round-cap dot when a ring is at zero */
    ["#calRing", "#diaryCalRing", "#diaryWaterRing"].forEach((sel) => {
      const c = $(sel); if (!c) return;
      const chk = () => {
        const off = parseFloat(c.getAttribute("stroke-dashoffset") || c.style.strokeDashoffset || 0);
        const len = parseFloat(c.getAttribute("stroke-dasharray") || 0);
        c.classList.toggle("ring-zero", len > 0 && off >= len - 0.5);
      };
      new MutationObserver(chk).observe(c, { attributes: true, attributeFilter: ["stroke-dashoffset", "style"] });
      chk();
    });

    /* ---------- Streak milestones ---------- */
    const streakEl = $("#streakNow");
    if (streakEl) {
      new MutationObserver(() => {
        if (streakEl.__own) return;
        const v = numIn(streakEl.textContent);
        const prev = parseInt(store.get("streak_seen") || "0", 10);
        if (v != null && v > prev) {
          store.set("streak_seen", String(v));
          if (prev > 0) {
            if (v % 7 === 0) celebrate(`ครบ ${v} วันติดต่อกัน! สุดยอด`, "trophy");
            else toast(`บันทึกต่อเนื่อง ${v} วันแล้ว`, "flame");
          }
        }
      }).observe(streakEl, { childList: true, characterData: true, subtree: true });
    }

    /* ---------- AI chat: suggestions ---------- */
    const suggest = $("#aiSuggest"), aiInput = $("#aiInput");
    if (suggest && aiInput) {
      suggest.addEventListener("click", (e) => {
        const b = e.target.closest("button");
        if (!b) return;
        aiInput.value = b.textContent.trim();
        if (typeof window.sendAI === "function") window.sendAI();
      });
    }
    if (typeof window.openAI === "function") {
      const o = window.openAI;
      window.openAI = function () {
        const r = o.apply(this, arguments);
        if (aiInput && matchMedia("(pointer:fine)").matches) setTimeout(() => aiInput.focus(), 250);
        return r;
      };
    }
  });
})();
