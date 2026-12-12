#!/usr/bin/env node
/* =========================================================
   eval/run.js — ทดสอบความแม่นยำการประเมินแคลอรีจากรูปอาหาร

   ใช้:  npm run eval
         npm run eval -- --models openai/gpt-4o-mini,google/gemini-3.1-flash-lite --runs 2
         npm run eval -- --limit 3          (ลองแค่ 3 รูปแรก)

   อ่าน  eval/dataset.csv + รูปใน eval/images/
   เขียน eval/results.csv  (ทุกรูป × ทุกโมเดล × ทุกรอบ)
         eval/summary.csv  eval/summary.md  (สรุปต่อโมเดล)

   ใช้ prompt และขนาดรูป (ด้านยาว 768 px) เดียวกับในแอป
========================================================= */
require("dotenv").config({ path: require("path").join(__dirname, "..", ".env") });
const fs = require("fs");
const path = require("path");
const fetch = require("node-fetch");
const { FOOD_SYSTEM, FOOD_USER, FOOD_MAX_TOKENS } = require("../prompts.js");

const DIR = __dirname;
const API_KEY = (process.env.OPENROUTER_API_KEY || "").trim().replace(/^["']|["']$/g, "");
const AI_BASE_URL = (process.env.AI_BASE_URL || "https://openrouter.ai/api/v1").replace(/\/$/, "");

/* ---------- args ---------- */
const args = process.argv.slice(2);
const arg = (name, def) => {
  const i = args.indexOf("--" + name);
  return i >= 0 && args[i + 1] ? args[i + 1] : def;
};
// ค่าเริ่มต้น: โมเดลที่แอปใช้ + Gemini 3.1 Flash Lite (อ่านรูปได้ ราคา $0.25/$1.50 ต่อ 1M token ณ ธ.ค. 2569)
const DEFAULT_MODELS = `${process.env.AI_MODEL || "openai/gpt-4o-mini"},google/gemini-3.1-flash-lite`;
const MODELS = arg("models", process.env.EVAL_MODELS || DEFAULT_MODELS)
  .split(",").map((s) => s.trim()).filter(Boolean);
const RUNS = Math.max(1, Number(arg("runs", 2)) || 2);
const LIMIT = Number(arg("limit", 0)) || Infinity;
const MAX_SIDE = 768;

/* ---------- CSV ---------- */
function parseCSV(text) {
  const rows = [];
  let row = [], cell = "", q = false;
  text = text.replace(/^﻿/, "");
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      if (row.some((x) => x.trim() !== "")) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x.trim() !== "")) rows.push(row);
  const head = rows.shift().map((h) => h.trim());
  return rows.map((r) => Object.fromEntries(head.map((h, i) => [h, (r[i] || "").trim()])));
}
const csvCell = (v) => {
  const s = v == null ? "" : String(v);
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};
const toCSV = (rows, cols) => "﻿" + [cols.join(","), ...rows.map((r) => cols.map((c) => csvCell(r[c])).join(","))].join("\n") + "\n";

/* ---------- helpers ---------- */
const norm = (s) => String(s || "").toLowerCase().replace(/[\s\-_,.()+/]/g, "");
/** ความคล้ายของชื่อ (Dice coefficient ของตัวอักษรคู่ติดกัน) 0–1 */
const nameScore = (ref, got) => {
  const a = norm(ref), b = norm(got);
  if (!a || !b) return 0;
  if (a.includes(b) || b.includes(a)) return 1;
  const grams = (s) => { const m = new Map(); for (let i = 0; i < s.length - 1; i++) { const g = s.slice(i, i + 2); m.set(g, (m.get(g) || 0) + 1); } return m; };
  const A = grams(a), B = grams(b);
  let hit = 0;
  for (const [g, n] of A) hit += Math.min(n, B.get(g) || 0);
  return (2 * hit) / (a.length - 1 + b.length - 1);
};
const NAME_OK = 0.6;   // คล้ายตั้งแต่ 0.6 นับว่าทายชื่อถูก (ควรตรวจด้วยตาอีกครั้ง)
const mean = (xs) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : NaN);
const median = (xs) => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const r1 = (x) => (Number.isFinite(x) ? Math.round(x * 10) / 10 : "");
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

async function loadImage(file) {
  const { Jimp } = require("jimp");
  const img = await Jimp.read(file);
  if (Math.max(img.width, img.height) > MAX_SIDE) img.scaleToFit({ w: MAX_SIDE, h: MAX_SIDE });
  return await img.getBase64("image/jpeg", { quality: 85 });
}

async function ask(model, dataUrl) {
  const t0 = Date.now();
  const res = await fetch(`${AI_BASE_URL}/chat/completions`, {
    method: "POST",
    headers: { "Authorization": `Bearer ${API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model,
      max_tokens: FOOD_MAX_TOKENS,
      usage: { include: true },
      messages: [
        { role: "system", content: FOOD_SYSTEM },
        { role: "user", content: [{ type: "text", text: FOOD_USER }, { type: "image_url", image_url: { url: dataUrl } }] }
      ]
    })
  });
  const ms = Date.now() - t0;
  const raw = await res.text();
  let data;
  try { data = JSON.parse(raw); } catch { return { ms, error: `HTTP ${res.status}: ${raw.slice(0, 120)}` }; }
  if (!data.choices) return { ms, error: (data.error && (data.error.message || data.error)) || "no choices" };
  const text = data.choices[0].message.content || "";
  const cost = data.usage && Number.isFinite(data.usage.cost) ? data.usage.cost : null;
  try {
    const j = JSON.parse(text.replace(/```json/gi, "").replace(/```/g, "").trim());
    return { ms, cost, text, food_name: j.food_name, calories: Number(j.calories), carbs: Number(j.carbs), protein: Number(j.protein), fat: Number(j.fat) };
  } catch {
    return { ms, cost, text, error: "parse" };
  }
}

/* ---------- main ---------- */
(async () => {
  if (!/^sk-or-/.test(API_KEY) && !process.env.AI_BASE_URL) {
    console.error("ยังไม่ได้ตั้ง OPENROUTER_API_KEY ในไฟล์ .env");
    process.exit(1);
  }
  const dsFile = path.join(DIR, "dataset.csv");
  if (!fs.existsSync(dsFile)) {
    console.error("ไม่พบ eval/dataset.csv — ดูตัวอย่างที่ eval/dataset.example.csv และวิธีเตรียมข้อมูลใน eval/README.md");
    process.exit(1);
  }
  const items = parseCSV(fs.readFileSync(dsFile, "utf8")).slice(0, LIMIT);
  const missing = items.filter((it) => !fs.existsSync(path.join(DIR, "images", it.file)));
  if (missing.length) {
    console.error("ไม่พบรูป: " + missing.map((m) => m.file).join(", "));
    process.exit(1);
  }

  console.log(`ทดสอบ ${items.length} รูป × ${MODELS.length} โมเดล × ${RUNS} รอบ = ${items.length * MODELS.length * RUNS} ครั้ง`);
  const results = [];

  for (const it of items) {
    const ref = { calories: +it.calories, carbs: +it.carbs, protein: +it.protein, fat: +it.fat };
    const img = await loadImage(path.join(DIR, "images", it.file));
    for (const model of MODELS) {
      for (let run = 1; run <= RUNS; run++) {
        const r = await ask(model, img);
        const row = {
          file: it.file, ref_name: it.name, model, run,
          ref_calories: ref.calories, ref_carbs: ref.carbs, ref_protein: ref.protein, ref_fat: ref.fat,
          ai_name: r.food_name || "", ai_calories: r.calories ?? "", ai_carbs: r.carbs ?? "", ai_protein: r.protein ?? "", ai_fat: r.fat ?? "",
          name_score: r.error ? "" : r1(nameScore(it.name, r.food_name) * 100) / 100,
          name_match: r.error ? "" : (nameScore(it.name, r.food_name) >= NAME_OK ? 1 : 0),
          err_calories: r.error ? "" : r.calories - ref.calories,
          ape_calories: r.error || !ref.calories ? "" : r1(Math.abs(r.calories - ref.calories) / ref.calories * 100),
          latency_ms: r.ms, cost_usd: r.cost ?? "", error: r.error || ""
        };
        results.push(row);
        console.log(`${it.file.padEnd(20)} ${model.padEnd(28)} #${run}  ` +
          (r.error ? `ERROR ${r.error}` : `${String(r.calories).padStart(5)} kcal (อ้างอิง ${ref.calories})  ${r.food_name}`));
        await sleep(300);
      }
    }
  }

  const cols = ["file", "ref_name", "model", "run", "ref_calories", "ai_calories", "err_calories", "ape_calories",
    "ref_carbs", "ai_carbs", "ref_protein", "ai_protein", "ref_fat", "ai_fat", "ref_name", "ai_name", "name_score", "name_match",
    "latency_ms", "cost_usd", "error"].filter((c, i, a) => a.indexOf(c) === i);
  fs.writeFileSync(path.join(DIR, "results.csv"), toCSV(results, cols));

  /* ---------- summary per model ---------- */
  const summary = MODELS.map((model) => {
    const rows = results.filter((r) => r.model === model);
    const ok = rows.filter((r) => !r.error);
    const absErr = (k) => ok.map((r) => Math.abs(r["ai_" + k] - r["ref_" + k]));
    // ความสม่ำเสมอ: ส่วนต่างแคลอรีระหว่างรอบของรูปเดียวกัน
    const spread = items.map((it) => {
      const v = ok.filter((r) => r.file === it.file).map((r) => r.ai_calories);
      return v.length > 1 ? Math.max(...v) - Math.min(...v) : null;
    }).filter((x) => x != null);
    const costs = ok.map((r) => r.cost_usd).filter((x) => x !== "");
    return {
      model,
      calls: rows.length,
      failed: rows.length - ok.length,
      name_match_pct: r1(mean(ok.map((r) => r.name_match)) * 100),
      mae_kcal: r1(mean(absErr("calories"))),
      mape_pct: r1(mean(ok.map((r) => r.ape_calories).filter((x) => x !== ""))),
      bias_kcal: r1(mean(ok.map((r) => r.err_calories))),
      mae_carbs_g: r1(mean(absErr("carbs"))),
      mae_protein_g: r1(mean(absErr("protein"))),
      mae_fat_g: r1(mean(absErr("fat"))),
      run_spread_kcal: r1(mean(spread)),
      median_latency_s: r1(median(ok.map((r) => r.latency_ms)) / 1000),
      cost_per_image_usd: costs.length ? (costs.reduce((s, x) => s + x, 0) / costs.length).toFixed(5) : ""
    };
  });
  fs.writeFileSync(path.join(DIR, "summary.csv"), toCSV(summary, Object.keys(summary[0])));

  const worst = (model) => {
    const byFile = items.map((it) => {
      const v = results.filter((r) => r.model === model && r.file === it.file && !r.error);
      return { it, ape: mean(v.map((r) => +r.ape_calories)), ai: mean(v.map((r) => r.ai_calories)) };
    }).filter((x) => Number.isFinite(x.ape)).sort((a, b) => b.ape - a.ape).slice(0, 3);
    return byFile.map((x) => `| ${x.it.name} | ${x.it.calories} | ${Math.round(x.ai)} | ${r1(x.ape)}% |`).join("\n");
  };

  const md = [
    `# ผลทดสอบความแม่นยำการประเมินแคลอรีจากรูป`,
    ``,
    `ทดสอบเมื่อ ${new Date().toLocaleString("th-TH")} · ${items.length} รูป · ${RUNS} รอบต่อโมเดล · รูปย่อด้านยาว ${MAX_SIDE} px · prompt เดียวกับในแอป`,
    ``,
    `| โมเดล | ทายชื่อถูก* | MAE (kcal) | MAPE | ประเมินเกิน/ขาดเฉลี่ย (kcal) | ต่างกันระหว่างรอบ (kcal) | เวลาตอบ (วินาที) | ค่าใช้จ่าย/รูป (USD) | ล้มเหลว |`,
    `| --- | --- | --- | --- | --- | --- | --- | --- | --- |`,
    ...summary.map((s) => `| ${s.model} | ${s.name_match_pct}% | ${s.mae_kcal} | ${s.mape_pct}% | ${s.bias_kcal > 0 ? "+" : ""}${s.bias_kcal} | ${s.run_spread_kcal} | ${s.median_latency_s} | ${s.cost_per_image_usd || "-"} | ${s.failed}/${s.calls} |`),
    ``,
    `| โมเดล | MAE คาร์บ (g) | MAE โปรตีน (g) | MAE ไขมัน (g) |`,
    `| --- | --- | --- | --- |`,
    ...summary.map((s) => `| ${s.model} | ${s.mae_carbs_g} | ${s.mae_protein_g} | ${s.mae_fat_g} |`),
    ``,
    `\\* ทายชื่อถูก = ชื่อที่ AI ตอบคล้ายชื่ออ้างอิงตั้งแต่ ${NAME_OK * 100}% (เทียบตัวอักษรคู่ติดกัน) ควรเปิด results.csv ตรวจคอลัมน์ name_match ด้วยตาอีกครั้ง`,
    ``,
    ...MODELS.flatMap((m) => [`## 3 จานที่ ${m} คลาดมากที่สุด`, ``, `| อาหาร | อ้างอิง (kcal) | AI เฉลี่ย (kcal) | คลาด |`, `| --- | --- | --- | --- |`, worst(m), ``])
  ].join("\n");
  fs.writeFileSync(path.join(DIR, "summary.md"), md);

  console.log("\n" + md.split("\n").slice(4, 6 + MODELS.length).join("\n"));
  console.log(`\nบันทึกแล้ว: eval/results.csv, eval/summary.csv, eval/summary.md`);
})().catch((e) => { console.error(e); process.exit(1); });
