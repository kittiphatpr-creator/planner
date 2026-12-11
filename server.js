const express = require("express");
require("dotenv").config();
const cors = require("cors");
const fetch = require("node-fetch");
const bcrypt = require("bcrypt");
const path = require("path");

const app = express();

app.use(cors());
app.use(express.json({ limit: "15mb" })); // รูปอาหารส่งมาเป็น base64

// เสิร์ฟเฉพาะไฟล์หน้าเว็บ (ไม่เปิดให้โหลด users.json / server.js / .env)
const PUBLIC_FILES = ["index.html", "script.js", "style.css", "enhance.js"];
app.get("/", (req, res) => res.sendFile(path.join(__dirname, "index.html")));
PUBLIC_FILES.forEach(f =>
  app.get("/" + f, (req, res) => res.sendFile(path.join(__dirname, f)))
);
app.use("/fonts", express.static(path.join(__dirname, "fonts"), { maxAge: "30d" }));

const API_KEY = (process.env.OPENROUTER_API_KEY || "").trim().replace(/^["']|["']$/g, "");
const KEY_OK = /^sk-or-[\x21-\x7e]+$/.test(API_KEY);
if (!KEY_OK) {
  console.warn("⚠️  ยังไม่ได้ตั้ง OPENROUTER_API_KEY ในไฟล์ .env — ฟีเจอร์ AI จะใช้ไม่ได้");
}
const PORT = process.env.PORT || 3000;


/* ======================================
   AI CHAT (ของเดิม)
====================================== */

app.post("/api/ai", async (req,res)=>{

  try{

    const message = req.body.message;

    if (!KEY_OK) {
      return res.json({ reply: "ยังไม่ได้ตั้ง OPENROUTER_API_KEY ในไฟล์ .env (หรือคีย์ไม่ถูกรูปแบบ) — แก้แล้วปิด/เปิด start.bat ใหม่" });
    }

    const response = await fetch(
      "https://openrouter.ai/api/v1/chat/completions",
      {
        method:"POST",
        headers:{
          "Authorization": `Bearer ${API_KEY}`,
          "Content-Type":"application/json"
        },
        body: JSON.stringify({
          model:"openai/gpt-4o-mini",
          messages:[
            {
              role:"system",
              content:"คุณคือผู้ช่วยด้านอาหารและโภชนาการ ตอบเป็นภาษาไทย"
            },
            {
              role:"user",
              content:message
            }
          ]
        })
      }
    );

    const rawText = await response.text();
    let data;
    try { data = JSON.parse(rawText); }
    catch { data = { error: { message: "HTTP " + response.status + ": " + rawText.slice(0, 200) } }; }

    console.log("AI CHAT RAW:",data);

    if(!data.choices){
      const msg = (data.error && (data.error.message || data.error)) || "unknown";
      return res.json({
        reply:"AI API error: " + msg,
        raw:data
      });
    }

    res.json({
      reply:data.choices[0].message.content
    });

  }catch(err){

    console.log(err);

    res.json({
      reply:"AI server error: " + err.message
    });

  }

});


/* ======================================
   FOOD IMAGE ANALYSIS
====================================== */

app.post("/api/food-ai", async (req,res)=>{

  try{

    const image = req.body.image;

    if (!KEY_OK) {
      return res.json({ error: "ยังไม่ได้ตั้ง OPENROUTER_API_KEY ในไฟล์ .env" });
    }

    if (typeof image !== "string" || !image.startsWith("data:image")) {
      return res.status(400).json({ error: "ไม่พบรูปภาพ" });
    }

    // ⭐ debug ดูว่ารูปที่ส่งมาถูกไหม
    console.log("IMAGE HEAD:", image.substring(0,50));

    const response = await fetch(
      "https://openrouter.ai/api/v1/chat/completions",
      {
        method:"POST",
        headers:{
          "Authorization": `Bearer ${API_KEY}`,
          "Content-Type":"application/json"
        },
        body: JSON.stringify({
          model:"openai/gpt-4o-mini",
          max_tokens:150,
          messages:[
            {
              role:"system",
              content:"วิเคราะห์อาหารจากรูป และตอบ JSON เท่านั้น ห้ามมีข้อความอื่น format: {food_name, calories, protein, carbs, fat}"
            },
            {
              role:"user",
              content:[
                {
                  type:"text",
                  text:"อาหารในรูปคืออะไร และมีสารอาหารเท่าไหร่"
                },
                {
                  type:"image_url",
                  image_url:{
                    url:image
                  }
                }
              ]
            }
          ]
        })
      }
    );

    const rawText = await response.text();
    let data;
    try { data = JSON.parse(rawText); }
    catch { data = { error: { message: "HTTP " + response.status + ": " + rawText.slice(0, 200) } }; }

    // ⭐ log raw response
    console.log("OPENROUTER RAW:",data);

    if(!data.choices){
      return res.json({
        error:"AI response invalid",
        raw:data
      });
    }

    let aiText = data.choices[0].message.content;

    console.log("AI TEXT BEFORE CLEAN:", aiText);

    // ⭐ ลบ ```json และ ```
    aiText = aiText.replace(/```json/g,"")
                   .replace(/```/g,"")
                   .trim();

    console.log("AI TEXT CLEAN:", aiText);

    let ai;

    try{

      ai = JSON.parse(aiText);

      console.log("AI JSON PARSED:", ai);

    }catch(err){

      console.log("JSON PARSE ERROR:", err);

      ai = {
        food_name:"Unknown food",
        calories:0,
        protein:0,
        carbs:0,
        fat:0,
        raw:aiText
      };

    }

    res.json(ai);

  }catch(err){

    console.log("SERVER ERROR:", err);

    res.json({
      error:"AI analyze error"
    });

  }

});


const fs = require("fs");

const USERS_FILE = path.join(__dirname, "users.json");
const SALT_ROUNDS = 10;

function loadUsers(){
  if(!fs.existsSync(USERS_FILE)) return [];
  return JSON.parse(fs.readFileSync(USERS_FILE));
}

function saveUsers(users){
  fs.writeFileSync(USERS_FILE, JSON.stringify(users, null, 2));
}

/* ===========================
   REGISTER
=========================== */
app.post("/api/register", async (req, res) => {
  try {
    const { username, password, email } = req.body || {};

    if (!username || !password || !email) {
      return res.json({ message: "กรอกข้อมูลให้ครบ" });
    }
    if (String(password).length < 4) {
      return res.json({ message: "รหัสผ่านต้องมีอย่างน้อย 4 ตัวอักษร" });
    }

    const users = loadUsers();
    if (users.find(u => u.username === username)) {
      return res.json({ message: "ชื่อผู้ใช้ซ้ำ" });
    }

    const passwordHash = await bcrypt.hash(String(password), SALT_ROUNDS);
    users.push({ username, passwordHash, email });
    saveUsers(users);

    res.json({ message: "สมัครสำเร็จ", email });
  } catch (err) {
    console.log("REGISTER ERROR:", err);
    res.status(500).json({ message: "สมัครไม่สำเร็จ ลองใหม่อีกครั้ง" });
  }
});

/* ===========================
   LOGIN
=========================== */
app.post("/api/login", async (req, res) => {
  try {
    const { username, password } = req.body || {};
    if (!username || !password) return res.json({ success: false });

    const users = loadUsers();
    const user = users.find(u => u.username === username);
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
        saveUsers(users);
      }
    }

    res.json(ok ? { success: true, email: user.email } : { success: false });
  } catch (err) {
    console.log("LOGIN ERROR:", err);
    res.status(500).json({ success: false });
  }
});

/* ======================================
   START SERVER
====================================== */

app.listen(PORT, ()=>{
  console.log("AI server running on port",PORT);
});