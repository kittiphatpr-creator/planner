/* =========================================================
   pwa.js — ลงทะเบียน service worker + ปุ่ม "ติดตั้งแอป"
   - Android / Chrome / Edge: ใช้หน้าต่างติดตั้งของเบราว์เซอร์ (beforeinstallprompt)
   - iPhone / iPad (Safari): ไม่มีปุ่มติดตั้งอัตโนมัติ → แสดงวิธีกด แชร์ → เพิ่มไปยังหน้าจอโฮม
   - เปิดจากไอคอนบนหน้าจอแล้ว → ซ่อนปุ่ม
========================================================= */
(function () {
  "use strict";

  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("/sw.js").catch((e) => console.log("SW register failed:", e.message));
    });
  }

  const standalone = () =>
    window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;
  const isIOS = () =>
    /iphone|ipad|ipod/i.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);   // iPad รุ่นใหม่บอกตัวเองว่าเป็น Mac

  let deferred = null;   // event ติดตั้งที่เบราว์เซอร์ให้มา เก็บไว้ใช้ตอนผู้ใช้กดปุ่ม

  function updateButton() {
    const item = document.getElementById("installApp");
    if (!item) return;
    item.hidden = standalone() || !(deferred || isIOS());
  }

  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();   // ไม่ให้แถบติดตั้งเด้งเอง ให้ผู้ใช้กดจากเมนูบัญชี
    deferred = e;
    updateButton();
  });

  window.addEventListener("appinstalled", () => {
    deferred = null;
    updateButton();
    if (window.showToast) showToast("ติดตั้งแอปแล้ว เปิดได้จากไอคอนบนหน้าจอ", "check");
  });

  window.installApp = async function () {
    if (deferred) {
      deferred.prompt();
      await deferred.userChoice.catch(() => null);
      deferred = null;
      updateButton();
      return;
    }
    if (isIOS()) document.getElementById("iosInstall").style.display = "flex";
  };

  window.closeIosInstall = function () {
    document.getElementById("iosInstall").style.display = "none";
  };

  /* shortcut จากไอคอนแอป (กดค้างที่ไอคอน → สแกน / แผนมื้อ) */
  function runShortcut() {
    const action = new URLSearchParams(location.search).get("action");
    if (!action || !localStorage.getItem("authToken")) return;
    history.replaceState(null, "", "/");
    setTimeout(() => {
      if (action === "scan" && typeof openCamera === "function") openCamera();
      if (action === "plan" && typeof openPlan === "function") openPlan();
    }, 600);
  }

  document.addEventListener("DOMContentLoaded", () => {
    document.documentElement.classList.toggle("is-standalone", standalone());
    updateButton();
    runShortcut();
  });
})();
