/* =========================================================
   sw.js — service worker ของแอป (ทำให้ติดตั้งได้ + เปิดเร็ว + เปิดได้ตอนเน็ตหลุด)
   - ไฟล์หน้าเว็บ ฟอนต์ รูป: ใช้ของในเครื่องก่อน แล้วอัปเดตเบื้องหลัง (stale-while-revalidate)
   - หน้า HTML: ขอจากเน็ตก่อน ถ้าไม่มีเน็ตค่อยใช้ของที่เก็บไว้
   - /api/* และ /auth/*: ไม่เก็บเลย ข้อมูลผู้ใช้ต้องสดเสมอ (ตอนออฟไลน์ sync.js จะเก็บไว้ส่งทีหลัง)
   แก้ไฟล์หน้าเว็บแล้ว ผู้ใช้จะได้ของใหม่ในการเปิดครั้งถัดไปเอง ไม่ต้องเปลี่ยน VERSION
   เปลี่ยน VERSION เฉพาะตอนอยากล้างแคชทั้งหมด
========================================================= */
const VERSION = "v1";
const CACHE = "meal-planner-" + VERSION;

const SHELL = [
  "/", "/style.css", "/manifest.webmanifest",
  "/enhance.js", "/sync.js", "/script.js", "/nutrition.js", "/planner.js", "/scan.js",
  "/diary.js", "/insights.js", "/foods.js", "/pwa.js", "/summary.js", "/account.js",
  "/vendor/chart.umd.min.js", "/vendor/marked.umd.js", "/vendor/flatpickr.min.js",
  "/vendor/flatpickr.min.css", "/vendor/flatpickr-th.js",
  "/icons/icon-192.png", "/icons/apple-touch-icon.png",
  "/fonts/ibm-plex-sans-thai-thai-400-normal.woff2", "/fonts/ibm-plex-sans-thai-latin-400-normal.woff2",
  "/fonts/ibm-plex-sans-thai-thai-500-normal.woff2", "/fonts/ibm-plex-sans-thai-thai-600-normal.woff2",
  "/fonts/noto-serif-thai-thai-700-normal.woff2", "/fonts/noto-serif-thai-latin-700-normal.woff2",
  "/img/login.jpg", "/img/dashboard.jpg"
];

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // ทีละไฟล์: ไฟล์ไหนหาย (เช่นรูปยังไม่ได้โหลด) ไม่ทำให้ติดตั้งล้มทั้งหมด
    await Promise.all(SHELL.map((url) => cache.add(url).catch(() => {})));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key !== CACHE) await caches.delete(key);
    await self.clients.claim();
  })());
});

async function staleWhileRevalidate(request) {
  const cache = await caches.open(CACHE);
  const cached = await cache.match(request, { ignoreSearch: true });
  const network = fetch(request)
    .then((res) => {
      if (res && (res.ok || res.type === "opaque")) cache.put(request, res.clone());
      return res;
    })
    .catch(() => null);
  return cached || (await network) || Response.error();
}

async function networkFirst(request) {
  const cache = await caches.open(CACHE);
  try {
    const res = await fetch(request);
    if (res.ok) cache.put("/", res.clone());
    return res;
  } catch {
    return (await cache.match("/")) || Response.error();
  }
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  if (url.origin === self.location.origin) {
    if (/^\/(api|auth|healthz)(\/|$)/.test(url.pathname)) return;   // ไม่ยุ่งกับข้อมูลผู้ใช้
    if (req.mode === "navigate") return event.respondWith(networkFirst(req));
    return event.respondWith(staleWhileRevalidate(req));
  }
});
