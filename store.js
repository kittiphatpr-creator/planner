/* =========================================================
   store.js — ที่เก็บข้อมูลทั้งหมดของแอป
   - มี SUPABASE_URL + SUPABASE_SECRET_KEY ใน .env → ใช้ Supabase (PostgreSQL)
   - ไม่มี → ใช้ไฟล์ users.json + userdata.json ในเครื่อง (ไว้ทดลอง/ทดสอบ)
   ทั้งสองแบบมีฟังก์ชันชุดเดียวกัน server.js จึงไม่ต้องรู้ว่าใช้แบบไหน

   รูปแบบข้อมูลที่ฝั่งหน้าเว็บใช้ (เหมือนใน localStorage):
     day   = { meals: { breakfast:[item], lunch:[], dinner:[], snack:[] }, water: 1500 }
     item  = { food_name, calories, carbs, protein, fat, amount, unit, source, ai, food_id }
     weight= { date: "12/12/2569", weight: 60.5 }
========================================================= */
const fs = require("fs");
const path = require("path");

const MEALS = ["breakfast", "lunch", "dinner", "snack"];
const emptyMeals = () => ({ breakfast: [], lunch: [], dinner: [], snack: [] });

/* ---------- ค้นหาอาหารแบบง่าย (ใช้กับ backend ไฟล์ในเครื่อง) ---------- */
function bigrams(s) {
  const t = String(s).toLowerCase().replace(/\s+/g, "");
  const out = [];
  for (let i = 0; i < t.length - 1; i++) out.push(t.slice(i, i + 2));
  return out;
}
/** ความคล้ายของข้อความ 0..1 (Dice coefficient ของคู่ตัวอักษร) */
function similarity(a, b) {
  const x = bigrams(a), y = bigrams(b);
  if (!x.length || !y.length) return a === b ? 1 : 0;
  const pool = [...y];
  let hit = 0;
  for (const g of x) {
    const i = pool.indexOf(g);
    if (i >= 0) { hit++; pool.splice(i, 1); }
  }
  return (2 * hit) / (x.length + y.length);
}

function localSearch(foods, q, max) {
  const query = String(q).trim().toLowerCase();
  if (!query) return [];
  return foods
    .map((f) => {
      const names = [f.name, ...(f.aliases || [])].map((n) => n.toLowerCase());
      const exact = names.includes(query) ? 3 : 0;
      const prefix = names.some((n) => n.startsWith(query)) ? 2 : 0;
      const contains = names.some((n) => n.includes(query)) ? 1 : 0;
      const sim = Math.max(...names.map((n) => similarity(query, n)));
      return { f, rank: exact + prefix + contains + sim };
    })
    .filter((r) => r.rank >= 1 || r.rank > 0.45)
    .sort((a, b) => b.rank - a.rank || a.f.name.length - b.f.name.length)
    .slice(0, max)
    .map((r) => r.f);
}

/* ---------- JSON file backend ---------- */
function jsonStore(dir) {
  const usersFile = path.join(dir, "users.json");
  const dataFile = path.join(dir, "userdata.json");
  const read = (f, d) => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f)) : d);
  const write = (f, v) => fs.writeFileSync(f, JSON.stringify(v, null, 2));
  const load = () => read(usersFile, []);
  const save = (users) => write(usersFile, users);
  const foodsFile = path.join(__dirname, "supabase", "foods.json");
  let foods = [];
  const userData = (all, u) => (all[u.username] ||= { days: {}, weights: [] });
  const hits = new Map();

  return {
    kind: "json",
    async init() {
      foods = read(foodsFile, []).map((f, i) => ({ id: i + 1, ...f }));
    },
    async findByUsername(username) {
      return load().find((u) => u.username === username) || null;
    },
    async findBySession(hash) {
      return load().find((u) => (u.sessions || []).includes(hash)) || null;
    },
    async insert(user) {
      const users = load();
      if (users.some((u) => u.username === user.username)) {
        const e = new Error("duplicate"); e.code = 11000; throw e;
      }
      users.push(user);
      save(users);
    },
    async update(user) {
      const users = load();
      const i = users.findIndex((u) => u.username === user.username);
      if (i < 0) throw new Error("user not found");
      users[i] = user;
      save(users);
    },

    async getDays(user, from, to) {
      const d = userData(read(dataFile, {}), user).days;
      const out = {};
      for (const k of Object.keys(d).sort()) if (k >= from && k <= to) out[k] = d[k];
      return out;
    },
    async countDays(user) {
      return Object.keys(userData(read(dataFile, {}), user).days).length;
    },
    async putDay(user, date, day) {
      const all = read(dataFile, {});
      const d = userData(all, user).days;
      const empty = MEALS.every((m) => !day.meals[m].length) && !day.water;
      if (empty) delete d[date]; else d[date] = day;
      write(dataFile, all);
    },
    async getWeights(user) {
      return userData(read(dataFile, {}), user).weights;
    },
    async putWeights(user, list) {
      const all = read(dataFile, {});
      userData(all, user).weights = list;
      write(dataFile, all);
    },
    async searchFoods(q, max = 8) {
      return localSearch(foods, q, max);
    },
    async getSummary(user, period, from) {
      const u = userData(read(dataFile, {}), user);
      return (u.summaries || {})[period + ":" + from] || null;
    },
    async putSummary(user, period, from, rec) {
      const all = read(dataFile, {});
      const u = userData(all, user);
      (u.summaries ||= {})[period + ":" + from] = rec;
      write(dataFile, all);
    },
    /** นับครั้งในช่วงเวลา (เก็บในหน่วยความจำ: รีเซ็ตเมื่อปิดเซิร์ฟเวอร์ ใช้ทดสอบในเครื่องพอ) */
    async hit(key, windowSec) {
      const start = Math.floor(Date.now() / 1000 / windowSec) * windowSec;
      const k = key + "@" + start;
      const n = (hits.get(k) || 0) + 1;
      hits.set(k, n);
      if (hits.size > 5000) for (const old of hits.keys()) { if (Number(old.split("@").pop()) < start - 86400) hits.delete(old); }
      return { hits: n, resetAt: (start + windowSec) * 1000 };
    },
    /** ลบบัญชีและข้อมูลทั้งหมดของผู้ใช้ */
    async deleteUser(user) {
      save(load().filter((u) => u.username !== user.username));
      const all = read(dataFile, {});
      delete all[user.username];
      write(dataFile, all);
    }
  };
}

/* ---------- Supabase backend ---------- */
function supabaseStore(url, key, injectedClient) {
  let db = injectedClient || null;

  const fromRow = (r) =>
    r && {
      id: r.id,
      username: r.username,
      passwordHash: r.password_hash || undefined,
      email: r.email || "",
      name: r.name || undefined,
      googleSub: r.google_sub || undefined,
      profile: r.profile || null,
      goals: r.goals || null,
      consentAt: r.consent_at || undefined,
      sessions: r.sessions || []
    };
  const toRow = (u) => ({
    username: u.username,
    password_hash: u.passwordHash || null,
    email: u.email || null,
    name: u.name || null,
    google_sub: u.googleSub || null,
    profile: u.profile || null,
    goals: u.goals || null,
    consent_at: u.consentAt || null,
    sessions: u.sessions || []
  });
  /** โยน error ของ Supabase ให้ server.js จับได้ */
  const check = ({ data, error }) => {
    if (error) {
      const e = new Error(error.message);
      e.code = error.code === "23505" ? 11000 : error.code;   // ชื่อซ้ำ → รหัสเดียวกับแบบไฟล์
      throw e;
    }
    return data;
  };
  const num = (v) => (v == null ? 0 : Number(v));

  return {
    kind: "supabase",
    async init() {
      if (!db) {
        const { createClient } = require("@supabase/supabase-js");
        db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
      }
      // เช็กว่ารัน schema.sql แล้ว และ key ใช้ได้
      const { error } = await db.from("users").select("id").limit(1);
      if (error) throw new Error("Supabase: " + error.message);
    },
    async findByUsername(username) {
      return fromRow(check(await db.from("users").select("*").eq("username", String(username)).maybeSingle()));
    },
    async findBySession(hash) {
      return fromRow(check(await db.from("users").select("*").contains("sessions", [String(hash)]).maybeSingle()));
    },
    async insert(user) {
      const row = check(await db.from("users").insert(toRow(user)).select("id").single());
      user.id = row.id;
    },
    async update(user) {
      const rows = check(await db.from("users").update(toRow(user)).eq("username", user.username).select("id"));
      if (!rows.length) throw new Error("user not found");
    },

    async getDays(user, from, to) {
      const logs = check(
        await db.from("food_logs")
          .select("log_date,meal,position,food_name,kcal,carb_g,protein_g,fat_g,amount,unit,source,food_id,ai")
          .eq("user_id", user.id).gte("log_date", from).lte("log_date", to)
          .order("log_date").order("position").limit(5000)
      );
      const water = check(
        await db.from("water_logs").select("log_date,ml").eq("user_id", user.id).gte("log_date", from).lte("log_date", to)
      );
      const out = {};
      const day = (d) => (out[d] ||= { meals: emptyMeals(), water: 0 });
      for (const r of logs) {
        const item = {
          food_name: r.food_name, calories: num(r.kcal), carbs: num(r.carb_g),
          protein: num(r.protein_g), fat: num(r.fat_g), source: r.source
        };
        if (r.amount != null) item.amount = num(r.amount);
        if (r.unit) item.unit = r.unit;
        if (r.food_id) item.food_id = r.food_id;
        if (r.ai) item.ai = r.ai;
        day(r.log_date).meals[r.meal].push(item);
      }
      for (const w of water) day(w.log_date).water = w.ml;
      return out;
    },
    async countDays(user) {
      const a = await db.from("food_logs").select("id", { count: "exact", head: true }).eq("user_id", user.id);
      const b = await db.from("water_logs").select("log_date", { count: "exact", head: true }).eq("user_id", user.id);
      check(a); check(b);
      return (a.count || 0) + (b.count || 0);
    },
    async putDay(user, date, day) {
      const items = [];
      for (const meal of MEALS) {
        for (const it of day.meals[meal]) {
          items.push({
            meal, food_name: it.food_name, kcal: it.calories, carb_g: it.carbs, protein_g: it.protein, fat_g: it.fat,
            amount: it.amount ?? null, unit: it.unit ?? null, source: it.source || "manual",
            food_id: it.food_id ?? null, ai: it.ai ?? null
          });
        }
      }
      check(await db.rpc("replace_day", { p_user: user.id, p_date: date, p_items: items, p_water: day.water || 0 }));
    },
    async getWeights(user) {
      const rows = check(await db.from("weight_logs").select("label,kg").eq("user_id", user.id).order("position"));
      return rows.map((r) => ({ date: r.label, weight: num(r.kg) }));
    },
    async putWeights(user, list) {
      const items = list.map((w) => ({ label: w.date, kg: w.weight }));
      check(await db.rpc("replace_weights", { p_user: user.id, p_items: items }));
    },
    async searchFoods(q, max = 8) {
      return check(await db.rpc("search_foods", { q: String(q), max_rows: max }));
    },
    /** rec = { statsHash, content, model, createdAt } */
    async getSummary(user, period, from) {
      const r = check(
        await db.from("summaries").select("stats_hash,content,model,created_at")
          .eq("user_id", user.id).eq("period", period).eq("period_start", from).maybeSingle()
      );
      return r && { statsHash: r.stats_hash, content: r.content, model: r.model, createdAt: r.created_at };
    },
    async putSummary(user, period, from, rec) {
      check(await db.from("summaries").upsert({
        user_id: user.id, period, period_start: from,
        stats_hash: rec.statsHash, content: rec.content, model: rec.model || null, created_at: rec.createdAt
      }, { onConflict: "user_id,period,period_start" }));
    },
    async hit(key, windowSec) {
      const rows = check(await db.rpc("hit_rate_limit", { p_key: String(key), p_window_seconds: windowSec }));
      const r = Array.isArray(rows) ? rows[0] : rows;
      return { hits: Number(r.hits), resetAt: Date.parse(r.reset_at) };
    },
    /** ลบแถวใน users → food_logs / water / weight / summaries ถูกลบตาม (on delete cascade) */
    async deleteUser(user) {
      check(await db.from("users").delete().eq("id", user.id));
    }
  };
}

function createStore(opts = {}) {
  const url = opts.supabaseUrl ?? process.env.SUPABASE_URL;
  const key = opts.supabaseKey ?? (process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY);
  if ((url && key) || opts.client) return supabaseStore(url, key, opts.client);
  return jsonStore(opts.dir || __dirname);
}

module.exports = { createStore, similarity, MEALS };
