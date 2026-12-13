const express = require("express");
require("dotenv").config();
const cors = require("cors");
const fetch = require("node-fetch");
const bcrypt = require("bcrypt");
const crypto = require("crypto");
const path = require("path");
const Nutrition = require("./public/nutrition.js");   // ใช้ไฟล์เดียวกับหน้าเว็บ
const { createStore, similarity, MEALS } = require("./store.js");
const Stats = require("./stats.js");
const { FOOD_SYSTEM, FOOD_USER, FOOD_MAX_TOKENS } = require("./prompts.js");

const app = express();
app.set("trust proxy", 1); // อยู่หลัง proxy (เช่น Vercel) จะได้รู้ว่าเป็น https

app.use(cors());
app.use(express.json({ limit: "15mb" })); // รูปอาหารส่งมาเป็น base64

/* ======================================
   STATIC — ไฟล์หน้าเว็บทั้งหมดอยู่ในโฟลเดอร์ public/
   - บน Vercel: CDN เสิร์ฟ public/ ให้เอง (express.static ถูกข้าม)
   - ในเครื่อง: express.static ด้านล่างเสิร์ฟให้
   ไฟล์นอก public/ (users.json, .env, server.js) จึงไม่มีทางถูกเปิดจากเว็บ
====================================== */
app.use(express.static(path.join(__dirname, "public"), {
  setHeaders(res, file) {
    if (/sw\.js$|\.html$|manifest\.webmanifest$/.test(file)) res.setHeader("Cache-Control", "no-cache");
    else if (/[\\/](fonts|icons)[\\/]/.test(file)) res.setHeader("Cache-Control", "public, max-age=2592000, immutable");
  }
}));
app.get("/healthz", (req, res) => res.json({ ok: true, data: store.kind }));

/* ======================================
   CONFIG
====================================== */
const API_KEY = (process.env.OPENROUTER_API_KEY || "").trim().replace(/^["']|["']$/g, "");
const KEY_OK = /^sk-or-[\x21-\x7e]+$/.test(API_KEY);
const AI_BASE_URL = (process.env.AI_BASE_URL || "https://openrouter.ai/api/v1").replace(/\/$/, "");
const AI_MODEL = process.env.AI_MODEL || "openai/gpt-4o-mini";
const PORT = process.env.PORT || 3000;

if (!KEY_OK) {
  console.warn("⚠️  ยังไม่ได้ตั้ง OPENROUTER_API_KEY ในไฟล์ .env — ฟีเจอร์ AI จะใช้ไม่ได้");
}
const NO_KEY_MSG = "ยังไม่ได้ตั้ง OPENROUTER_API_KEY ในไฟล์ .env (หรือคีย์ไม่ถูกรูปแบบ) — แก้แล้วปิด/เปิด start.bat ใหม่";

/** เรียก chat completions แล้วคืน { text } หรือ { error } */
async function callAI(messages, opts = {}) {
  const response = await fetch(`${AI_BASE_URL}/chat/completions`, {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${API_KEY}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ model: AI_MODEL, messages, ...opts })
  });
  const rawText = await response.text();
  let data;
  try { data = JSON.parse(rawText); }
  catch { return { error: "HTTP " + response.status + ": " + rawText.slice(0, 200) }; }
  if (!data.choices) {
    return { error: (data.error && (data.error.message || data.error)) || "unknown", raw: data };
  }
  return { text: data.choices[0].message.content || "" };
}

/** ตัด ```json ... ``` แล้ว parse */
function parseJSON(text) {
  const clean = String(text).replace(/```json/gi, "").replace(/```/g, "").trim();
  return JSON.parse(clean);
}

/* ======================================
   USERS + SESSIONS
   เก็บใน Supabase ถ้าตั้ง SUPABASE_URL + SUPABASE_SECRET_KEY ไว้ ไม่งั้นใช้ users.json
====================================== */
const store = createStore();

/* เชื่อมฐานข้อมูลครั้งแรกที่มี request (บน Vercel ไม่มีจังหวะ "เปิดเซิร์ฟเวอร์" ให้รอ) */
let storeReady = null;
function ensureStore() {
  if (process.env.VERCEL && store.kind !== "supabase") {
    return Promise.reject(new Error("บน Vercel ต้องตั้ง SUPABASE_URL และ SUPABASE_SECRET_KEY ใน Environment Variables"));
  }
  return (storeReady ||= store.init().catch((e) => { storeReady = null; throw e; }));
}
app.use(async (req, res, next) => {
  try {
    await ensureStore();
    next();
  } catch (err) {
    console.error("DB NOT READY:", err.message);
    res.status(503).json({ error: "ฐานข้อมูลยังไม่พร้อม: " + err.message });
  }
});
const SALT_ROUNDS = 10;
const MAX_SESSIONS = 5;

const sha256 = (t) => crypto.createHash("sha256").update(t).digest("hex");

/** สร้าง token ใหม่ให้ user (เก็บแค่ hash) */
function issueToken(user) {
  const token = crypto.randomBytes(32).toString("hex");
  user.sessions = [sha256(token), ...(user.sessions || [])].slice(0, MAX_SESSIONS);
  return token;
}

/** middleware: ต้องมี Authorization: Bearer <token> */
async function requireAuth(req, res, next) {
  try {
    const m = /^Bearer ([a-f0-9]{64})$/.exec(req.get("Authorization") || "");
    if (!m) return res.status(401).json({ error: "กรุณาเข้าสู่ระบบใหม่" });
    const h = sha256(m[1]);
    const user = await store.findBySession(h);
    if (!user) return res.status(401).json({ error: "กรุณาเข้าสู่ระบบใหม่" });
    req.user = user;
    req.tokenHash = h;
    next();
  } catch (err) {
    console.log("AUTH ERROR:", err);
    res.status(500).json({ error: "ฐานข้อมูลมีปัญหา ลองใหม่อีกครั้ง" });
  }
}

/* ===========================
   RATE LIMIT — จำกัดจำนวนครั้งต่อช่วงเวลา
   ตัวนับเก็บในฐานข้อมูล (บน Vercel แต่ละ request อาจไปคนละเครื่อง เก็บในหน่วยความจำไม่ได้)
   ถ้าฐานข้อมูลนับไม่ได้ ปล่อยผ่าน (fail open) ไม่ให้แอปใช้ไม่ได้ทั้งหมด
=========================== */
const clientIp = (req) => String(req.get("x-real-ip") || req.ip || "unknown").slice(0, 64);

function waitText(sec) {
  if (sec < 90) return `${sec} วินาที`;
  if (sec < 5400) return `${Math.ceil(sec / 60)} นาที`;
  return `${Math.ceil(sec / 3600)} ชั่วโมง`;
}

/**
 * @param rules [{ name, windowSec, max, key: (req) => string, message }]
 *   ทุกกฎต้องผ่าน ถ้าข้อใดเกิน → 429
 */
function rateLimit(rules, onLimit) {
  return async (req, res, next) => {
    for (const r of rules) {
      let out;
      try {
        out = await store.hit(`${r.name}:${r.key(req)}`, r.windowSec);
      } catch (err) {
        console.log("RATE LIMIT ERROR:", err.message);
        continue;
      }
      if (out.hits > r.max) {
        const retry = Math.max(1, Math.ceil((out.resetAt - Date.now()) / 1000));
        const msg = `${r.message} ลองใหม่ในอีก ${waitText(retry)}`;
        res.set("Retry-After", String(retry));
        if (onLimit) return onLimit(req, res, msg);
        return res.status(429).json({ error: msg, message: msg, success: false });
      }
    }
    next();
  };
}

const byIp = (req) => clientIp(req);
const byUser = (req) => req.user.username;
const MIN = 60, HOUR = 3600, DAY = 86400;

const limitLogin = rateLimit([
  { name: "login-user", windowSec: 15 * MIN, max: 10, message: "ลองเข้าสู่ระบบบ่อยเกินไป",
    key: (req) => clientIp(req) + "|" + String((req.body || {}).username || "").toLowerCase().slice(0, 60) },
  { name: "login-ip", windowSec: 15 * MIN, max: 60, key: byIp, message: "มีการเข้าสู่ระบบจากเครือข่ายนี้บ่อยเกินไป" }
]);
const limitRegister = rateLimit([
  { name: "register-ip", windowSec: HOUR, max: 10, key: byIp, message: "สมัครสมาชิกจากเครือข่ายนี้บ่อยเกินไป" }
]);
const limitGoogle = rateLimit([
  { name: "google-ip", windowSec: 15 * MIN, max: 30, key: byIp, message: "ลองเข้าสู่ระบบด้วย Google บ่อยเกินไป" }
], (req, res) => res.redirect("/#auth_error=rate_limited"));   // เปิดจากลิงก์ในเบราว์เซอร์ → กลับหน้า login พร้อมข้อความ
/** ใช้หลัง requireAuth: จำกัดต่อบัญชีต่อ endpoint + รวมทุก AI ต่อวัน (ต่อบัญชีและต่อเครือข่าย) */
function limitAI(name, perHour) {
  return rateLimit([
    { name: "ai-" + name, windowSec: HOUR, max: perHour, key: byUser, message: "ใช้ AI ส่วนนี้ครบจำนวนต่อชั่วโมงแล้ว" },
    { name: "ai-day-user", windowSec: DAY, max: 300, key: byUser, message: "ใช้ AI ครบจำนวนต่อวันของบัญชีนี้แล้ว" },
    { name: "ai-day-ip", windowSec: DAY, max: 600, key: byIp, message: "ใช้ AI จากเครือข่ายนี้ครบจำนวนต่อวันแล้ว" }
  ]);
}

const publicUser = (u) => ({
  username: u.username,
  name: u.name || u.username,
  email: u.email,
  profile: u.profile || null,
  goals: u.goals || null
});

/* ===========================
   REGISTER
=========================== */
app.post("/api/register", limitRegister, async (req, res) => {
  try {
    const { username, password, email, consent } = req.body || {};

    if (!username || !password || !email) {
      return res.json({ message: "กรอกข้อมูลให้ครบ" });
    }
    if (consent !== true) {
      return res.json({ message: "กรุณาอ่านและยอมรับนโยบายความเป็นส่วนตัวก่อนสมัคร" });
    }
    if (String(password).length < 4) {
      return res.json({ message: "รหัสผ่านต้องมีอย่างน้อย 4 ตัวอักษร" });
    }

    if (String(username).startsWith("google:")) {
      return res.json({ message: "ชื่อผู้ใช้นี้ใช้ไม่ได้" });
    }
    if (await store.findByUsername(String(username).slice(0, 60))) {
      return res.json({ message: "ชื่อผู้ใช้ซ้ำ" });
    }

    const user = {
      username: String(username).slice(0, 60),
      passwordHash: await bcrypt.hash(String(password), SALT_ROUNDS),
      email: String(email).slice(0, 120),
      consentAt: new Date().toISOString()      // เวลาที่ยอมรับนโยบายความเป็นส่วนตัว
    };
    const token = issueToken(user);
    try {
      await store.insert(user);
    } catch (e) {
      if (e.code === 11000) return res.json({ message: "ชื่อผู้ใช้ซ้ำ" });
      throw e;
    }

    res.json({ message: "สมัครสำเร็จ", email: user.email, token, user: publicUser(user) });
  } catch (err) {
    console.log("REGISTER ERROR:", err);
    res.status(500).json({ message: "สมัครไม่สำเร็จ ลองใหม่อีกครั้ง" });
  }
});

/* ===========================
   LOGIN WITH GOOGLE (OAuth 2.0 authorization code)
   1) /auth/google            → ส่งผู้ใช้ไปหน้าเลือกบัญชีของ Google
   2) /auth/google/callback   → Google ส่ง code กลับมา → แลกเป็น id_token
   3) สร้าง/หา user แล้วส่ง token กลับหน้าเว็บผ่าน #fragment
      (fragment ไม่ถูกส่งไป server และไม่อยู่ใน log)
   ต้องตั้ง GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET ใน .env
=========================== */
const GOOGLE_AUTH_URL = process.env.GOOGLE_AUTH_URL || "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = process.env.GOOGLE_TOKEN_URL || "https://oauth2.googleapis.com/token";
const googleReady = () => !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);

function googleRedirectUri(req) {
  return process.env.GOOGLE_REDIRECT_URI || `${req.protocol}://${req.get("host")}/auth/google/callback`;
}

function readCookie(req, name) {
  const m = new RegExp("(?:^|;\\s*)" + name + "=([^;]*)").exec(req.get("Cookie") || "");
  return m ? decodeURIComponent(m[1]) : "";
}

const stateCookie = (req, value, maxAge) =>
  `g_state=${value}; Path=/auth/google; HttpOnly; SameSite=Lax; Max-Age=${maxAge}` +
  (req.secure ? "; Secure" : "");

app.get("/auth/google", limitGoogle, (req, res) => {
  if (!googleReady()) return res.redirect("/#auth_error=google_not_configured");
  const state = crypto.randomBytes(16).toString("hex");
  res.setHeader("Set-Cookie", stateCookie(req, state, 600));
  const q = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID,
    redirect_uri: googleRedirectUri(req),
    response_type: "code",
    scope: "openid email profile",
    state,
    prompt: "select_account"
  });
  res.redirect(`${GOOGLE_AUTH_URL}?${q}`);
});

app.get("/auth/google/callback", async (req, res) => {
  const fail = (why) => {
    res.setHeader("Set-Cookie", stateCookie(req, "", 0));
    res.redirect("/#auth_error=" + why);
  };
  try {
    if (!googleReady()) return fail("google_not_configured");
    if (req.query.error) return fail("google_cancelled");          // ผู้ใช้กดยกเลิก
    const expected = readCookie(req, "g_state");
    if (!expected || req.query.state !== expected) return fail("google_state");
    if (!req.query.code) return fail("google_failed");

    const r = await fetch(GOOGLE_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code: String(req.query.code),
        client_id: process.env.GOOGLE_CLIENT_ID,
        client_secret: process.env.GOOGLE_CLIENT_SECRET,
        redirect_uri: googleRedirectUri(req),
        grant_type: "authorization_code"
      }).toString()
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok || !data.id_token) {
      console.log("GOOGLE TOKEN ERROR:", r.status, data.error, data.error_description);
      return fail("google_failed");
    }

    // id_token มาจาก Google โดยตรงผ่าน HTTPS จึงอ่าน payload ได้เลย แต่ยังเช็ก aud/iss/exp
    const claims = JSON.parse(Buffer.from(data.id_token.split(".")[1], "base64url").toString());
    const issOk = ["accounts.google.com", "https://accounts.google.com"].includes(claims.iss);
    if (claims.aud !== process.env.GOOGLE_CLIENT_ID || !issOk || claims.exp * 1000 < Date.now() || !claims.sub) {
      return fail("google_failed");
    }
    if (claims.email && claims.email_verified === false) return fail("google_unverified");

    const username = "google:" + claims.sub;
    let user = await store.findByUsername(username);
    const isNew = !user;
    // ปุ่ม Google มีข้อความแจ้งว่าการเข้าสู่ระบบถือว่ายอมรับนโยบายความเป็นส่วนตัว
    if (isNew) user = { username, googleSub: claims.sub, consentAt: new Date().toISOString() };
    user.email = String(claims.email || "").slice(0, 120);
    user.name = String(claims.name || claims.email || "ผู้ใช้ Google").slice(0, 80);
    const token = issueToken(user);
    if (isNew) await store.insert(user); else await store.update(user);

    res.setHeader("Set-Cookie", stateCookie(req, "", 0));
    res.redirect("/#gtoken=" + token);
  } catch (err) {
    console.log("GOOGLE LOGIN ERROR:", err);
    fail("google_failed");
  }
});

/* ===========================
   LOGIN
=========================== */
app.post("/api/login", limitLogin, async (req, res) => {
  try {
    const { username, password } = req.body || {};
    if (!username || !password) return res.json({ success: false });

    const user = await store.findByUsername(String(username));
    if (!user) return res.json({ success: false });

    let ok = false;
    if (user.passwordHash) {
      ok = await bcrypt.compare(String(password), user.passwordHash);
    } else if (user.password !== undefined) {
      // บัญชีเก่าที่เก็บรหัสแบบข้อความธรรมดา: ตรวจแล้วแปลงเป็น hash ทันที
      ok = user.password === String(password);
      if (ok) {
        user.passwordHash = await bcrypt.hash(String(password), SALT_ROUNDS);
        delete user.password;
      }
    }
    if (!ok) return res.json({ success: false });

    const token = issueToken(user);
    await store.update(user);
    res.json({ success: true, email: user.email, token, user: publicUser(user) });
  } catch (err) {
    console.log("LOGIN ERROR:", err);
    res.status(500).json({ success: false });
  }
});

app.post("/api/logout", requireAuth, async (req, res) => {
  req.user.sessions = (req.user.sessions || []).filter(h => h !== req.tokenHash);
  await store.update(req.user);
  res.json({ ok: true });
});

/* ===========================
   PROFILE + GOALS
=========================== */
app.get("/api/profile", requireAuth, (req, res) => {
  res.json(publicUser(req.user));
});

app.post("/api/profile", requireAuth, async (req, res) => {
  const v = Nutrition.validate(req.body && req.body.profile);
  if (!v.ok) return res.status(400).json({ error: v.errors.join(", ") });

  const goals = Nutrition.calc(v.profile);
  req.user.profile = { ...v.profile, updatedAt: new Date().toISOString() };
  req.user.goals = goals;
  try {
    await store.update(req.user);
  } catch (err) {
    console.log("PROFILE SAVE ERROR:", err);
    return res.status(500).json({ error: "บันทึกโปรไฟล์ไม่สำเร็จ" });
  }
  res.json(publicUser(req.user));
});

/* ======================================
   AI CHAT — รู้บริบทของผู้ใช้วันนี้
====================================== */
const num = (v) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? n : 0;
};
const MEAL_TH = { breakfast: "อาหารเช้า", lunch: "อาหารกลางวัน", dinner: "อาหารเย็น", snack: "อาหารว่าง" };
const cleanName = (s) => String(s || "").replace(/[\u0000-\u001f<>]/g, " ").trim().slice(0, 60);

/** สร้างข้อความบริบทจากโปรไฟล์ (ฝั่ง server) + สรุปวันนี้ (ส่งมาจากเครื่องผู้ใช้) */
function buildContext(user, ctx) {
  const lines = [];
  const p = user.profile, g = user.goals;
  if (p && g) {
    lines.push(`ผู้ใช้: ${p.sex === "male" ? "ชาย" : "หญิง"} อายุ ${p.age} ปี สูง ${p.height} ซม. หนัก ${p.weight} กก. (BMI ${g.bmi})`);
    lines.push(`เป้าหมาย: ${Nutrition.GOALS[p.goal].label}, ระดับกิจกรรม: ${Nutrition.ACTIVITY[p.activity].label}`);
    if (p.restrictions.length || p.notes) {
      lines.push(`ข้อจำกัดอาหาร: ${[...p.restrictions.map(r => Nutrition.RESTRICTIONS[r]), p.notes].filter(Boolean).join(", ")}`);
    }
  }
  if (ctx && typeof ctx === "object") {
    const goal = ctx.goals || {}, eaten = ctx.eaten || {};
    lines.push(`เป้าต่อวัน: ${num(goal.calories)} kcal, คาร์บ ${num(goal.carbs)} g, โปรตีน ${num(goal.protein)} g, ไขมัน ${num(goal.fat)} g`);
    lines.push(`กินไปแล้ววันนี้: ${num(eaten.calories)} kcal, คาร์บ ${num(eaten.carbs)} g, โปรตีน ${num(eaten.protein)} g, ไขมัน ${num(eaten.fat)} g`);
    lines.push(`เหลือวันนี้: ${num(goal.calories) - num(eaten.calories)} kcal, โปรตีนยังขาด ${Math.max(0, num(goal.protein) - num(eaten.protein))} g`);
    if (ctx.meals && typeof ctx.meals === "object") {
      for (const k of Object.keys(MEAL_TH)) {
        const list = Array.isArray(ctx.meals[k]) ? ctx.meals[k].slice(0, 8).map(cleanName).filter(Boolean) : [];
        lines.push(`${MEAL_TH[k]}: ${list.length ? list.join(", ") : "ยังไม่ได้บันทึก"}`);
      }
    }
    if (ctx.water) lines.push(`ดื่มน้ำแล้ว ${num(ctx.water.now)} จาก ${num(ctx.water.goal)} มล.`);
  }
  return lines.join("\n");
}

app.post("/api/ai", requireAuth, limitAI("chat", 60), async (req, res) => {
  try {
    const message = String((req.body && req.body.message) || "").slice(0, 2000);
    if (!message) return res.json({ reply: "พิมพ์คำถามก่อนนะ" });
    if (!KEY_OK) return res.json({ reply: NO_KEY_MSG });

    const context = buildContext(req.user, req.body.context);
    const system = "คุณคือผู้ช่วยด้านอาหารและโภชนาการ ตอบเป็นภาษาไทย กระชับ ใช้ตัวเลขจริงจากข้อมูลผู้ใช้ด้านล่างเมื่อเกี่ยวข้อง " +
      "แนะนำอาหารไทยที่หาได้ทั่วไป เคารพข้อจำกัดอาหารของผู้ใช้เสมอ และไม่ให้คำแนะนำทางการแพทย์แทนแพทย์" +
      (context ? "\n\nข้อมูลผู้ใช้ (ใช้ประกอบคำตอบ):\n" + context : "");

    const r = await callAI([
      { role: "system", content: system },
      { role: "user", content: message }
    ]);
    if (r.error) return res.json({ reply: "AI API error: " + r.error });
    res.json({ reply: r.text });
  } catch (err) {
    console.log("AI CHAT ERROR:", err);
    res.json({ reply: "AI server error: " + err.message });
  }
});

/* ======================================
   AI MEAL PLAN
   body: { targets:{calories,carbs,protein,fat}, meals:["lunch","dinner"],
           exclude:["ชื่อเมนูที่ไม่เอา"], context }
====================================== */
const MEAL_SHARE = { breakfast: 0.25, lunch: 0.35, dinner: 0.3, snack: 0.1 };

function validatePlan(plan, wantMeals) {
  if (!plan || !Array.isArray(plan.meals)) return { ok: false, reason: "ไม่มี meals" };
  const out = [];
  for (const m of plan.meals) {
    if (!m || !MEAL_TH[m.meal] || !wantMeals.includes(m.meal)) continue;
    const item = {
      meal: m.meal,
      name: cleanName(m.name),
      description: String(m.description || "").replace(/[<>]/g, "").trim().slice(0, 160),
      calories: num(m.calories),
      carbs: num(m.carbs),
      protein: num(m.protein),
      fat: num(m.fat)
    };
    if (!item.name || item.calories <= 0) continue;
    out.push(item);
  }
  const missing = wantMeals.filter(k => !out.some(m => m.meal === k));
  if (missing.length) return { ok: false, reason: "ขาดมื้อ " + missing.map(k => MEAL_TH[k]).join(", "), meals: out };
  // เอามื้อละ 1 เมนูตามลำดับที่ขอ
  const meals = wantMeals.map(k => out.find(m => m.meal === k));
  return { ok: true, meals };
}

app.post("/api/meal-plan", requireAuth, limitAI("plan", 30), async (req, res) => {
  try {
    if (!KEY_OK) return res.status(503).json({ error: NO_KEY_MSG });

    const body = req.body || {};
    const wantMeals = (Array.isArray(body.meals) ? body.meals : []).filter(k => MEAL_TH[k]);
    const uniqMeals = [...new Set(wantMeals)];
    if (!uniqMeals.length) return res.status(400).json({ error: "ไม่มีมื้อที่ต้องวางแผน" });

    const t = body.targets || {};
    const target = {
      calories: num(t.calories), carbs: num(t.carbs),
      protein: num(t.protein), fat: num(t.fat)
    };
    if (target.calories < 150) return res.status(400).json({ error: "แคลอรีที่เหลือน้อยเกินไปสำหรับวางแผนมื้อ" });

    // แบ่งแคลอรีตามสัดส่วนมื้อ
    const shareSum = uniqMeals.reduce((s, k) => s + MEAL_SHARE[k], 0);
    const perMeal = uniqMeals.map(k => `- ${k} (${MEAL_TH[k]}): ประมาณ ${Math.round(target.calories * MEAL_SHARE[k] / shareSum)} kcal`).join("\n");
    const exclude = (Array.isArray(body.exclude) ? body.exclude : []).slice(0, 20).map(cleanName).filter(Boolean);

    const context = buildContext(req.user, body.context);
    const system = "คุณคือนักโภชนาการที่จัดเมนูอาหารไทย ตอบเป็น JSON เท่านั้น ห้ามมีข้อความอื่น";
    const prompt =
`จัดเมนูอาหารไทยที่หาซื้อหรือทำได้ทั่วไป มื้อละ 1 เมนู สำหรับมื้อต่อไปนี้:
${perMeal}

ผลรวมทุกมื้อต้องใกล้เคียง ${target.calories} kcal (คลาดเคลื่อนไม่เกิน 10%)
สารอาหารรวมโดยประมาณ: คาร์บ ${target.carbs} g, โปรตีน ${target.protein} g, ไขมัน ${target.fat} g
ระบุปริมาณในคำอธิบาย เช่น "ข้าวสวย 1 ทัพพี" เพื่อให้แคลอรีสมจริง
${exclude.length ? "ห้ามใช้เมนูเหล่านี้: " + exclude.join(", ") + "\n" : ""}${context ? "\nข้อมูลผู้ใช้:\n" + context + "\n" : ""}
ตอบในรูปแบบ:
{"meals":[{"meal":"lunch","name":"ชื่อเมนู","description":"ส่วนประกอบและปริมาณ ไม่เกิน 1 ประโยค","calories":0,"carbs":0,"protein":0,"fat":0}]}
โดย meal ต้องเป็นหนึ่งใน ${uniqMeals.join(", ")}`;

    const messages = [{ role: "system", content: system }, { role: "user", content: prompt }];
    let lastReason = "";

    for (let attempt = 1; attempt <= 2; attempt++) {
      const r = await callAI(messages, { response_format: { type: "json_object" }, temperature: 0.8 });
      if (r.error) return res.status(502).json({ error: "AI API error: " + r.error });

      let plan;
      try { plan = parseJSON(r.text); }
      catch { lastReason = "ตอบไม่ใช่ JSON"; messages.push({ role: "assistant", content: r.text }, { role: "user", content: "ตอบเป็น JSON ตามรูปแบบเท่านั้น" }); continue; }

      const v = validatePlan(plan, uniqMeals);
      if (!v.ok) {
        lastReason = v.reason;
        messages.push({ role: "assistant", content: r.text }, { role: "user", content: `ไม่ถูกต้อง: ${v.reason} แก้แล้วตอบ JSON ใหม่ทั้งหมด` });
        continue;
      }

      const total = v.meals.reduce((s, m) => s + m.calories, 0);
      const diff = (total - target.calories) / target.calories;
      if (Math.abs(diff) > 0.10 && attempt < 2) {
        lastReason = `รวม ${total} kcal`;
        messages.push({ role: "assistant", content: r.text },
          { role: "user", content: `รวมได้ ${total} kcal ${diff > 0 ? "มาก" : "น้อย"}เกินไป ต้องใกล้ ${target.calories} kcal ปรับปริมาณแล้วตอบ JSON ใหม่ทั้งหมด` });
        continue;
      }

      return res.json({
        meals: v.meals,
        total,
        target,
        withinTarget: Math.abs(diff) <= 0.10,
        attempts: attempt
      });
    }

    res.status(502).json({ error: "AI จัดเมนูไม่สำเร็จ (" + lastReason + ") ลองกดใหม่อีกครั้ง" });
  } catch (err) {
    console.log("MEAL PLAN ERROR:", err);
    res.status(500).json({ error: "จัดเมนูไม่สำเร็จ: " + err.message });
  }
});

/* ======================================
   FOOD IMAGE ANALYSIS
====================================== */
app.post("/api/food-ai", requireAuth, limitAI("scan", 40), async (req, res) => {
  try {
    const image = req.body.image;

    if (typeof image !== "string" || !image.startsWith("data:image")) {
      return res.status(400).json({ error: "ไม่พบรูปภาพ" });
    }
    if (!KEY_OK) {
      return res.json({ error: "ยังไม่ได้ตั้ง OPENROUTER_API_KEY ในไฟล์ .env" });
    }

    const r = await callAI([
      { role: "system", content: FOOD_SYSTEM },
      {
        role: "user",
        content: [
          { type: "text", text: FOOD_USER },
          { type: "image_url", image_url: { url: image } }
        ]
      }
    ], { max_tokens: FOOD_MAX_TOKENS });

    if (r.error) return res.json({ error: "AI response invalid: " + r.error });

    let ai;
    try {
      ai = parseJSON(r.text);
    } catch (err) {
      console.log("JSON PARSE ERROR:", err);
      ai = { food_name: "Unknown food", calories: 0, protein: 0, carbs: 0, fat: 0, raw: r.text };
    }
    // เทียบชื่อที่ AI ตอบกับคลังอาหาร: ถ้าเจอเมนูที่ตรงพอ ส่งค่าจากฐานข้อมูลไปให้ผู้ใช้เลือกใช้
    try {
      if (ai.food_name && ai.food_name !== "Unknown food") ai.match = await bestFoodMatch(ai.food_name);
    } catch (e) {
      console.log("FOOD MATCH ERROR:", e.message);
    }
    res.json(ai);
  } catch (err) {
    console.log("SERVER ERROR:", err);
    res.json({ error: "AI analyze error" });
  }
});

/* ======================================
   คลังอาหาร + บันทึกรายวัน (ซิงก์กับหน้าเว็บ)
====================================== */
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const clampNum = (v, max) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(Math.max(n, 0), max) : 0;
};
const cleanText = (v, max) => String(v ?? "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, max);
const validDate = (d) => DATE_RE.test(d) && !Number.isNaN(Date.parse(d + "T00:00:00Z"));

/** ทำความสะอาดรายการอาหาร 1 รายการจากหน้าเว็บ */
function cleanItem(it) {
  if (!it || typeof it !== "object") return null;
  const name = cleanText(it.food_name, 200);
  if (!name) return null;
  const out = {
    food_name: name,
    calories: clampNum(it.calories, 10000),
    carbs: clampNum(it.carbs, 2000),
    protein: clampNum(it.protein, 2000),
    fat: clampNum(it.fat, 2000),
    source: ["manual", "ai-scan", "ai-plan"].includes(it.source) ? it.source : "manual"
  };
  if (it.amount != null && it.amount !== "") out.amount = clampNum(it.amount, 1000);
  if (it.unit) out.unit = cleanText(it.unit, 30);
  if (Number.isInteger(it.food_id) && it.food_id > 0) out.food_id = it.food_id;
  if (it.ai && typeof it.ai === "object") {
    out.ai = {
      food_name: cleanText(it.ai.food_name, 200),
      calories: clampNum(it.ai.calories, 10000),
      carbs: clampNum(it.ai.carbs, 2000),
      protein: clampNum(it.ai.protein, 2000),
      fat: clampNum(it.ai.fat, 2000)
    };
  }
  return out;
}

function cleanDay(body) {
  const meals = {};
  for (const m of MEALS) {
    const list = Array.isArray(body?.meals?.[m]) ? body.meals[m] : [];
    meals[m] = list.slice(0, 40).map(cleanItem).filter(Boolean);
  }
  return { meals, water: Math.round(clampNum(body?.water, 20000)) };
}

/** หาเมนูในคลังที่ตรงกับชื่อที่ AI ตอบ (ต้องคล้ายพอ ไม่งั้นไม่แนะนำ) */
async function bestFoodMatch(name) {
  const list = await store.searchFoods(name, 5);
  let best = null, bestScore = 0;
  for (const f of list) {
    const names = [f.name, ...(f.aliases || [])];
    const score = Math.max(...names.map((n) => (n === name ? 1 : similarity(name, n))));
    if (score > bestScore) { best = f; bestScore = score; }
  }
  if (!best || bestScore < 0.55) return null;
  return {
    id: best.id, name: best.name, serving: best.serving,
    calories: Number(best.kcal), carbs: Number(best.carb_g), protein: Number(best.protein_g), fat: Number(best.fat_g),
    verified: !!best.verified, score: Math.round(bestScore * 100) / 100
  };
}

/* ค้นหาเมนูตอนพิมพ์ชื่ออาหาร */
app.get("/api/foods", requireAuth, async (req, res) => {
  try {
    const q = cleanText(req.query.q, 60);
    if (q.length < 1) return res.json({ foods: [] });
    const rows = await store.searchFoods(q, 8);
    res.json({
      foods: rows.map((f) => ({
        id: f.id, name: f.name, serving: f.serving, category: f.category,
        calories: Number(f.kcal), carbs: Number(f.carb_g), protein: Number(f.protein_g), fat: Number(f.fat_g),
        verified: !!f.verified
      }))
    });
  } catch (err) {
    console.log("FOODS ERROR:", err.message);
    res.status(500).json({ error: "ค้นหาอาหารไม่สำเร็จ" });
  }
});

/* ดึงบันทึกช่วงวันที่ (สูงสุด 400 วัน) */
app.get("/api/days", requireAuth, async (req, res) => {
  try {
    const { from, to } = req.query;
    if (!validDate(from) || !validDate(to) || from > to) return res.status(400).json({ error: "วันที่ไม่ถูกต้อง" });
    if ((Date.parse(to) - Date.parse(from)) / 864e5 > 400) return res.status(400).json({ error: "ช่วงวันที่ยาวเกินไป" });
    const [days, total] = await Promise.all([store.getDays(req.user, from, to), store.countDays(req.user)]);
    res.json({ days, total });
  } catch (err) {
    console.log("DAYS ERROR:", err.message);
    res.status(500).json({ error: "โหลดบันทึกไม่สำเร็จ" });
  }
});

/* บันทึกทั้งวัน (แทนที่ของเดิมของวันนั้น) */
app.put("/api/days/:date", requireAuth, async (req, res) => {
  try {
    const date = req.params.date;
    if (!validDate(date)) return res.status(400).json({ error: "วันที่ไม่ถูกต้อง" });
    await store.putDay(req.user, date, cleanDay(req.body));
    res.json({ ok: true });
  } catch (err) {
    console.log("PUT DAY ERROR:", err.message);
    res.status(500).json({ error: "บันทึกขึ้นเซิร์ฟเวอร์ไม่สำเร็จ" });
  }
});

/* ประวัติน้ำหนัก */
app.get("/api/weights", requireAuth, async (req, res) => {
  try {
    res.json({ items: await store.getWeights(req.user) });
  } catch (err) {
    console.log("WEIGHTS ERROR:", err.message);
    res.status(500).json({ error: "โหลดน้ำหนักไม่สำเร็จ" });
  }
});

app.put("/api/weights", requireAuth, async (req, res) => {
  try {
    const list = (Array.isArray(req.body?.items) ? req.body.items : [])
      .slice(0, 1000)
      .map((w) => ({ date: cleanText(w?.date, 30), weight: Number(w?.weight) }))
      .filter((w) => w.date && w.weight > 0 && w.weight < 500);
    await store.putWeights(req.user, list);
    res.json({ ok: true });
  } catch (err) {
    console.log("PUT WEIGHTS ERROR:", err.message);
    res.status(500).json({ error: "บันทึกน้ำหนักไม่สำเร็จ" });
  }
});

/* ======================================
   บัญชี: ดาวน์โหลดข้อมูลของฉัน / ลบบัญชี (สิทธิ์ของเจ้าของข้อมูลตาม PDPA)
====================================== */
app.get("/api/account/export", requireAuth, async (req, res) => {
  try {
    const today = new Date();
    const to = new Date(today.getTime() + 2 * 864e5).toISOString().slice(0, 10);
    const [days, weights] = await Promise.all([
      store.getDays(req.user, "2000-01-01", to),
      store.getWeights(req.user)
    ]);
    const u = req.user;
    const data = {
      exportedAt: today.toISOString(),
      app: "Meal Planner",
      account: {
        username: u.username, name: u.name || u.username, email: u.email || "",
        signIn: u.googleSub ? "google" : "password", consentAt: u.consentAt || null
      },
      profile: u.profile || null,
      goals: u.goals || null,
      days,
      weights
    };
    res.setHeader("Content-Disposition", `attachment; filename="meal-planner-data-${today.toISOString().slice(0, 10)}.json"`);
    res.json(data);
  } catch (err) {
    console.log("EXPORT ERROR:", err.message);
    res.status(500).json({ error: "ดาวน์โหลดข้อมูลไม่สำเร็จ" });
  }
});

app.delete("/api/account", requireAuth, async (req, res) => {
  try {
    if ((req.body || {}).confirm !== "ลบบัญชี") {
      return res.status(400).json({ error: "พิมพ์คำว่า ลบบัญชี เพื่อยืนยัน" });
    }
    await store.deleteUser(req.user);
    console.log("ACCOUNT DELETED");   // ไม่ log ชื่อหรืออีเมล
    res.json({ ok: true });
  } catch (err) {
    console.log("DELETE ACCOUNT ERROR:", err.message);
    res.status(500).json({ error: "ลบบัญชีไม่สำเร็จ ลองใหม่อีกครั้ง" });
  }
});

/* ======================================
   สรุปรายสัปดาห์ / รายเดือน
====================================== */
async function buildSummary(user, kind, date, today) {
  const range = Stats.periodRange(kind, date);
  const prev = Stats.previousRange(kind, range.from);
  const [days, weights] = await Promise.all([store.getDays(user, prev.from, range.to), store.getWeights(user)]);
  return Stats.computeSummary({
    kind, days, weights, goals: user.goals || {}, range,
    prevDays: days, prevRange: prev, today
  });
}

function summaryParams(q) {
  const kind = q.period === "month" ? "month" : "week";
  const date = validDate(q.date) ? q.date : new Date().toISOString().slice(0, 10);
  const today = validDate(q.today) ? q.today : date;
  return { kind, date, today };
}

/** hash ของตัวเลขที่ส่งให้ AI → ถ้าข้อมูลเปลี่ยน คำสรุปที่เก็บไว้ถือว่าเก่าแล้ว */
const statsHash = (s) => sha256(JSON.stringify([s.avg, s.daysLogged, s.daysInTarget, s.avgWater, s.weight, s.topFoods, s.goal]));

app.get("/api/summary", requireAuth, async (req, res) => {
  try {
    const { kind, date, today } = summaryParams(req.query);
    const stats = await buildSummary(req.user, kind, date, today);
    const saved = await store.getSummary(req.user, kind, stats.from);
    res.json({
      stats,
      ai: saved ? { ...saved.content, createdAt: saved.createdAt, stale: saved.statsHash !== statsHash(stats) } : null
    });
  } catch (err) {
    console.log("SUMMARY ERROR:", err.message);
    res.status(500).json({ error: "สรุปไม่สำเร็จ" });
  }
});

const SUMMARY_SYSTEM = `คุณเป็นนักโภชนาการที่เขียนสรุปผลการกินให้ผู้ใช้แอปบันทึกอาหาร
ตอบเป็นภาษาไทย สุภาพ เป็นกันเอง ไม่ตัดสิน ไม่ใช้อีโมจิ
ใช้เฉพาะตัวเลขที่ให้มา ห้ามแต่งข้อมูลเพิ่ม ถ้าบันทึกน้อยกว่า 3 วันให้บอกว่าข้อมูลยังน้อย
ไม่วินิจฉัยโรค ไม่แนะนำยาหรืออาหารเสริม
ตอบเป็น JSON เท่านั้น: {"summary": "สรุป 3-4 ประโยค", "tips": ["คำแนะนำที่ทำได้จริง 1", "คำแนะนำ 2"]}`;

app.post("/api/summary-ai", requireAuth, limitAI("summary", 15), async (req, res) => {
  try {
    if (!KEY_OK) return res.status(400).json({ error: "ยังไม่ได้ตั้ง OPENROUTER_API_KEY" });
    const { kind, date, today } = summaryParams(req.body || {});
    const stats = await buildSummary(req.user, kind, date, today);
    if (!stats.daysLogged) return res.status(400).json({ error: "ช่วงนี้ยังไม่มีบันทึกอาหาร" });

    const hash = statsHash(stats);
    const saved = await store.getSummary(req.user, kind, stats.from);
    if (saved && saved.statsHash === hash) return res.json({ ...saved.content, createdAt: saved.createdAt, cached: true });

    // ส่งเฉพาะตัวเลขสรุป ไม่ส่งชื่อ/อีเมลผู้ใช้
    const p = req.user.profile || {};
    const facts = {
      ช่วง: kind === "week" ? "สัปดาห์" : "เดือน", ตั้งแต่: stats.from, ถึง: stats.to,
      เป้าหมายผู้ใช้: (Nutrition.GOALS[p.goal] || {}).label || null,
      ข้อจำกัดอาหาร: (p.restrictions || []).map((r) => Nutrition.RESTRICTIONS[r] || r),
      จำนวนวันในช่วงที่ผ่านมาแล้ว: stats.daysElapsed, วันที่บันทึกอาหาร: stats.daysLogged,
      วันที่แคลอรีอยู่ในเป้า: stats.daysInTarget, วันที่เกินเป้า: stats.daysOver,
      เป้าต่อวัน: stats.goal, เฉลี่ยต่อวันที่บันทึก: stats.avg,
      น้ำเฉลี่ยมล: stats.avgWater, น้ำหนัก: stats.weight,
      เมนูที่กินบ่อย: stats.topFoods, สัดส่วนแคลอรีต่อมื้อเปอร์เซ็นต์: stats.mealShare,
      ช่วงก่อนหน้า: stats.previous
    };
    const r = await callAI([
      { role: "system", content: SUMMARY_SYSTEM },
      { role: "user", content: JSON.stringify(facts) }
    ], { response_format: { type: "json_object" }, temperature: 0.5, max_tokens: 500 });
    if (r.error) return res.status(502).json({ error: "AI API error: " + r.error });

    let out;
    try { out = parseJSON(r.text); } catch { return res.status(502).json({ error: "AI ตอบรูปแบบไม่ถูกต้อง ลองใหม่อีกครั้ง" }); }
    const content = {
      summary: cleanText(out.summary, 1200),
      tips: (Array.isArray(out.tips) ? out.tips : []).slice(0, 3).map((t) => cleanText(t, 300)).filter(Boolean)
    };
    if (!content.summary) return res.status(502).json({ error: "AI ไม่ได้ส่งคำสรุปกลับมา ลองใหม่อีกครั้ง" });
    const createdAt = new Date().toISOString();
    await store.putSummary(req.user, kind, stats.from, { statsHash: hash, content, model: AI_MODEL, createdAt });
    res.json({ ...content, createdAt });
  } catch (err) {
    console.log("SUMMARY AI ERROR:", err.message);
    res.status(500).json({ error: "สรุปไม่สำเร็จ: " + err.message });
  }
});

/* ======================================
   START SERVER
====================================== */
// รันด้วย `node server.js` / start.bat → เปิดพอร์ตเอง
// บน Vercel → Vercel import ไฟล์นี้แล้วใช้ app ที่ export ไว้
if (require.main === module) {
  ensureStore()
    .then(() => {
      app.listen(PORT, () => {
        console.log("AI server running on port", PORT, "· model", AI_MODEL, "· data:", store.kind);
      });
    })
    .catch((err) => {
      console.error("❌ เชื่อมต่อฐานข้อมูลไม่ได้:", err.message);
      console.error("   ตรวจ SUPABASE_URL / SUPABASE_SECRET_KEY ใน .env และรัน supabase/schema.sql ใน SQL Editor แล้วหรือยัง");
      process.exit(1);
    });
}

module.exports = app;
