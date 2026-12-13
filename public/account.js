/* =========================================================
   account.js — ดาวน์โหลดข้อมูลของฉัน / ลบบัญชี
   (สิทธิ์ของเจ้าของข้อมูล: ขอสำเนาข้อมูล และขอให้ลบข้อมูล)
========================================================= */
(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const CONFIRM_WORD = "ลบบัญชี";

  /* ---------- ดาวน์โหลดข้อมูลของฉัน (ไฟล์ JSON) ---------- */
  window.downloadMyData = async function () {
    try {
      if (window.syncFlush) await syncFlush();          // ส่งที่ค้างก่อน ไฟล์จะได้ครบ
      const res = await authFetch("/api/account/export");
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "ดาวน์โหลดไม่สำเร็จ");
      const blob = await res.blob();
      const name = (/filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") || "") || [, "meal-planner-data.json"])[1];
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      if (window.showToast) showToast("ดาวน์โหลดข้อมูลแล้ว", "check");
    } catch (e) {
      if (e.message === "unauthorized") return;
      if (window.showToast) showToast(e.message === "Failed to fetch" ? "เชื่อมต่อเซิร์ฟเวอร์ไม่ได้" : e.message, "x");
    }
  };

  /* ---------- ลบบัญชี ---------- */
  window.openDeleteAccount = function () {
    $("deleteConfirm").value = "";
    $("deleteError").textContent = "";
    $("deleteBtn").disabled = true;
    $("deleteAccount").style.display = "flex";
    setTimeout(() => $("deleteConfirm").focus(), 50);
  };

  window.closeDeleteAccount = function () {
    $("deleteAccount").style.display = "none";
  };

  async function deleteAccount() {
    const btn = $("deleteBtn");
    btn.disabled = true;
    btn.textContent = "กำลังลบ…";
    $("deleteError").textContent = "";
    try {
      const res = await authFetch("/api/account", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirm: CONFIRM_WORD })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "ลบบัญชีไม่สำเร็จ");
      localStorage.clear();                                  // ล้างสำเนาในเครื่องด้วย
      alert("ลบบัญชีและข้อมูลทั้งหมดเรียบร้อยแล้ว");
      location.replace("/");
    } catch (e) {
      if (e.message === "unauthorized") return;
      $("deleteError").textContent = e.message === "Failed to fetch" ? "เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ ลองใหม่อีกครั้ง" : e.message;
      btn.textContent = "ลบบัญชีถาวร";
      btn.disabled = $("deleteConfirm").value.trim() !== CONFIRM_WORD;
    }
  }

  document.addEventListener("DOMContentLoaded", () => {
    const input = $("deleteConfirm");
    if (!input) return;
    input.addEventListener("input", () => {
      $("deleteBtn").disabled = input.value.trim() !== CONFIRM_WORD;
    });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !$("deleteBtn").disabled) deleteAccount();
    });
    $("deleteBtn").addEventListener("click", deleteAccount);
  });
})();
